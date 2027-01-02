/**
 * 角色与场景 · 派生值
 * 只做出场判定、过滤、当前角色与「一张主图 + 任意参考图缩略条」派生，不发起任何 api 调用，也不写状态。
 */
import type { CastingState } from "./useCastingState";
import { adoptedOf, isReady, parseViews, refList, type CastRow } from "./shared";
import { useMemo } from "react";

export function useCastingDerived(s: CastingState) {
  const { assetTab, chip, episodeId, hasScript, keyword, openId, overrideIds, rows, scriptText, views } = s;

  /* ---- 本集出场：覆盖名单优先，否则正文弱匹配。0 命中只影响展示，绝不据此禁用任何按钮 ---- */
  const onstageIds = useMemo(() => {
    const ids = new Set<string>();
    if (!episodeId) return ids;
    if (overrideIds) {
      for (const id of overrideIds) if (rows.some((r) => String(r.id) === id)) ids.add(id);
      return ids;
    }
    if (!hasScript) return ids;
    for (const r of rows) {
      const n = String(r.name ?? "").trim();
      if (n && scriptText.includes(n)) ids.add(String(r.id));
    }
    return ids;
  }, [episodeId, overrideIds, rows, hasScript, scriptText]);

  const weakHit = (r: CastRow) => {
    const n = String(r.name ?? "").trim();
    return !!n && scriptText.includes(n);
  };

  /** 未采用参考图数 = 「出图 N」的口径 */
  const nocastN = rows.filter((r) => !adoptedOf(r)).length;
  const castBase = hasScript || overrideIds ? rows.filter((r) => onstageIds.has(String(r.id))) : rows;

  const filtered = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    let list = rows;
    if (k) {
      list = list.filter((r) =>
        `${r.name ?? ""} ${r.role ?? ""} ${r.appearance ?? ""} ${r.sheet_prompt ?? ""}`.toLowerCase().includes(k),
      );
    }
    if (chip === "ready") list = list.filter((r) => isReady(r));
    else if (chip === "unready") list = list.filter((r) => !isReady(r));
    else if (chip === "nocast") list = list.filter((r) => !adoptedOf(r));
    else if (chip === "onstage" && onstageIds.size > 0) list = list.filter((r) => onstageIds.has(String(r.id)));
    return list;
  }, [rows, keyword, chip, onstageIds]);

  const current = useMemo(() => rows.find((r) => String(r.id) === openId) ?? null, [rows, openId]);
  const viewLabel = (key: string) => VIEW_PLAN.find((v) => v.key === key)?.label ?? key;

  /** 图片展示槽位：三视图 + 局部细节 4-6 格（只取已采用参考图与 views_json / ref_images） */
  const slotItems = useMemo(() => {
    const refs = refList(current);
    const adopted = adoptedOf(current);
    const viewList = parseViews(current?.views_json);
    const fromSlot = (k: string, i: number, label: string, pathOverride?: string) => {
      const path = pathOverride ?? (i === 0 && adopted ? adopted : refs[i] ?? "");
      const v = viewList.find((x) => x.key === k);
      return {
        key: k,
        label,
        path,
        adopted: !!path && path === adopted,
        refMode: String(v?.reference_mode ?? ""),
        refFrom: String(v?.reference_from ?? ""),
      };
    };
    const base = SLOT_KEYS.map((k, i) => fromSlot(k, i, SLOT_LABELS[k] ?? k));
    const detail = viewList
      .filter((v) => String(v.key ?? "").startsWith("detail_") || String(v.key ?? "").startsWith("cell_"))
      .slice(0, 6)
      .map((v, i) => fromSlot(String(v.key), 3 + i, String(v.label ?? `局部细节 ${i + 1}`), String(v.image ?? "")));
    return [...base, ...detail];
  }, [current]);

  const ASSET_TABS: { key: typeof assetTab; label: string }[] = [
    { key: "character", label: "角色" },
    { key: "location", label: "场景" },
    { key: "prop", label: "道具" },
  ];

  return { ASSET_TABS, castBase, current, filtered, nocastN, onstageIds, slotItems, viewLabel, weakHit };
}

/** useCastingDerived 的对外类型。 */
export type CastingDerived = ReturnType<typeof useCastingDerived>;
