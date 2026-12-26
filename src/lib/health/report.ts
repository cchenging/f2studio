/**
 * 体检报告（唯一判定 → 唯一清单 → 唯一文案）。
 *
 * 过去五处各算一套（videoGate / HealthBar 四节点 / AssetsNotices / compose_skips_draft /
 * assets::readiness），同一件事在不同界面换个词说一遍（草稿图 / 草案 / 参考待绑定 / 缺定妆）。
 * 现在统一为：**谁有什么数据就往这里喂**，由本文件产出 `HealthItem[]`，
 * 各界面只负责用 `HealthCenter` 把清单渲染出来，不得再自己拼状态词。
 *
 * 判定口径本身不动（真源仍是后端 assets::readiness / episode_asset_readiness /
 * episode_production_plan），本文件只做「翻译 + 归并」，纯函数、零 API、零 React。
 */
import { HEALTH_WORDS, healthWord, type HealthCode } from "./tokens";

/** 一条体检问题：词从 tokens 取，成因写 detail，对象写清楚是谁/第几镜 */
export interface HealthItem {
  code: HealthCode;
  /** 角色名 / 第03镜 / 场景名；聚合类问题写「N 个镜头」 */
  object: string;
  /** 一句话成因（**不要**再写状态词，避免同一个词两种说法） */
  detail: string;
}

/** 门禁真源 `episode_asset_readiness` 的最小结构（避免 lib 依赖 api 的整条链路） */
export interface HealthGateLike {
  blocked?: boolean;
  characters?: {
    id?: string | null;
    name?: string | null;
    ready?: boolean;
    prompt_ready?: boolean;
    casting_adopted?: boolean;
    missing?: string[];
  }[];
  unbound_shots?: unknown[];
}

/** 镜头最小结构（字段名与 shot 表一致） */
export interface HealthShotLike {
  id?: string | null;
  index_no?: number | string | null;
  image_path?: string | null;
  video_path?: string | null;
  audio_path?: string | null;
  dialogue?: string | null;
  image_draft?: number | string | null;
  source_script_hash?: string | null;
}

const isDraft = (s: HealthShotLike) => String(s.image_draft ?? "0") === "1";

function shotNo(s: HealthShotLike): string {
  const n = Number(s.index_no);
  return Number.isFinite(n) ? `第${String(n).padStart(2, "0")}镜` : "未编号镜头";
}

function blank(v: unknown): boolean {
  return String(v ?? "").trim() === "";
}

/** 角色缺参考图（定妆口径：casting_ref 或照片表 adopted=1，由后端 readiness 给） */
export function refMissingChars(gate: HealthGateLike | null | undefined) {
  return (gate?.characters ?? []).filter((c) => c.casting_adopted !== true);
}

/** 镜头级四类原因的成因句（G-14：全站唯一，解释面板、体检清单、卡片徽章都读这一份） */
export const SHOT_ITEM_DETAIL = {
  draft_image: "出图时没有参考图，这张静帧不进合成",
  stale_image: "正文改过，这张图还是旧正文出的",
  no_video: "这一镜还没有视频，合成时只能用静帧补时长",
  no_voice: "有台词但还没有配音，这一段会静音",
} as const;

/**
 * 单个镜头的不可用原因（按词表顺序：图为草案 → 图已过期 → 缺视频 → 缺音色）。
 * 与 `buildHealthItems` 的逐镜部分完全同源：后者也调本函数，不再另写一套判定与成因。
 */
export function buildShotHealthItems(s: HealthShotLike, scriptHash?: string | null): HealthItem[] {
  const out: HealthItem[] = [];
  // 图为草案：有静帧但是草案（出图时没取到参考图），合成会跳过
  if (isDraft(s) && !blank(s.image_path)) {
    out.push({ code: "draft_image", object: shotNo(s), detail: SHOT_ITEM_DETAIL.draft_image });
  }
  // 图已过期：正文改过，静帧还是旧正文出的（没有 hash 的旧数据不误报）
  const hash = String(scriptHash ?? "").trim();
  if (hash) {
    const own = String(s.source_script_hash ?? "").trim();
    if (own && own !== hash && !blank(s.image_path)) {
      out.push({ code: "stale_image", object: shotNo(s), detail: SHOT_ITEM_DETAIL.stale_image });
    }
  }
  // 缺视频
  if (blank(s.video_path)) {
    out.push({ code: "no_video", object: shotNo(s), detail: SHOT_ITEM_DETAIL.no_video });
  }
  // 缺音色：有台词但没配音
  if (!blank(s.dialogue) && blank(s.audio_path)) {
    out.push({ code: "no_voice", object: shotNo(s), detail: SHOT_ITEM_DETAIL.no_voice });
  }
  return out;
}

/**
 * 造体检清单。三处数据都可缺，缺哪块就不产出那块的条目（不猜）。
 * 顺序固定按词表顺序，同一词内按对象在入参里的顺序。
 */
export function buildHealthItems(src: {
  gate?: HealthGateLike | null;
  shots?: readonly HealthShotLike[] | null;
  /** 本集正文指纹；旧数据没有 hash 时不报「图已过期」 */
  scriptHash?: string | null;
}): HealthItem[] {
  const items: HealthItem[] = [];
  const gate = src.gate ?? null;
  const shots = src.shots ?? null;

  // 1) 缺角色绑定：镜头没绑定任何角色，门禁对这些镜头无从判定
  const unbound = (gate?.unbound_shots ?? []).length;
  if (unbound > 0) {
    items.push({
      code: "unbound",
      object: `${unbound} 个镜头`,
      detail: "镜头没绑定角色，跨镜一致性无法判定（按角色名回填即可）",
    });
  }

  // 2) 缺参考图：角色还没选参考图 → 现在出图只会是草案
  for (const c of refMissingChars(gate)) {
    const name = String(c.name ?? "").trim() || String(c.id ?? "") || "未命名角色";
    items.push({
      code: "no_ref",
      object: name,
      detail: "还没选参考图（依据已采用的参考图，不看候选图）",
    });
  }

  if (shots) {
    // 镜头级四类原因（图为草案 / 图已过期 / 缺视频 / 缺音色）：与卡片徽章、解释面板同一份逐镜判定
    for (const s of shots) items.push(...buildShotHealthItems(s, src.scriptHash));
  }

  const order = new Map(HEALTH_WORDS.map((w, i) => [w.code, i]));
  return items.sort((a, b) => (order.get(a.code) ?? 99) - (order.get(b.code) ?? 99));
}

/** 按词聚合后的一组（渲染用） */
export interface HealthGroup {
  code: HealthCode;
  word: string;
  fix: string;
  goto: string;
  count: number;
  items: HealthItem[];
}

export function groupHealth(items: readonly HealthItem[]): HealthGroup[] {
  const out: HealthGroup[] = [];
  for (const w of HEALTH_WORDS) {
    const hit = items.filter((it) => it.code === w.code);
    if (hit.length === 0) continue;
    out.push({ code: w.code, word: w.word, fix: w.fix, goto: w.goto, count: hit.length, items: hit });
  }
  return out;
}

/** 「缺参考图 2 · 图为草案 3」——短横排，给体检条与提示语用 */
export function healthSummaryText(items: readonly HealthItem[]): string {
  return groupHealth(items)
    .map((g) => `${g.word} ${g.count}`)
    .join(" · ");
}

/** 「缺参考图 2 · 图为草案 3」的纯数量口径（进「拆镜头」前的一句话用） */
export function healthCounts(items: readonly HealthItem[]): { word: string; count: number }[] {
  return groupHealth(items).map((g) => ({ word: g.word, count: g.count }));
}

/** 按词表顺序挑出指定词的条目：门禁、体检分段等局部展开区复用同一批条目 */
export function pickHealthItems<T extends { code: HealthCode }>(
  items: readonly T[],
  codes: readonly HealthCode[],
): T[] {
  return items.filter((it) => codes.includes(it.code));
}

/** 单条问题的完整说法：`词：对象 · 成因`（列表行、title、日志都用这一种写法） */
export function healthItemText(it: HealthItem): string {
  const w = healthWord(it.code).word;
  return `${w}：${it.object} · ${it.detail}`;
}

/** 资产/角色行的最小结构（asset_list 附带的就绪字段，与 api model 同名字段） */
export interface HealthAssetLike {
  name?: string | null;
  prompt_ready?: boolean;
  casting_adopted?: boolean;
  adopted_path?: string | null;
  ready?: boolean;
}

/**
 * 资产页 / 角色表的体检条目：**只报「有没有采用图」这一件事**。
 * 名称/设定/提示词齐不齐属于编辑完整度（编辑器里逐项提示），不是用户视角的素材状态，
 * 不要在这里凑成第 7、第 8 个状态词。
 */
export function buildAssetHealthItems(rows: readonly HealthAssetLike[], noun = "资产"): HealthItem[] {
  const out: HealthItem[] = [];
  for (const r of rows) {
    const name = String(r.name ?? "").trim();
    if (!name) continue;
    const hasImg = r.casting_adopted === true || Boolean(String(r.adopted_path ?? "").trim());
    if (hasImg) continue;
    out.push({ code: "no_ref", object: name, detail: `${noun}还没采用参考图，出图只能用文字描述` });
  }
  return out;
}