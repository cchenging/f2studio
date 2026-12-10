/**
 * 分集规划的容错解析与校验。
 *
 * 背景：模型不会老实按「第N集|标题|剧情|钩子」输出，常见变体有
 * markdown 表格（首列空、带表头与分隔行）、全角竖线、冒号式、
 * 「第1集 标题：剧情」等。旧实现只认半角竖线，解析空就静默返回 [],
 * 用户只看到一句「没识别出格式」，看不到模型到底写了什么。
 *
 * 这里按行做多形态识别，并把「用了哪种格式」「跳过了哪些行」一并返回，
 * 供页面提示与落盘复盘使用。
 */

export interface PlanRow {
  index: number;
  title: string;
  plot: string;
  hook: string;
  /** 原始行，预览时对照用 */
  raw: string;
}

export type PlanFormat =
  | "pipe"
  | "fullwidth_pipe"
  | "markdown_table"
  | "colon"
  | "number_prefix"
  | "mixed"
  | "none";

export interface PlanSkippedLine {
  line: string;
  reason: string;
}

export interface PlanParseResult {
  rows: PlanRow[];
  usedFormat: PlanFormat;
  rawLineCount: number;
  skipped: PlanSkippedLine[];
}

const HEADER_WORDS = ["集数", "集号", "序号", "编号", "分集", "标题", "剧情", "钩子", "概要", "备注"];
/** 只有分隔符的行：markdown 表格的 |---|---| 或纯 ---- */
const SEPARATOR_RE = /^[\s|:\-—=_+·.]+$/;

/** 全角竖线/冒号/括号归一，去 markdown 加粗与行内代码标记。 */
function normalizeLine(line: string): string {
  return line
    .replace(/\*\*|__|`/g, "")
    .replace(/｜/g, "|")
    .replace(/：/g, ":")
    .replace(/\u3000/g, " ")
    .trim();
}

/** 从行首提取集号，返回集号与剩余文本。 */
function takeIndex(line: string): { index: number; rest: string } | null {
  const patterns: RegExp[] = [
    /^第\s*([0-9]{1,3})\s*[集话回]/,
    /^(?:EP|Ep|ep|E|e)\s*([0-9]{1,3})\b/,
    /^[\[(（【]?\s*([0-9]{1,3})\s*[\])）】]?\s*[.、,:;\-—]\s*/,
    /^([0-9]{1,3})\s+/,
  ];
  for (const re of patterns) {
    const m = line.match(re);
    if (!m) continue;
    const n = Number.parseInt(m[1], 10);
    if (!Number.isFinite(n) || n <= 0) return null;
    return { index: n, rest: line.slice(m[0].length).trim() };
  }
  return null;
}

/** 去掉标题两侧的书名号与引号，去尾部标点。 */
function cleanTitle(t: string): string {
  return t
    .replace(/^[《「『【(\[]+/, "")
    .replace(/[》」』】)\]]+$/, "")
    .replace(/[，,。.;；:]+$/, "")
    .trim();
}

/** 竖线切分；首尾竖线产生的空单元直接扔掉（markdown 表格）。 */
function splitCells(line: string): string[] | null {
  if (!line.includes("|")) return null;
  const cells = line.split("|").map((c) => c.trim());
  if (cells.length > 1 && cells[0] === "") cells.shift();
  if (cells.length > 1 && cells[cells.length - 1] === "") cells.pop();
  return cells.filter((c, i) => !(c === "" && (i === 0 || i === cells.length - 1)));
}

/** 表头判定：首列没有数字，且整行命中表头词。 */
function looksLikeHeader(cells: string[]): boolean {
  if (/[0-9]/.test(cells[0] ?? "")) return false;
  const joined = cells.join("");
  return HEADER_WORDS.some((w) => joined.includes(w));
}

/** 按「——」「—」「--」「:」「;」切分剩余文本，用于冒号式。 */
function splitRest(rest: string): string[] {
  for (const re of [/\s*(?:——|—|--|－)\s*/, /\s*[:;]\s*/]) {
    if (re.test(rest)) {
      const parts = rest.split(re).map((s) => s.trim()).filter(Boolean);
      if (parts.length >= 2) return parts;
    }
  }
  return [rest];
}

/**
 * 逐行容错解析。返回命中的格式、原始行数与跳过原因，
 * 解析为空时调用方必须把原文抛给用户，不得静默。
 */
export function parsePlanDetailed(text: string): PlanParseResult {
  const skipped: PlanSkippedLine[] = [];
  const rows: PlanRow[] = [];
  const forms = new Set<PlanFormat>();
  const lines = String(text ?? "").split(/\r?\n/);
  let rawLineCount = 0;

  for (const original of lines) {
    const trimmed = original.trim();
    if (!trimmed) continue;
    rawLineCount += 1;

    const line = normalizeLine(trimmed);
    if (!line) {
      skipped.push({ line: trimmed, reason: "空白行" });
      continue;
    }
    if (SEPARATOR_RE.test(line)) {
      skipped.push({ line: trimmed, reason: "分隔行" });
      continue;
    }

    const cells = splitCells(line);
    if (cells && looksLikeHeader(cells)) {
      skipped.push({ line: trimmed, reason: "表头" });
      continue;
    }

    // ① 竖线形态（含 markdown 表格与全角竖线）
    if (cells && cells.length >= 2) {
      const head = takeIndex(cells[0]);
      if (!head) {
        skipped.push({ line: trimmed, reason: "首列不是集号" });
        continue;
      }
      const fmt: PlanFormat = trimmed.startsWith("|")
        ? "markdown_table"
        : trimmed.includes("｜")
          ? "fullwidth_pipe"
          : "pipe";
      forms.add(fmt);
      rows.push({
        index: head.index,
        title: cleanTitle(cells[1] ?? ""),
        plot: (cells[2] ?? "").trim(),
        hook: (cells[3] ?? "").trim(),
        raw: trimmed,
      });
      continue;
    }

    // ② 冒号 / 破折号 / 纯数字开头形态
    const head = takeIndex(line);
    if (!head) {
      skipped.push({ line: trimmed, reason: "开头不是集号" });
      continue;
    }
    const parts = splitRest(head.rest.replace(/^[\s:;，,、\-—.]+/, ""));
    const fmt: PlanFormat = /^第/.test(line) ? "colon" : "number_prefix";
    forms.add(fmt);
    rows.push({
      index: head.index,
      title: cleanTitle(parts[0] ?? ""),
      plot: (parts[1] ?? "").trim(),
      hook: (parts[2] ?? "").trim(),
      raw: trimmed,
    });
  }

  if (rows.length === 0) {
    return { rows: [], usedFormat: "none", rawLineCount, skipped };
  }
  const usedFormat: PlanFormat = forms.size === 1 ? ([...forms][0] as PlanFormat) : "mixed";
  return { rows, usedFormat, rawLineCount, skipped };
}

/** 兼容旧调用：只要行数组。 */
export function parsePlan(text: string): PlanRow[] {
  return parsePlanDetailed(text).rows;
}

export const PLAN_FORMAT_LABEL: Record<PlanFormat, string> = {
  pipe: "半角竖线",
  fullwidth_pipe: "全角竖线",
  markdown_table: "markdown 表格",
  colon: "冒号式",
  number_prefix: "数字开头",
  mixed: "混合格式",
  none: "未识别",
};

/** 给用户看的一句话格式说明，如「识别为 markdown 表格，共 12 集」。 */
export function describePlanFormat(r: PlanParseResult): string {
  if (r.rows.length === 0) {
    return `未识别出任何分集（原始 ${r.rawLineCount} 行）`;
  }
  return `识别为${PLAN_FORMAT_LABEL[r.usedFormat]}，共 ${r.rows.length} 集`;
}

export type PlanIssueKind = "bad_index" | "dup_index" | "dup_title" | "placeholder";

export interface PlanIssue {
  index: number;
  title: string;
  kind: PlanIssueKind;
  message: string;
}

const PLACEHOLDER_HINTS = ["≤", "标题", "待定", "TBD", "tbd", "未定", "集数", "钩子", "剧情", "…", "..."];

/** 标题是不是占位文本（模型把 prompt 里的字段说明抄下来了）。 */
export function isPlaceholderTitle(title: string, index: number): boolean {
  const t = String(title ?? "").trim();
  if (!t) return true;
  if (t === `第${index}集`) return true;
  return PLACEHOLDER_HINTS.some((h) => t.includes(h));
}

/**
 * 建集前的校验：集号必须是正整数且批内唯一，标题不能重复、不能是占位文本。
 * 与「已存在的集」同号不算错——那是更新（只补标题与空大纲），由调用方在提示里说明。
 */
export function validatePlanRows(
  rows: PlanRow[],
  existing: { index_no?: number | string; title?: string }[] = [],
): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const seenIndex = new Map<number, number>();
  const seenTitle = new Map<string, number>();

  for (const row of rows) {
    if (!Number.isInteger(row.index) || row.index <= 0) {
      issues.push({ index: row.index, title: row.title, kind: "bad_index", message: `集号「${row.index}」不是正整数` });
      continue;
    }
    seenIndex.set(row.index, (seenIndex.get(row.index) ?? 0) + 1);
    const t = row.title.trim();
    if (t) seenTitle.set(t, (seenTitle.get(t) ?? 0) + 1);
    if (isPlaceholderTitle(t, row.index)) {
      issues.push({
        index: row.index,
        title: t,
        kind: "placeholder",
        message: `第${row.index}集的标题是占位文本「${t || "空"}」，请改成真正的集名`,
      });
    }
  }

  for (const [index, n] of seenIndex) {
    if (n > 1) {
      issues.push({ index, title: "", kind: "dup_index", message: `集号 ${index} 在本批规划里出现 ${n} 次` });
    }
  }
  for (const [title, n] of seenTitle) {
    if (n > 1) {
      issues.push({ index: 0, title, kind: "dup_title", message: `标题「${title}」在本批规划里重复 ${n} 次` });
    }
  }
  // 与已存在的其它集撞标题（同号更新不算）
  const occupied = new Map(
    existing
      .map((e) => [String(e.title ?? "").trim(), Number(e.index_no ?? 0)] as const)
      .filter(([t]) => t.length > 0),
  );
  for (const row of rows) {
    const t = row.title.trim();
    if (!t) continue;
    const owner = occupied.get(t);
    if (owner != null && owner !== row.index) {
      issues.push({ index: row.index, title: t, kind: "dup_title", message: `标题「${t}」已被第${owner}集使用` });
    }
  }
  return issues;
}