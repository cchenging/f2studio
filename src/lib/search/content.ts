/**
 * G-12 内容级检索（纯逻辑，可单测）。
 *
 * 检索范围 = 当前项目：所有集的分镜（台词 / 画面描述 / 动作 / 镜号）+
 * 角色 / 场景 / 道具名称。数据由 CommandPalette 打开时用已有 db_list 拉一次
 * （见 loadContentIndex.ts），本文件只做「给定索引 + 关键词 → 分组命中」。
 *
 * 约定：
 *  - 大小写不敏感；中文输入法夹带的空白按忽略空白再匹配一次（「陈 小满」也能命中「陈小满」）；
 *  - 纯数字 / 「第3镜」/「镜3」/「#3」按镜号精确命中；
 *  - 每镜只保留得分最高的一处命中（镜号 > 台词 > 画面 > 动作），避免同一镜刷屏；
 *  - 结果按「镜头内容 → 角色 → 场景与道具」分组、组内按得分降序，每组最多 perGroup 条。
 */

export interface SearchEpisode {
  id: string;
  index_no: number;
  title?: string | null;
}

export interface SearchShot {
  id: string;
  episode_id: string;
  index_no: number;
  description?: string | null;
  dialogue?: string | null;
  action?: string | null;
}

export interface SearchNameRow {
  id: string;
  name?: string | null;
}

export interface ContentIndex {
  episodes: SearchEpisode[];
  shots: SearchShot[];
  characters: SearchNameRow[];
  locations: SearchNameRow[];
  props: SearchNameRow[];
}

export type ContentKind = "shot" | "character" | "location" | "prop";
/** 分组与命令面板 GROUP_LABEL 对应：镜头内容 / 角色 / 场景与道具 */
export type ContentGroup = "shot" | "character" | "asset";
export type ContentField = "index" | "dialogue" | "description" | "action" | "name";

export interface ContentHit {
  /** 稳定唯一 key（列表渲染用） */
  key: string;
  kind: ContentKind;
  group: ContentGroup;
  /** 列表主文本：命中片段（带省略号）或资产名称 */
  label: string;
  /** 列表右侧位置说明：第 N 集 · 第 M 镜 · 台词 / 角色 · 项目资产 */
  hint: string;
  field: ContentField;
  score: number;
  /** 深链目标（镜头类） */
  episodeId?: string;
  shotId?: string;
  indexNo?: number;
  /** 资产 id（角色 / 场景 / 道具） */
  targetId?: string;
}

const GROUP_ORDER: ContentGroup[] = ["shot", "character", "asset"];

/** 「3」「第3镜」「镜3」「#3」「3号」→ 3；其余返回 null */
export function parseShotIndexQuery(query: string): number | null {
  const t = String(query ?? "").trim().replace(/\s+/g, "");
  if (!t) return null;
  const m = /^(?:第)?#?(\d{1,4})(?:镜|号)?$/.exec(t) ?? /^镜#?(\d{1,4})$/.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

const lower = (s: unknown) => String(s ?? "").toLowerCase();
const compactStr = (s: string) => s.replace(/\s+/g, "");

/** 先直接子串匹配，失败再去空白匹配（中文输入法常带空格） */
function matches(text: string, qRaw: string, qCompact: string): boolean {
  if (!text || !qRaw) return false;
  const low = lower(text);
  if (low.includes(qRaw)) return true;
  return qCompact.length > 0 && compactStr(low).includes(qCompact);
}

/** 在扁平化文本里定位关键词区间；带回原始坐标（空格已折叠） */
function findSpan(flat: string, qRaw: string, qCompact: string): [number, number] | null {
  const low = flat.toLowerCase();
  const direct = low.indexOf(qRaw);
  if (direct >= 0) return [direct, direct + qRaw.length];
  if (!qCompact) return null;
  let ci = 0;
  let start = -1;
  for (let i = 0; i < low.length; i++) {
    const ch = low[i];
    if (/\s/.test(ch)) continue;
    if (ch === qCompact[ci]) {
      if (ci === 0) start = i;
      ci++;
      if (ci === qCompact.length) return [start, i + 1];
    } else if (ch === qCompact[0]) {
      ci = 1;
      start = i;
    } else {
      ci = 0;
      start = -1;
    }
  }
  return null;
}

/** 截一段带上文省略号的片段（空白折叠成单空格） */
function snippet(text: string, qRaw: string, qCompact: string, radius = 14): string {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return "";
  const span = qRaw ? findSpan(flat, qRaw, qCompact) : null;
  if (!span) return clipFlat(flat, radius * 2 + 4);
  const s = Math.max(0, span[0] - radius);
  const e = Math.min(flat.length, span[1] + radius);
  return `${s > 0 ? "…" : ""}${flat.slice(s, e)}${e < flat.length ? "…" : ""}`;
}

function clipFlat(text: string, max: number): string {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max)}…`;
}

interface ShotCandidate {
  field: ContentField;
  hint: string;
  score: number;
  label: string;
}

function bestShotHit(shot: SearchShot, qRaw: string, qCompact: string, idxNo: number | null): ShotCandidate | null {
  const cands: ShotCandidate[] = [];
  if (idxNo !== null && Number(shot.index_no) === idxNo) {
    const desc = clipFlat(String(shot.description ?? shot.dialogue ?? ""), 22);
    cands.push({
      field: "index",
      hint: "镜号",
      score: 100,
      label: `第${idxNo}镜${desc ? ` · ${desc}` : ""}`,
    });
  }
  const textFields: { field: ContentField; hint: string; text: string; score: number; quote: boolean }[] = [
    { field: "dialogue", hint: "台词", text: String(shot.dialogue ?? ""), score: 60, quote: true },
    { field: "description", hint: "画面", text: String(shot.description ?? ""), score: 45, quote: false },
    { field: "action", hint: "动作", text: String(shot.action ?? ""), score: 35, quote: false },
  ];
  for (const f of textFields) {
    if (!matches(f.text, qRaw, qCompact)) continue;
    const snip = snippet(f.text, qRaw, qCompact);
    if (!snip) continue;
    cands.push({ field: f.field, hint: f.hint, score: f.score, label: f.quote ? `「${snip}」` : snip });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => b.score - a.score);
  return cands[0];
}

function nameHits(
  rows: SearchNameRow[],
  kind: "character" | "location" | "prop",
  group: ContentGroup,
  hint: string,
  qRaw: string,
  qCompact: string,
): ContentHit[] {
  const out: ContentHit[] = [];
  for (const r of rows) {
    const name = String(r.name ?? "").trim();
    if (!name || !matches(name, qRaw, qCompact)) continue;
    out.push({
      key: `${kind}-${r.id}`,
      kind,
      group,
      label: name,
      hint,
      field: "name",
      score: lower(name) === qRaw ? 90 : 75,
      targetId: String(r.id),
    });
  }
  out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, "zh"));
  return out;
}

/**
 * 内容检索入口。
 * @param perGroup 每组最多返回多少条（默认 3，命令面板单屏可见）
 */
export function searchContent(index: ContentIndex, query: string, perGroup: number = 3): ContentHit[] {
  const qRaw = String(query ?? "").trim().toLowerCase();
  if (!qRaw) return [];
  const qCompact = compactStr(qRaw);
  const idxNo = parseShotIndexQuery(qRaw);
  const epById = new Map(index.episodes.map((e) => [String(e.id), e]));
  const epOrder = new Map(index.episodes.map((e) => [String(e.id), Number(e.index_no) || 0]));

  const shots: ContentHit[] = [];
  for (const shot of index.shots) {
    const ep = epById.get(String(shot.episode_id));
    if (!ep) continue; // 找不到所属集（脏数据 / 已删集）不硬猜，宁可不命中
    const best = bestShotHit(shot, qRaw, qCompact, idxNo);
    if (!best) continue;
    shots.push({
      key: `shot-${shot.id}`,
      kind: "shot",
      group: "shot",
      label: best.label,
      hint: `第${Number(ep.index_no)}集 · 第${Number(shot.index_no)}镜 · ${best.hint}`,
      field: best.field,
      score: best.score,
      episodeId: String(shot.episode_id),
      shotId: String(shot.id),
      indexNo: Number(shot.index_no),
    });
  }
  shots.sort(
    (a, b) =>
      b.score - a.score ||
      (epOrder.get(String(a.episodeId)) ?? 0) - (epOrder.get(String(b.episodeId)) ?? 0) ||
      (a.indexNo ?? 0) - (b.indexNo ?? 0),
  );

  const characters = nameHits(index.characters, "character", "character", "角色 · 项目资产", qRaw, qCompact);
  const assets = [
    ...nameHits(index.locations, "location", "asset", "场景 · 项目资产", qRaw, qCompact),
    ...nameHits(index.props, "prop", "asset", "道具 · 项目资产", qRaw, qCompact),
  ].sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, "zh"));

  const byGroup: Record<ContentGroup, ContentHit[]> = { shot: shots, character: characters, asset: assets };
  const limit = Math.max(1, Math.floor(perGroup));
  return GROUP_ORDER.flatMap((g) => byGroup[g].slice(0, limit));
}
