/**
 * L1 零 token 快路径（spec §4）：先把最常用的七句话直接变成动作，
 * 不调模型、不看网络。命中不了才交给 L2 的 `crew_intent` 场景。
 */
import type { ActionArgs } from "./actions";

export interface ParseHit {
  action: string;
  args: ActionArgs;
  /** 命中的是哪条规则，调试与消息气泡都用它 */
  why: string;
}

const CN: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

/** 「第十二集」也要能认 */
export function cnNum(raw: string): number {
  const t = raw.trim();
  if (/^\d+$/.test(t)) return Number(t);
  if (t === "十") return 10;
  const m = t.match(/^十(.)$/);
  if (m) return 10 + (CN[m[1]] ?? 0);
  const n = t.match(/^(.)十(.)?$/);
  if (n) return (CN[n[1]] ?? 0) * 10 + (n[2] ? CN[n[2]] ?? 0 : 0);
  return CN[t] ?? 0;
}

interface FastRule {
  re: RegExp;
  make: (m: RegExpMatchArray) => ParseHit;
}

/** 顺序即优先级：越具体的放前面，避免「全部重试」被「重试」抢走 */
const RULES: FastRule[] = [
  { re: /(全部重试|都重试|全部重来)/, make: () => ({ action: "task.retryAll", args: {}, why: "全部重试" }) },
  { re: /(暂停|先停|stop)/i, make: () => ({ action: "run.pause", args: {}, why: "暂停" }) },
  { re: /(停止|别跑了|取消跑|stop all)/, make: () => ({ action: "run.stop", args: {}, why: "停止" }) },
  { re: /(继续|接着跑|恢复)/, make: () => ({ action: "run.resume", args: {}, why: "继续" }) },
  { re: /第\s*([0-9一二三四五六七八九十]+)\s*集/, make: (m) => ({ action: "episode.switch", args: { no: cnNum(m[1]) }, why: "切集" }) },
  { re: /(重出(这|当前)?镜|这镜(再来|重出))/, make: () => ({ action: "shot.regenerate", args: {}, why: "重出这镜" }) },
  { re: /(重试|重来)/, make: () => ({ action: "task.retry", args: {}, why: "重试" }) },
];

/** 命中返回动作，不命中返回 null（调用方再决定要不要走 L2） */
export function parseFast(text: string): ParseHit | null {
  const t = (text || "").trim();
  if (!t || t.length > 40) return null;
  for (const r of RULES) {
    const m = t.match(r.re);
    if (m) return r.make(m);
  }
  return null;
}

/** 明显不是指令的句子别浪费模型调用 */
export function worthLlm(text: string): boolean {
  const t = (text || "").trim();
  if (t.length < 2) return false;
  return /[?？吗呢吧怎么什么为何能不能可不可以帮我把给我]/.test(t) || t.length <= 24;
}

