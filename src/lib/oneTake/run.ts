import type { OneTakeCtx, OneTakeHooks, OneTakeResult, OneTakeReworkItem } from "./types";
import { OneTakeTracker } from "./progress";
import { errText, trim } from "./helpers";
import { applyCastGuess, guessCast } from "./cast";
import { api } from "../api";
import { planCharacterRebind } from "../characterBinding";
import { contentHash } from "../hash";
import { planShotRebuild } from "../shotRebuild";
import { llmShotsToRows, splitScriptToShots } from "../shots";
import type { PreviewShot } from "../shots";
import type { Shot } from "../api";

const result = (
  ok: boolean,
  text: string,
  n: { split: number; rebind: number; modelCast: number; images: number; videos: number },
  rework: OneTakeReworkItem[] = [],
): OneTakeResult => ({
  ok,
  text,
  ...n,
  rework,
});

/** 去掉重复项（同镜头 + 同原因只留一条） */
export function dedupeRework(items: OneTakeReworkItem[]): OneTakeReworkItem[] {
  const seen = new Set<string>();
  const out: OneTakeReworkItem[] = [];
  for (const x of items) {
    const key = `${x.shot_no}｜${x.reason}`;
    if (!x.shot_no || seen.has(key)) continue;
    seen.add(key);
    out.push({ shot_no: x.shot_no, reason: x.reason, advice: x.advice });
  }
  return out;
}

const shotLabel = (s: Shot | undefined, fallback?: number): string =>
  `S${String(Number(s?.index_no ?? fallback ?? 0)).padStart(2, "0")}`;

/** 串行执行一键成片；任何一步失败立刻返回，并带上该步之前已完成的数量。
 *  G-27「我只要成片」零确认档：不传 confirmCast、onRework 收集所有跳过与失败项，
 *  单步失败不打断全流程，跑完一次性产出待返工清单。 */
export async function runOneTake(ctx: OneTakeCtx, hooks: OneTakeHooks): Promise<OneTakeResult> {
  const done = { split: 0, rebind: 0, modelCast: 0, images: 0, videos: 0 };
  const rework: OneTakeReworkItem[] = [];
  const addRework = (item: OneTakeReworkItem) => {
    rework.push(item);
    hooks.onRework?.(item);
  };
  const autoTake = !hooks.confirmCast;
  const finish = (ok: boolean, text: string) => {
    stage("已完成");
    const rows = dedupeRework(rework);
    const summary = rows.length
      ? `${text}；待返工 ${rows.length} 项（见下方清单）`
      : text;
    return result(ok, summary, done, rows);
  };
  /** G-11：总步数/已完成/百分比/ETA 统一由 tracker 算；onStep 文本日志照旧 */
  const tracker = new OneTakeTracker(hooks.hint);
  const snap = () => hooks.onProgress?.(tracker.snapshot());
  const step = (label: string) => {
    tracker.setLabel(label);
    hooks.onStep(label);
    snap();
  };
  const stage = (label: string) => {
    tracker.setLabel(label);
    snap();
  };
  snap();
  const episode = ctx.episode;
  if (!episode) return result(false, "还没选集：先在上面选一集", done);

  const script = trim(episode.script);
  if (!script) return result(false, "先去剧本生成并保存正文", done);

  const style = trim(ctx.project?.style_prompt);
  let shots = ctx.shots;

  /* ① 没有镜头 → 自动分镜（复用既有拆镜链路：模型拆镜 → 本地规则兜底） */
  if (shots.length === 0) {
    stage("自动分镜：拆镜中…");
    hooks.onStep("自动分镜：拆镜中…");
    let rows: PreviewShot[] = [];
    try {
      const r = await api.generate("shot", {
        project_title: trim(ctx.project?.title) || "未命名项目",
        genre: trim(ctx.project?.genre),
        platform: trim(ctx.project?.platform),
        brief: trim(ctx.project?.logline),
        topic: trim(ctx.project?.topic),
        setting: trim(ctx.project?.world),
        ep_index: Number(episode.index_no ?? 1),
        episode_title: trim(episode.title),
        script,
        style,
        characters: ctx.characters
          .map((c) => [trim(c.name), trim(c.role), trim(c.appearance), trim(c.sheet_prompt)].filter(Boolean).join("｜"))
          .filter(Boolean)
          .join("\n"),
      });
      rows = llmShotsToRows(r.shots ?? [], style);
    } catch {
      rows = [];
    }
    if (rows.length === 0) {
      const known = new Set(ctx.characters.map((c) => trim(c.name)).filter(Boolean));
      rows = splitScriptToShots(script, style, known);
    }
    if (rows.length === 0) {
      return result(false, "自动分镜没拆出镜头：请检查正文格式，或先确认文本通道可用", done, dedupeRework(rework));
    }
    const hash = trim(episode.script_hash) || contentHash(script);
    const plan = planShotRebuild(String(episode.id), [], rows, hash, false, new Date().toISOString());
    tracker.plan("split", plan.inserts.length);
    stage("自动分镜：拆镜中…");
    for (const row of plan.inserts) {
      try {
        await api.upsert<Shot>("shot", row as Partial<Shot>);
        done.split += 1;
        tracker.done("split");
      } catch (e) {
        addRework({ shot_no: shotLabel(row as unknown as Shot, Number(row.index_no)), reason: "自动分镜写库失败", advice: errText(e) });
        if (!autoTake) return result(false, `自动分镜写库失败（第 ${Number(row.index_no)} 镜）：${errText(e)}；本次已拆 ${done.split} 镜`, done, dedupeRework(rework));
      }
      step(`自动分镜 ${done.split}/${plan.inserts.length}`);
    }
    shots = await hooks.reload();
  }

  /* ② 只补空的角色关联（已有的不动） */
  const rebind = planCharacterRebind(shots, ctx.characters, { onlyUnbound: true });
  const todo = rebind.rows.filter((r) => r.write);
  if (rebind.noCharacters && todo.length > 0) {
    const msg = "本集还没有角色表：先到资产页建角色，再按角色名回填关联";
    if (!autoTake) return result(false, msg, done, dedupeRework(rework));
    for (const row of todo) {
      addRework({ shot_no: shotLabel(undefined, row.index_no), reason: "本集无角色表，未回填关联", advice: "到资产页建角色后单独回填" });
    }
    stage("跳过回填关联（无角色表）");
  } else {
    tracker.plan("rebind", todo.length);
    for (const row of todo) {
      if (hooks.stopped?.()) return result(false, `已停止：回填关联完成 ${done.rebind}/${todo.length}`, done, dedupeRework(rework));
      const shot = shots.find((s) => String(s.id) === row.shot_id);
      if (!shot) continue;
      try {
        await api.upsert<Shot>("shot", { ...shot, character_ids: JSON.stringify(row.ids) });
        done.rebind += 1;
        tracker.done("rebind");
      } catch (e) {
        addRework({ shot_no: shotLabel(shot, row.index_no), reason: "回填关联失败", advice: errText(e) });
        if (!autoTake) return result(false, `回填关联失败（第 ${row.index_no} 镜）：${errText(e)}；之前已完成 ${done.rebind} 条`, done, dedupeRework(rework));
      }
      step(`回填关联 ${done.rebind}/${todo.length}`);
    }
  }
  if (todo.length > 0) shots = await hooks.reload();

  /* ②b 描述里没有角色名的镜头 → 模型判断（先出清单，用户确认后才写库） */
  if (hooks.confirmCast) {
    const guess = await guessCast({ ...ctx, shots });
    if (guess.rows.length > 0 || guess.failed.length > 0) {
      tracker.plan("cast", 1);
      const picked = await hooks.confirmCast(guess);
      tracker.done("cast");
      if (picked && picked.length > 0) {
        const w = await applyCastGuess({ ...ctx, shots }, picked);
        done.modelCast = w.ok;
        if (w.failed > 0) {
          return result(false, `模型判定写库失败 ${w.failed} 镜：之前已完成回填 ${done.rebind} 条、判定写入 ${w.ok} 镜`, done);
        }
        step(`模型判定写入 ${w.ok} 镜`);
        shots = await hooks.reload();
      } else {
        stage("模型判定已跳过");
      }
    } else {
      tracker.plan("cast", 0);
    }
  } else {
    tracker.plan("cast", 0);
    if (autoTake) {
      // 零确认档仍跑本地模型判定并直接写库，未判定项落进待返工清单
      const guess = await guessCast({ ...ctx, shots });
      if (!hooks.stopped?.() && guess.rows.length > 0) {
        tracker.plan("cast", 1);
        const w = await applyCastGuess({ ...ctx, shots }, guess.rows);
        done.modelCast = w.ok;
        tracker.done("cast");
        if (w.failed > 0) {
          addRework({ shot_no: "—", reason: `模型判定写库失败 ${w.failed} 镜`, advice: "到资产页手动补角色关联" });
        }
        if (w.ok > 0) {
          step(`模型判定自动写入 ${w.ok} 镜`);
          shots = await hooks.reload();
        }
      }
      for (const no of guess.failed) {
        addRework({ shot_no: `S${String(no).padStart(2, "0")}`, reason: "角色未判定", advice: "到资产页补角色关联，或对该镜单独回填" });
      }
    }
  }

  /* ③ 只给缺图的镜头出图
   * PRD 7.5 入口收敛：分镜页不再直接调 imageGenerate（出图主入口是分镜页的单镜出图）。
   * 一键成片这里是编排型批量，本轮保留原命令调用：
   * 只收敛重复的「单镜」按钮，不拆编排链路（拆了会让一键成片断能力）。 */
  const imgTargets = shots.filter((s) => !trim(s.image_path));
  tracker.plan("image", imgTargets.length);
  if (imgTargets.length > 0) stage(`出图 0/${imgTargets.length}`);
  for (const s of imgTargets) {
    if (hooks.stopped?.()) return result(false, `已停止：出图完成 ${done.images}/${imgTargets.length}`, done);
    try {
      // 入口收敛（PRD 7.5）：出图走分镜页单镜出图同一命令，采用同一口径 adopt=true
      await api.imageGenerate(String(s.id), undefined, undefined, undefined, true);
      done.images += 1;
      tracker.done("image");
    } catch (e) {
      addRework({ shot_no: shotLabel(s), reason: "出图失败", advice: errText(e) });
      if (!autoTake) {
        return result(
          false,
          `出图失败（第 ${Number(s.index_no)} 镜）：${errText(e)}；之前已完成 ${done.images}/${imgTargets.length} 张`,
          done,
          dedupeRework(rework),
        );
      }
    }
    step(`出图 ${done.images}/${imgTargets.length}`);
  }
  if (imgTargets.length > 0) shots = await hooks.reload();

  /* ④ 只给「有图无视频」的镜头生视频 */
  const vidTargets = shots.filter((s) => trim(s.image_path) && !trim(s.video_path));
  tracker.plan("video", vidTargets.length);
  if (vidTargets.length > 0) stage(`生视频 0/${vidTargets.length}`);
  for (const s of vidTargets) {
    if (hooks.stopped?.()) return result(false, `已停止：生视频完成 ${done.videos}/${vidTargets.length}`, done);
    try {
      await api.videoGenerate(String(s.id));
      done.videos += 1;
      tracker.done("video");
    } catch (e) {
      addRework({ shot_no: shotLabel(s), reason: "生视频失败", advice: errText(e) });
      if (!autoTake) {
        return result(
          false,
          `生视频失败（第 ${Number(s.index_no)} 镜）：${errText(e)}；之前已完成 ${done.videos}/${vidTargets.length} 条`,
          done,
          dedupeRework(rework),
        );
      }
    }
    step(`生视频 ${done.videos}/${vidTargets.length}`);
  }
  if (vidTargets.length > 0) await hooks.reload();

  return finish(
    true,
    `一键成片完成：拆镜 ${done.split}、回填关联 ${done.rebind}、模型判定 ${done.modelCast} 镜、出图 ${done.images}、生视频 ${done.videos}`,
  );
}
