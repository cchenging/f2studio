import { api, type Shot } from "../../lib/api";
import { checkShotImage, checkShotVideo, prependAnchors } from "../../lib/promptcheck";
import { confirmAction, toast } from "../../components/ui";
import { CAMERA_POSITION_DEFAULT } from "../../lib/shots";
import type { UseShotPromptDeps } from "./useShotPromptTypes";

/** edit 段：从 useShotPrompt 拆出，逻辑原样搬运 */
export function useShotPromptEdit(deps: UseShotPromptDeps) {
  const {
    episode,
    shots,
    editing,
    setEditing,
    setBusy,
    load
  } = deps;


async function saveShot() {
  if (!editing || !episode) return;
  setBusy(true);
  try {
    await api.upsertTracked<Shot>(`shot:${editing.id ?? "new"}:prompt`, "shot", {
      ...editing,
      episode_id: episode.id,
      index_no: Number(editing.index_no ?? shots.length + 1),
      duration_sec: Number(editing.duration_sec ?? 5),
      // 新字段落库前统一收口：机位空值兜默认、来源标记必须是 0/1
      camera_position: String(editing.camera_position ?? "").trim() || CAMERA_POSITION_DEFAULT,
      prompt_auto: Number(editing.prompt_auto ?? 1) === 0 ? 0 : 1,
      video_prompt_auto: Number(editing.video_prompt_auto ?? 1) === 0 ? 0 : 1,
    });
    setEditing(null);
    await load();
  } finally {
    setBusy(false);
  }
}

/**
 * 卡片 / 抽屉就地改字段：合并成整行后 upsert（后端 shot upsert 按 id 更新），再整表刷新。
 * 收口规则与 saveShot 一致：机位空值兜默认、来源标记必须是 0/1。
 */
async function patchShot(s: Shot, patch: Partial<Shot>): Promise<boolean> {
  if (!episode) return false;
  try {
    await api.upsert<Shot>("shot", {
      ...s,
      ...patch,
      episode_id: episode.id,
      index_no: Number(s.index_no ?? shots.length + 1),
      duration_sec: Number(patch.duration_sec ?? s.duration_sec ?? 5),
      camera_position: String(patch.camera_position ?? s.camera_position ?? "").trim() || CAMERA_POSITION_DEFAULT,
      prompt_auto: Number(patch.prompt_auto ?? s.prompt_auto ?? 1) === 0 ? 0 : 1,
      video_prompt_auto: Number(patch.video_prompt_auto ?? s.video_prompt_auto ?? 1) === 0 ? 0 : 1,
    });
    await load();
    return true;
  } catch (e) {
    toast({ text: `保存本镜失败：${e instanceof Error ? e.message : String(e)}`, tone: "err", ttl: 8000 });
    return false;
  }
}

async function removeShot(s: Shot) {
  const ok = await confirmAction({
    title: `删除镜头 ${Number(s.index_no)}？`,
    desc: "该镜头上的出图与配音会从镜头挂载关系中移除，磁盘文件保留。",
    confirmText: "删除",
    danger: true,
  });
  if (!ok) return;
  await api.remove("shot", s.id);
  await load();
}

/* ------------------------------------------------------------------ *
 * P7-2 提示词组装器：七段结构预览 → 确认后落库
 * 后端口径见 docs/STORYBOARD_REDESIGN.md §4.2 / §4.5：
 * - dry_run 只体检不写库；write 才写回 prompt + prompt_auto=1 + prompt_meta 快照；
 * - prompt_auto=0 的手改稿 write 会被跳过（written=false + skipped 说明）。
 * ------------------------------------------------------------------ */

/** 预览时把「弹窗里还没保存的改动」一起带过去，保证预览与实际要写的素材一致 */
function promptOverrides(src: Partial<Shot> | null): Record<string, unknown> | undefined {
  if (!src) return undefined;
  const row = src as Record<string, unknown>;
  const keys = [
    "description",
    "dialogue",
    "shot_size",
    "camera_position",
    "camera",
    "action",
    "emotion",
    "lighting",
    "scene_note",
    "cast_state",
    "duration_sec",
    "character_ids",
  ];
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = row[k];
    if (v === undefined) continue;
    out[k] = typeof v === "number" ? v : String(v ?? "");
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** ① 单镜：dry_run 预览（不写库） */

  return { saveShot, patchShot, removeShot, promptOverrides };
}
