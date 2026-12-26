/** 美术组派生层：卡片去重、筛选、计数与提示词状态（从 AssetsView 抽出，逻辑零改动）。 */
import { useMemo } from "react";
import { assetUrl } from "../../lib/api";
import type { LightboxItem } from "../../components/ui";
import { isReady, readinessParts, PROMPT_MAX, PROMPT_MIN, type AssetRow, type CatKey, type Kind } from "./shared";
import type { AssetsState } from "./useAssetsState";

export function useAssetsDerived(s: AssetsState) {
  const { kind, locRows, propRows, charRows, bgmRows, keyword, cat, draft, photos, selected } = s;
  /** 两类资产合成一条卡片流（卡上要显示类别标签，所以每张卡自带 kind） */
  const allCards = useMemo(
    () => [
      ...locRows.map((r) => ({ r, k: "location" as Kind })),
      ...propRows.map((r) => ({ r, k: "prop" as Kind })),
    ],
    [locRows, propRows],
  );

  /**
   * 同名同类型合并成一张卡：库里历史遗留的重复行（例如「城中村外卖巷」「医院走廊」各两条）不再并列显示。
   * 保留规则：优先留有参考图/已采用的那条；被合并的份数记在 dup 上，用于卡片角标。
   */
  const dedupCards = useMemo(() => {
    const map = new Map<string, { r: AssetRow; k: Kind; dup: number }>();
    for (const c of allCards) {
      const key = `${c.k}:${String(c.r.name ?? "").trim()}`;
      const prev = map.get(key);
      if (!prev) {
        map.set(key, { ...c, dup: 1 });
        continue;
      }
      const prevHas = String(prev.r.adopted_path ?? "").trim() ? 1 : 0;
      const curHas = String(c.r.adopted_path ?? "").trim() ? 1 : 0;
      const dup = prev.dup + 1;
      if (curHas > prevHas) map.set(key, { ...c, dup });
      else prev.dup = dup;
    }
    return [...map.values()];
  }, [allCards]);

  const cards = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return dedupCards.filter(({ r, k }) => {
      if (cat === "character") return false;
      if (cat === "location" && k !== "location") return false;
      if (cat === "prop" && k !== "prop") return false;
      if (cat === "ready" && !isReady(r, k)) return false;
      if (cat === "missing" && isReady(r, k)) return false;
      if (!kw) return true;
      const hay = [r.name, r.appearance, r.atmosphere, r.func_desc, r.sheet_prompt]
        .map((x) => String(x ?? ""))
        .join(" ")
        .toLowerCase();
      return hay.includes(kw);
    });
  }, [dedupCards, cat, keyword]);

  /** 场景 / 道具封面序列：点任意一张封面即可在本类里连续翻看（与人物参考图一致） */
  const cardCoverItems = useMemo<LightboxItem[]>(() => {
    const out: LightboxItem[] = [];
    for (const { r, k } of cards) {
      const p = String(r.adopted_path ?? "").trim();
      if (!p) continue;
      out.push({
        src: assetUrl(p),
        caption: `${String(r.name ?? "").trim() || "未命名"} · ${k === "location" ? "场景参考图" : "道具参考图"}`,
      });
    }
    return out;
  }, [cards]);

  /** 分类计数与列表保持同一口径：都按同名去重后的卡片数，避免 Tab 数字与可见卡片不符 */
  const kindCount = useMemo(
    () => ({
      location: dedupCards.filter((c) => c.k === "location").length,
      prop: dedupCards.filter((c) => c.k === "prop").length,
    }),
    [dedupCards],
  );
  const readyCount = useMemo(() => dedupCards.filter(({ r, k }) => isReady(r, k)).length, [dedupCards]);
  /** 人物参考图：角色表只读卡片（定妆编辑在「角色与场景」，本页只做索引与跳转） */
  const charCards = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return charRows.filter((r) => {
      if (!kw) return true;
      return [r.name, r.appearance].map((x) => String(x ?? "")).join(" ").toLowerCase().includes(kw);
    });
  }, [charRows, keyword]);
  /** 批量补齐提示词按去重后的卡片走：重复行不再重复占额度 */
  const promptMissing = useMemo(
    () =>
      dedupCards.filter(({ r }) => !String(r.sheet_prompt ?? "").trim()),
    [dedupCards],
  );
  const catChips: { key: CatKey; label: string; count: number }[] = [
    { key: "all", label: "全部", count: dedupCards.length },
    { key: "character", label: "人物参考图", count: charRows.length },
    { key: "location", label: "场景参考图", count: kindCount.location },
    { key: "prop", label: "道具参考图", count: kindCount.prop },
    { key: "bgm", label: "配乐", count: bgmRows.length },
    { key: "ready", label: "就绪", count: readyCount },
    { key: "missing", label: "缺项", count: dedupCards.length - readyCount },
  ];

  const draftSetting = [draft.appearance.trim(), draft.extra.trim()].filter(Boolean).join("；");
  const promptLen = draft.sheet_prompt.trim().length;
  const promptInRange = promptLen >= PROMPT_MIN && promptLen <= PROMPT_MAX;

  const adoptedPath = String(selected?.adopted_path ?? "").trim();
  /** 大图预览的图片序列：采用图排最前（不在候选里也补进去），其余按候选顺序 */
  const photoItems: LightboxItem[] = (() => {
    const nm = String(selected?.name ?? "").trim() || "候选图";
    const paths = photos.map((p) => String(p.path ?? "").trim()).filter(Boolean);
    if (adoptedPath && !paths.includes(adoptedPath)) paths.unshift(adoptedPath);
    return paths.map((path, i) => ({
      src: assetUrl(path),
      caption: `${nm} · 第 ${i + 1}/${paths.length} 张${path === adoptedPath ? "（已采用）" : ""}`,
    }));
  })();
  const parts = selected ? readinessParts(selected, kind) : null;
  const adoptedPhotoId = photos.find((p) => p.adopted === 1)?.id ?? "";

  return {
    adoptedPhotoId,
    allCards,
    dedupCards,
    cards,
    cardCoverItems,
    kindCount,
    readyCount,
    charCards,
    promptMissing,
    catChips,
    draftSetting,
    promptLen,
    promptInRange,
    adoptedPath,
    photoItems,
    parts,
  };
}

export type AssetsDerived = ReturnType<typeof useAssetsDerived>;
