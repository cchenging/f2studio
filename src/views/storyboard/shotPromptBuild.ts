import { api, type Shot } from "../../lib/api";
import { checkShotImage, checkShotVideo, prependAnchors } from "../../lib/promptcheck";
import { confirmAction, toast } from "../../components/ui";
import { CAMERA_POSITION_DEFAULT } from "../../lib/shots";
import type { UseShotPromptDeps } from "./useShotPromptTypes";

/** build 段：从 useShotPrompt 拆出，逻辑原样搬运 */
export function useShotPromptBuild(deps: UseShotPromptDeps, helpers: { promptOverrides: (src: Partial<Shot> | null) => Record<string, unknown> | undefined }) {
  const {
    episode,
    shots,
    editing,
    setEditing,
    load,
    pbPreview,
    setPbPreview,
    setPbOpen,
    setPbBusy,
    setPbErr,
    epBuildTarget,
    epBuildOnly,
    epBuildBusy,
    setEpBuild,
    setEpBuildBusy,
    setEpBuildErr
  } = deps;

  const { promptOverrides } = helpers;

async function previewShotPrompt(target: "image" | "video", shotArg?: Shot) {
  // 生视频入口会直接带上镜头（editing 可能还没落定），有传参就用传参
  const shotId = String(shotArg?.id ?? editing?.id ?? "").trim();
  if (!shotId) {
    toast({ text: "先保存镜头，再重组提示词", tone: "warn" });
    return;
  }
  setPbBusy(target);
  setPbErr("");
  try {
    const res = await api.shotPromptBuild(shotId, target, "dry_run", promptOverrides(editing));
    setPbPreview(res);
    setPbOpen(true);
  } catch (e) {
    setPbErr(`重组预览失败：${String(e)}`);
    toast({ text: `重组预览失败：${String(e)}`, tone: "err", ttl: 8000 });
  } finally {
    setPbBusy("");
  }
}

/** ① 单镜：确认后 write 落库，并把编辑弹窗里的文本同步成刚写进去的内容。
 *  2026-12-28：关闭弹窗的动作交给调用方（卡片直接生视频时要接着提交任务，
 *  不能在这里抢先关掉），这里只落库并回传结果；镜头 id 允许调用方兜底
 *  （editing 为空时预览弹窗的「确认写入」不能再静默 return）。 */
async function commitShotPrompt(): Promise<boolean> {
  const shotId = String(editing?.id ?? "").trim();
  const target = pbPreview?.target ?? "image";
  if (!shotId || !pbPreview) return false;
  setPbBusy(target);
  setPbErr("");
  try {
    // 先把弹窗里的改动落库（复用与「保存」相同的收口），再让后端以库为准组装，
    // 这样「预览的素材」与「写入的素材」不会是两份不同的东西。
    await api.upsert<Shot>("shot", {
      ...editing,
      episode_id: episode?.id ?? editing?.episode_id,
      index_no: Number(editing?.index_no ?? shots.length + 1),
      duration_sec: Number(editing?.duration_sec ?? 5),
      camera_position: String(editing?.camera_position ?? "").trim() || CAMERA_POSITION_DEFAULT,
      prompt_auto: Number(editing?.prompt_auto ?? 1) === 0 ? 0 : 1,
      video_prompt_auto: Number(editing?.video_prompt_auto ?? 1) === 0 ? 0 : 1,
    });
    const res = await api.shotPromptBuild(shotId, target, "write");
    setPbPreview(res);
    await load();
    if (episode) {
      const rows = await api.list<Shot>("shot", "episode_id", episode.id);
      const fresh = rows.find((r) => String(r.id) === shotId);
      if (fresh) setEditing(fresh);
    }
    if (!res.written) {
      // 手改稿：后端明确拒绝覆盖，把原因原样摆在用户面前，不做静默失败
      toast({
        text: res.skipped ?? "未覆盖：这段提示词是手改稿（prompt_auto=0）",
        tone: "warn",
        ttl: 9000,
      });
      return false;
    } else {
      toast({
        text: `已重组并写入${target === "video" ? "生视频" : "出图"}提示词（${res.len} 字${
          res.checks.issues.length > 0 ? `，仍有 ${res.checks.issues.length} 条硬告警` : "，体检通过"
        }）`,
        tone: res.checks.ok ? "ok" : "warn",
        ttl: 7000,
      });
      return true;
    }
  } catch (e) {
    setPbErr(`写入失败：${String(e)}`);
    toast({ text: `写入失败：${String(e)}`, tone: "err", ttl: 8000 });
    return false;
  } finally {
    setPbBusy("");
  }
}

/** ② 本集：批量重组（only = missing / all / stale） */
async function runEpisodeBuild() {
  if (!episode || epBuildBusy) return;
  setEpBuildBusy(true);
  setEpBuildErr("");
  try {
    const res = await api.shotPromptBuildEpisode(episode.id, epBuildTarget, "write", epBuildOnly);
    setEpBuild(res);
    await load();
    const s = res.stats;
    toast({
      text: `本集重组完成：写入 ${s.written} 镜 · 跳过手改 ${s.skipped_manual} 镜 · 字数 ${s.len_min}~${s.len_max} 字`,
      tone: res.ok ? "ok" : "warn",
      ttl: 8000,
    });
  } catch (e) {
    setEpBuildErr(`本集重组失败：${String(e)}`);
    toast({ text: `本集重组失败：${String(e)}`, tone: "err", ttl: 8000 });
  } finally {
    setEpBuildBusy(false);
  }
}

  return { previewShotPrompt, commitShotPrompt, runEpisodeBuild };
}
