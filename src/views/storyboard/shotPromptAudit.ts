import { api, type Shot } from "../../lib/api";
import { checkShotImage, checkShotVideo, prependAnchors } from "../../lib/promptcheck";
import { confirmAction, toast } from "../../components/ui";
import { CAMERA_POSITION_DEFAULT } from "../../lib/shots";
import type { UseShotPromptDeps } from "./useShotPromptTypes";

/** audit 段：从 useShotPrompt 拆出，逻辑原样搬运 */
export function useShotPromptAudit(deps: UseShotPromptDeps) {
  const {
    project,
    shots,
    audits,
    fixBusy,
    setFixBusy,
    setFixNote,
    setAuditNote,
    setBusy,
    load
  } = deps;


  /** 镜号补零（03 而非 3） */
  const no = (s: Shot) => String(Number(s.index_no)).padStart(2, "0");

async function fillMissingAnchors() {
  const targets = audits.filter((a: any) => a.refs.length > 0 && a.img.issues.some((i: any) => i.startsWith("缺提示词")));
  if (targets.length === 0) {
    setAuditNote("没有需要补提示词的镜头");
    return;
  }
  setBusy(true);
  setAuditNote(`正在补 ${targets.length} 个镜头…`);
  try {
    for (const t of targets) {
      await api.upsert<Shot>("shot", { ...t.shot, prompt: prependAnchors(String(t.shot.prompt ?? ""), t.refs) });
    }
    await load();
    setAuditNote(`已为 ${targets.length} 个镜头补上提示词原句（提示词插在姓名之后）`);
  } catch (e) {
    setAuditNote(`补提示词失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    setBusy(false);
  }
}

/**
 * 单镜返工：把体检不合格的那一镜交回模型重写出图/生视频提示词。
 * 只改 prompt 与 video_prompt，镜头内容、时长、景别一律不动。
 * 重试策略：最多两轮；第二轮把上一轮的问题清单塞回提示词逼它针对性改；
 * 两轮都不过就留问题最少的那版落库，并如实报出还剩哪几项。
 */
async function regenShotPrompt(a: (typeof audits)[number]) {
  const id = a.shot.id;
  if (fixBusy[id]) return;
  const wantImage = a.img.issues.length > 0;
  const wantVideo = a.vid.issues.length > 0;
  if (!wantImage && !wantVideo) {
    setFixNote(`第 ${no(a.shot)} 镜提示词本身合格，不用重算`);
    return;
  }
  setFixBusy((m: any) => ({ ...m, [id]: true }));
  setFixNote("");
  const at = shots.findIndex((s) => s.id === id);
  const ctx = [shots[at - 1], shots[at + 1]]
    .filter((s): s is Shot => !!s)
    .map((s) => `第 ${no(s)} 镜：${String(s.description ?? "")}`)
    .join("\n");
  const characters = a.refs.length
    ? a.refs.map((r: any) => `${r.name}｜提示词：${r.anchor}`).join("\n")
    : "（本镜没有出场角色，按画面描述写）";
  let issues = a.issues.join("；");
  let left = issues;
  let best: { prompt: string; video: string; bad: number } | null = null;
  try {
    for (let round = 1; round <= 2; round += 1) {
      const r = await api.generate("shot_fix", {
        project_title: String(project?.title ?? "未命名项目"),
        style: String(project?.style_prompt ?? ""),
        shot_index: Number(a.shot.index_no ?? at + 1),
        shot_size: String(a.shot.shot_size ?? ""),
        camera: String(a.shot.camera ?? ""),
        duration_sec: Number(a.shot.duration_sec ?? 0),
        description: String(a.shot.description ?? ""),
        dialogue: String(a.shot.dialogue ?? ""),
        characters,
        context: ctx,
        current_prompt: String(a.shot.prompt ?? ""),
        current_video_prompt: String(a.shot.video_prompt ?? ""),
        issues,
      });
      const fix = r.fix ?? {};
      const nextPrompt = wantImage ? String(fix.image_prompt ?? "").trim() : String(a.shot.prompt ?? "");
      const nextVideo = wantVideo ? String(fix.video_prompt ?? "").trim() : String(a.shot.video_prompt ?? "");
      if (!nextPrompt && !nextVideo) throw new Error("模型没有回传可用的提示词");
      const img = wantImage ? checkShotImage(nextPrompt, a.refs) : null;
      const vid = wantVideo ? checkShotVideo(nextVideo) : null;
      const bad = (img?.issues.length ?? 0) + (vid?.issues.length ?? 0);
      left = [...(img?.issues ?? []), ...(vid?.issues ?? []).map((x: any) => `视频·${x}`)].join("；");
      if (!best || bad < best.bad) best = { prompt: nextPrompt, video: nextVideo, bad };
      if (bad === 0) break;
      issues = left;
    }
    if (!best) throw new Error("模型没有回传可用的提示词");
    await api.upsert<Shot>("shot", {
      ...a.shot,
      prompt: best.prompt,
      video_prompt: best.video,
      // 这是模型重写的提示词，不是人手改的，来源标记要回到「自动」，否则以后重拆会误当手改稿永久护住
      prompt_auto: 1,
      video_prompt_auto: 1,
    });
    await load();
    setFixNote(
      best.bad === 0
        ? `第 ${no(a.shot)} 镜已重算并通过体检`
        : `第 ${no(a.shot)} 镜重算两轮仍有 ${best.bad} 项不过（已存问题最少的一版）：${left}`,
    );
  } catch (e) {
    setFixNote(`第 ${no(a.shot)} 镜重算失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    setFixBusy((m: any) => {
      const c = { ...m };
      delete c[id];
      return c;
    });
  }
}

  return { fillMissingAnchors, regenShotPrompt };
}
