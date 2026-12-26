/**
 * 角色与场景 · 派生值
 *
 * P3 拆分：只做代码移动。出场判定、过滤结果、当前角色、照片分组与选中图等派生集中在这里，
 * 不发起任何 api 调用，也不写状态。
 */
import type { CastingState } from "./useCastingState";
import { SLOT_KEYS, SLOT_LABELS, VIEW_PLAN, adoptedOf, isReady, parseViews, refList, type CastRow } from "./shared";
import { type AssetPhoto } from "../../lib/api";
import { useMemo } from "react";

export function useCastingDerived(s: CastingState) {
  const { assetTab, chip, episodeId, hasScript, keyword, openId, overrideIds, photos, rows, scriptText,
     selPhoto, views,
  } = s;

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

  /* ---- 派生计数 ---- */
  /** 未采用参考图数 = 「出图 N」的口径（Tab/下拉不再重复显示同一个数） */
  const nocastN = rows.filter((r) => !adoptedOf(r)).length;
  /** 定妆进度的分母：有正文且未确认名单时只数本集出场（没正文退全项目，不谎报） */
  const castBase = hasScript || overrideIds ? rows.filter((r) => onstageIds.has(String(r.id))) : rows;

  /* 搜索（名称/定位/提示词文本）+ chip 叠加过滤；本集出场 0 命中时回退全项目卡墙，绝不空白 */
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

  /* ---- 抽屉草稿 ---- */
  const current = useMemo(() => rows.find((r) => String(r.id) === openId) ?? null, [rows, openId]);

  /* ---- 渲染辅助 ---- */

  const viewLabel = (key: string) => VIEW_PLAN.find((v) => v.key === key)?.label ?? key;

  /** 三槽图源：照片表对应视角优先（该视角已采用的排在最前），退 ref_images 前三张；一并带上该视角的参考图口径 */
  const slotItems = useMemo(() => {
    const refs = refList(current);
    const views = parseViews(current?.views_json);
    return SLOT_KEYS.map((k) => {
      const cand = photos.filter((x) => String(x.view_key ?? "") === k && !!String(x.path ?? "").trim());
      const p = cand.find((x) => Number(x.adopted ?? 0) === 1) ?? cand[0];
      const path = p ? String(p.path) : refs[SLOT_KEYS.indexOf(k)] ?? "";
      const v = views.find((x) => x.key === k);
      return {
        key: k,
        label: SLOT_LABELS[k] ?? k,
        path,
        photoId: p ? String(p.id) : undefined,
        adopted: !!p && Number(p.adopted ?? 0) === 1,
        refMode: String(v?.reference_mode ?? ""),
        refFrom: String(v?.reference_from ?? ""),
      };
    });
  }, [photos, current]);

  /** 候选图按视角分组（同一视角多版并排）；分镜回流图单独归到 fromShot，不混进参考图候选 */
  const photoGroups = useMemo(() => {
    const order = VIEW_PLAN.map((v) => v.key);
    const groups = new Map<string, AssetPhoto[]>();
    for (const p of photos) {
      if (String(p.source ?? "") === "from_shot") continue;
      const k = String(p.view_key ?? "") || "other";
      const bucket = groups.get(k);
      if (bucket) bucket.push(p);
      else groups.set(k, [p]);
    }
    return [...groups.entries()].sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, [photos]);

  /** 分镜回流图：采用镜头画面时追加进来的留档，不是参考图候选 */
  const fromShotPhotos = useMemo(
    () => photos.filter((p) => String(p.source ?? "") === "from_shot"),
    [photos],
  );

  const fallbackRefs = useMemo(() => (photos.length === 0 ? refList(current) : []), [photos, current]);

  const selPhotoObj = photos.find((p) => String(p.id) === selPhoto) ?? null;
  const selPath = selPhotoObj
    ? String(selPhotoObj.path ?? "")
    : selPhoto && fallbackRefs.includes(selPhoto)
      ? selPhoto
      : "";
  const selCaption = selPhotoObj
    ? `${viewLabel(String(selPhotoObj.view_key ?? ""))}${Number(selPhotoObj.adopted ?? 0) === 1 ? " · 已采用" : String(selPhotoObj.source ?? "") === "from_shot" ? " · 来自分镜" : ""}`
    : selPath
      ? "旧参考图"
      : "";

  /** 当前选中图是不是正面基准（旧参考图没有视角，按正面处理） */
  const selIsBase = (() => {
    const vk = String(selPhotoObj?.view_key ?? "").trim();
    if (!selPhotoObj) return true;
    return vk === "" || vk === "front";
  })();

  const ASSET_TABS: { key: typeof assetTab; label: string }[] = [
    { key: "character", label: "角色" },
    { key: "location", label: "场景" },
    { key: "prop", label: "道具" },
    { key: "video", label: "参考视频" },
  ];

  return { ASSET_TABS, castBase, current, fallbackRefs, filtered, fromShotPhotos, nocastN, onstageIds,
     photoGroups, selCaption, selIsBase, selPath, selPhotoObj, slotItems, viewLabel, weakHit,
  };
}

/** useCastingDerived 的对外类型。 */
export type CastingDerived = ReturnType<typeof useCastingDerived>;
