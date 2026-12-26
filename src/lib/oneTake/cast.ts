import type { CastGuess, CastGuessRow, OneTakeCtx } from "./types";
import { nameOf, trim } from "./helpers";
import { api, shotCastRows } from "../api";
import { parseCharacterIds } from "../characterBinding";
import type { Shot } from "../api";

/**
 * 模型判定出场角色（只算不写）：
 *  - 只收集仍无 character_ids 的镜头；
 *  - 名单给 id + 名字 + 一句话定位，镜头给镜号 + 描述 + 台词；
 *  - 返回的 id 一律过白名单（只认本集角色），判不出来/空数组算「未判定」。
 */
export async function guessCast(ctx: OneTakeCtx): Promise<CastGuess> {
  const unbound = ctx.shots.filter((s) => parseCharacterIds(s.character_ids).length === 0);
  if (unbound.length === 0 || ctx.characters.length === 0) return { rows: [], failed: [] };

  const roster = ctx.characters
    .map((c) => `${String(c.id)}｜${trim(c.name)}｜${trim(c.role) || trim(c.identity) || "未注明定位"}`)
    .join("\n");
  const list = unbound
    .map(
      (s) =>
        `${Number(s.index_no)}｜${trim(s.description).slice(0, 60) || "（无描述）"}｜${trim(s.dialogue).slice(0, 60) || "（无台词）"}`,
    )
    .join("\n");

  const byNo = new Map(unbound.map((s) => [Number(s.index_no), s]));
  let parsed: ReturnType<typeof shotCastRows> = [];
  try {
    const r = await api.generate("shot_cast", { characters: roster, shots: list });
    parsed = shotCastRows(r);
  } catch {
    // 模型/通道失败：全部按未判定处理，不阻断流程（用户可跳过或稍后重试）
    return { rows: [], failed: [...byNo.keys()] };
  }

  const allow = new Set(ctx.characters.map((c) => String(c.id)));
  const rows: CastGuessRow[] = [];
  const hit = new Set<number>();
  for (const p of parsed) {
    const shot = byNo.get(Number(p.index_no));
    if (!shot) continue;
    const ids = p.character_ids.filter((id) => allow.has(id));
    if (ids.length === 0) continue;
    rows.push({
      indexNo: Number(p.index_no),
      shotId: String(shot.id),
      desc: trim(shot.description).slice(0, 30),
      characterIds: ids,
      names: ids.map((id) => nameOf(ctx.characters, id)),
      why: p.why,
    });
    hit.add(Number(p.index_no));
  }
  const failed = [...byNo.keys()].filter((no) => !hit.has(no));
  return { rows, failed };
}

/**
 * 写回模型判定结果：**只写仍为空的绑定**，已有 character_ids 的一律不动。
 * 返回写入/失败条数（失败即由调用方停下并如实报）。
 */
export async function applyCastGuess(ctx: OneTakeCtx, rows: CastGuessRow[]): Promise<{ ok: number; failed: number }> {
  let ok = 0;
  let failed = 0;
  for (const row of rows) {
    const shot = ctx.shots.find((s) => String(s.id) === row.shotId);
    if (!shot) continue;
    if (parseCharacterIds(shot.character_ids).length > 0) continue;
    try {
      await api.upsert<Shot>("shot", { ...shot, character_ids: JSON.stringify(row.characterIds) });
      ok += 1;
    } catch {
      failed += 1;
    }
  }
  return { ok, failed };
}
