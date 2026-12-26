/**
 * 「不可用原因」解释面板的数据模型（G-14）。
 *
 * 任何位置（镜头卡徽章、体检条、门禁、合成缺口、合成页草案标记）点击一个状态词，
 * 都打开**同一个解释面板**：词、解释句、涉及条目、修复动作，全部来自本模型，
 * 不允许各界面自己拼一段近似文案。
 *
 * 纯函数、零 React、零 window —— 便于单测锁定口径；派发/订阅见 reasonBus.ts。
 */
import { healthWord, type HealthCode } from "./tokens";
import type { HealthItem } from "./report";

/** 打开面板时携带的请求 */
export interface ReasonRequest {
  code: HealthCode;
  /** 相关条目（可为空：只解释词本身）；面板只展示同词条目 */
  items?: readonly HealthItem[];
  /** 调用方自定义修复动作（例如先切 tab 再定位）；不传则按词表 goto 跳工作区 */
  fix?: () => void;
}

/** 面板一次最多列 8 条，其余归并成一句「另有 N 项」 */
export const REASON_PANEL_MAX_ITEMS = 8;

export interface ReasonPanelModel {
  code: HealthCode;
  /** 唯一状态词 */
  word: string;
  /** 唯一解释句（这个词为什么意味着不能用） */
  explain: string;
  /** 唯一修复动作文案 */
  fix: string;
  /** 修复入口工作区 */
  goto: string;
  /** 同词条目总数 */
  total: number;
  /** 展示的条目（最多 8 条） */
  items: HealthItem[];
  /** 超出展示上限的条数 */
  more: number;
}

/**
 * 由请求生成面板内容。同一个 code 无论从哪点开，word / explain / fix / goto 逐字相同。
 * items 只保留同词条目，避免调用方混传导致面板串词。
 */
export function buildReasonPanel(req: { code: HealthCode; items?: readonly HealthItem[] }): ReasonPanelModel {
  const w = healthWord(req.code);
  const same = (req.items ?? []).filter((it) => it && it.code === req.code);
  const shown = same.slice(0, REASON_PANEL_MAX_ITEMS);
  return {
    code: w.code,
    word: w.word,
    explain: w.explain,
    fix: w.fix,
    goto: w.goto,
    total: same.length,
    items: shown,
    more: Math.max(0, same.length - shown.length),
  };
}

/** 面板标题：固定「不可用原因 · 词」，各入口一致 */
export function reasonPanelTitle(word: string): string {
  return `不可用原因 · ${word}`;
}

/**
 * 从一批体检条目里按词表顺序挑出某几个词，供门禁/分段等局部区展示。
 * 词形与顺序都走词表，不在这里另排。
 */
export function pickReasonItems(
  items: readonly HealthItem[] | null | undefined,
  codes: readonly HealthCode[],
): HealthItem[] {
  const all = items ?? [];
  return codes.flatMap((code) => all.filter((it) => it && it.code === code));
}
