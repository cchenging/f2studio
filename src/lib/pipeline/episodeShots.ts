import { api, type Character, type Project, type Shot } from "../api";
import { bindShotCharacterIds, buildCharacterIndex } from "../characterBinding";
import { contentHash } from "../hash";
import { countShotsWithAssets, diffShotRebuild, planShotRebuild } from "../shotRebuild";
import {
  llmShotsToRows,
  splitScriptToShots,
  type PreviewShot,
} from "../shots";
import { recordChange } from "./episodeStage";
import type { EpisodeRunCtx } from "./episodeCtx";
import { runDressGate } from "./refimg";
import { baseInputs, errText, labelOf, mustRedo } from "./shared";
import type { ShotRebuildConfirm } from "./shared";

/** 定妆门控：任何一集进分镜之前都要过；未确认就停在本集分镜前 */
export async function runDressStage(ctx: EpisodeRunCtx): Promise<boolean> {
  // ---- 定妆门控：**任何一集进 shots 之前**都要过（勾没勾 dress 都一样）----
  // 边界 1：不满足就停在本集 shots 之前，不自动继续；边界 2：不要求从第 1 集开始。
  if (ctx.want.shots && (ctx.steps.includes("dress") || ctx.steps.includes("shots"))) {
    if (ctx.halt()) return false;
    const gateRes = await runDressGate({ ...ctx.opts, episode: ctx.episode });
    ctx.results.push(gateRes);
    if (!gateRes.ok) {
      // dress 失败必须停（有意例外：定妆没确认就出图等于白花钱）
      ctx.progress(`第${ctx.epNo}集 · 参考图未确认，已停在分镜前`);
      return false;
    }
  }
  return true;
}

/** 分镜阶段：模型拆镜 → 本地兜底 → 差异确认 → 软删重建并绑定角色 */
export async function runShotsStage(ctx: EpisodeRunCtx): Promise<boolean> {
  const script = ctx.state.script;

  if (ctx.want.shots && ctx.steps.includes("shots")) {
    if (ctx.halt()) return false;
    if (!script.trim()) {
      ctx.push("shots", false, "没有正文，跳过拆镜");
      return false;
    }
    ctx.progress(`第${ctx.epNo}集 · 拆分镜`);
    try {
      // 续跑语义先判定：已有分镜就**不重建、也不再调模型**（重建会删旧行、产物变孤儿）
      const old = await api.list<Shot>("shot", "episode_id", ctx.episode.id);
      if (old.length > 0 && !mustRedo(ctx.opts, "shots")) {
        ctx.push("shots", true, `已有 ${old.length} 镜，跳过重建（续跑）`);
        return false;
      }
      let known = new Set<string>();
      let charDesc = "";
      let chars: Character[] = [];
      try {
        chars = await api.list<Character>("character", "project_id", ctx.project.id);
        known = new Set(chars.map((c) => String(c.name ?? "")).filter(Boolean));
        charDesc = chars
          .map((c) =>
            [
              String(c.name ?? ""),
              String(c.role ?? ""),
              String(c.identity ?? ""),
              String(c.appearance ?? ""),
              String(c.personality ?? ""),
            ]
              .map((x) => x.trim())
              .filter(Boolean)
              .join("｜"),
          )
          .filter(Boolean)
          .join("\n");
      } catch {
        known = new Set<string>();
      }

      // 分镜优先让模型拆：每镜要带出图/生视频两段详细提示词，本地规则拼不出来。
      let rows: PreviewShot[] = [];
      let source = "";
      let warn = "";
      try {
        const r = await api.generate(
          "shot",
          {
            ...baseInputs(ctx.project),
            ep_index: ctx.epNo,
            episode_title: String(ctx.episode.title ?? ""),
            script,
            style: String(ctx.project.style_prompt ?? ""),
            characters: charDesc,
          },
          ctx.providerId,
        );
        rows = llmShotsToRows(
          r.shots ?? [],
          String(ctx.project.style_prompt ?? ""),
          String((ctx.project as Partial<Project> & { glossary?: string }).glossary ?? ""),
        );
        source = `模型 ${rows.length} 镜`;
      } catch (e) {
        warn = `模型拆镜失败（${errText(e)}），已回落本地规则`;
      }
      if (rows.length === 0) {
        rows = splitScriptToShots(
          script,
          String(ctx.project.style_prompt ?? ""),
          known,
          String((ctx.project as Partial<Project> & { glossary?: string }).glossary ?? ""),
        );
        if (warn) source = `本地规则兜底 ${rows.length} 镜`;
        else source = rows.length > 0 ? `本地规则（模型未返回结构）${rows.length} 镜` : "";
      }
      if (rows.length === 0) {
        ctx.push("shots", false, "模型与本地规则都没拆出镜头");
        return false;
      }

      // ---- T0-3：先 dry-run 算差异，用户确认后才写库（库内一行都不动）----
      // 只有「本来就有分镜」时才需要确认：首次拆镜没有可丢的东西，直接写。
      const scriptHash = String(ctx.episode.script_hash ?? "").trim() || contentHash(script);
      // 旧镜头指纹回填（幂等）：早于 shotRebuild 时代拆出来的镜头 source_script_hash 为空，
      // 「分镜是否过期于正文」对它们永远返回未知，局部重算无从判断。这里只补空值，已有值不动。
      if (scriptHash) {
        for (const s of old) {
          if (String(s.source_script_hash ?? "").trim()) continue;
          try {
            await api.upsert<Shot>("shot", { ...s, source_script_hash: scriptHash });
            s.source_script_hash = scriptHash;
          } catch (e) {
            console.warn("[pipeline] 旧镜头指纹回填失败", String(s.id), e);
          }
        }
      }
      const diff = diffShotRebuild(old, rows, false);
      if (old.length > 0 && !diff.identical) {
        const info: ShotRebuildConfirm = {
          episodeNo: ctx.epNo,
          diff,
          withAssets: countShotsWithAssets(old),
        };
        const confirmFn = ctx.opts.onShotRebuildConfirm;
        let proceed = true;
        if (confirmFn) {
          try {
            proceed = await confirmFn(info);
          } catch {
            proceed = false;
          }
        } else if (!ctx.opts.autoConfirmShotRebuild) {
          // 没有界面通道（例如跑全季批量）：保守起见不自动覆盖，只记一条待确认
          ctx.results.push({
            step: "shots",
            label: labelOf("shots"),
            episodeNo: ctx.epNo,
            ok: true,
            detail: `本集分镜有 ${diff.total} 处差异待确认，已跳过重建（未写库）：新增 ${diff.added.length} / 删除 ${diff.removed.length} / 变更 ${diff.changed.length}。到分镜页点「重建镜头」逐条确认后再写。`,
            diff,
            awaitingConfirm: true,
          });
          ctx.push("shots", true, `已有 ${old.length} 镜，差异 ${diff.total} 处待确认，未写库`);
          return false;
        }
        if (!proceed) {
          ctx.push("shots", true, `用户取消：${diff.total} 处差异未写入，库内未改动`);
          return false;
        }
      }

      // ---- 写入：软删旧镜 + 按镜号迁移产物（不物理删，磁盘文件不会变孤儿）----
      const plan = planShotRebuild(ctx.episode.id, old, rows, scriptHash, false, new Date().toISOString());
      for (const d of plan.softDelete) {
        const row = old.find((x) => String(x.id) === d.id);
        if (!row) continue;
        await api.upsert<Shot>("shot", { ...row, deleted_at: d.deleted_at } as Partial<Shot>);
      }
      // 按角色名绑定 character_ids：与分镜页「重建」共用 lib/characterBinding，两处结果一致
      const charIndex = buildCharacterIndex(chars);
      let boundShots = 0;
      for (const row of plan.inserts) {
        const ids = bindShotCharacterIds(row, charIndex);
        if (ids !== "[]") boundShots += 1;
        await api.upsert<Shot>("shot", { ...row, character_ids: ids });
      }
      // 台账：拆镜改写了镜头文本，记一条（第一镜 description 的旧值/新值），可回滚
      try {
        const firstNew = plan.inserts[0];
        const newText = String(firstNew?.description ?? "");
        if (firstNew && newText.trim()) {
          const oldFirst = old.find((x) => Number(x.index_no) === Number(firstNew.index_no));
          await recordChange({
            resourceType: "shot",
            resourceId: String(oldFirst?.id ?? ctx.episode.id),
            field: "description",
            changeType: "ai_shots",
            summary: `第${ctx.epNo}集 · 批量拆镜 ${plan.inserts.length} 镜（第${firstNew.index_no}镜文本）`,
            before: String(oldFirst?.description ?? ""),
            after: newText,
            resourcePath: `episode/${ctx.episode.id}/shots`,
          });
        }
      } catch (e) {
        console.warn("[pipeline] 拆镜台账失败", String(ctx.episode.id), e);
      }
      const keptNote = plan.kept.length > 0 ? `，保留 ${plan.kept.length} 个产物` : "";
      const unmountNote = plan.unmounted.length > 0 ? `，${plan.unmounted.length} 个产物未对齐（列在分镜页「未挂载产物」）` : "";
      const bindNote = charIndex.length > 0 && boundShots === 0 ? "（未匹配到角色名，可到分镜页回填）" : "";
      ctx.push(
        "shots",
        true,
        `${rows.length} 个镜头（${source}）${diff.identical ? "，与旧镜一致" : `，写入 ${diff.total} 处差异`}${keptNote}${unmountNote}${bindNote}${warn ? ` · ${warn}` : ""}`,
      );
      ctx.results[ctx.results.length - 1].diff = diff;
    } catch (e) {
      ctx.push("shots", false, errText(e));
      return false;
    }
  }
  return true;
}
