import { api } from "../../lib/api";
import { contentHash } from "../../lib/hash";
import { planShotRebuild } from "../../lib/shotRebuild";
import { llmShotsToRows, splitScriptToShots } from "../../lib/shots";
import { confirmAction, notify, toast } from "../../components/ui";
import type { UseShotAssetsDeps } from "./useShotAssetsTypes";
import { planCharacterRebind } from "../../lib/characterBinding";
import type { Episode, Shot } from "../../lib/api";

/** rebind 段：从 useShotAssets 拆出，逻辑原样搬运 */
export function useShotAssetsRebind(deps: UseShotAssetsDeps) {
  const {
    episode,
    shots,
    rebind,
    chars,
    rebindWithHash,
    rebindBusy,
    load,
    reloadEpisodes,
    setGateNonce,
    setImgErr,
    setRebind,
    setRebindBusy
  } = deps;

function openRebind() {
  if (chars.length === 0) {
    setImgErr("本项目还没有角色，回填无从匹配：先去角色页生成本集出场角色。");
    return;
  }
  setImgErr("");
  setRebind(planCharacterRebind(shots, chars));
}

/**
 * 执行回填（用户确认后触发）。
 * - 只写 `character_ids`（默认只补空绑定，已有绑定不动）；
 * - 勾选「同时补正文指纹」时，把 `episode.script_hash` 写进这些镜头的 `source_script_hash`；
 *   本集还没有 script_hash 但有正文时，先用同一套 `contentHash` 补 episode 的指纹，避免两侧对不上。
 */
async function applyRebind() {
  if (!episode || !rebind || rebindBusy) return;
  const todo = rebind.rows.filter((r: any) => r.write);
  if (todo.length === 0) return;
  setRebindBusy(true);
  try {
    let hash = String(episode.script_hash ?? "").trim();
    let hashFilled = false;
    if (rebindWithHash && !hash) {
      const text = String(episode.script ?? "");
      if (text.trim()) {
        hash = contentHash(text);
        await api.upsert<Episode>("episode", { ...episode, script_hash: hash });
        hashFilled = true;
      }
    }
    let ok = 0;
    const failed: string[] = [];
    for (const r of todo) {
      const row = shots.find((s) => String(s.id) === r.shot_id);
      if (!row) continue;
      const patch: Partial<Shot> = { ...row, character_ids: JSON.stringify(r.ids) };
      if (rebindWithHash && hash) patch.source_script_hash = hash;
      try {
        await api.upsert<Shot>("shot", patch);
        ok += 1;
      } catch (e) {
        failed.push(`第${r.index_no}镜：${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setRebind(null);
    await load();
    setGateNonce((n: number) => n + 1);
    if (hashFilled) await reloadEpisodes();
    toast({
      tone: failed.length ? "warn" : "ok",
      text: failed.length
        ? `回填完成 ${ok} 镜，失败 ${failed.length} 镜：${failed.slice(0, 3).join("；")}`
        : `已回填 ${ok} 个镜头的角色关联${hashFilled ? "（并补写了本集正文指纹）" : ""}`,
    });
  } catch (e) {
    setImgErr(`回填失败：${e instanceof Error ? e.message : String(e)}`);
  } finally {
    setRebindBusy(false);
  }
}

async function move(s: Shot, dir: -1 | 1) {
  const idx = shots.findIndex((x) => x.id === s.id);
  const target = shots[idx + dir];
  if (!target) return;
  await api.upsert<Shot>("shot", { ...s, index_no: Number(target.index_no) });
  await api.upsert<Shot>("shot", { ...target, index_no: Number(s.index_no) });
  await load();
}

  return { openRebind, applyRebind, move };
}
