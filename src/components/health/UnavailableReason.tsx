/**
 * 「不可用原因」统一 chip（G-14）。
 *
 * 词形、解释句、修复动作全部来自 lib/health/tokens.ts；点击一律调 `openReason`，
 * 由 App 根部的 ReasonLayer 展开**同一个**解释面板（同句解释 + 同句修复动作）。
 * 不允许在调用方另写状态词或另弹一套说明。
 */
import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { healthWord, type HealthCode } from "../../lib/health/tokens";
import type { HealthItem } from "../../lib/health/report";
import { openReason } from "../../lib/health/reasonBus";

export function ReasonChip({
  code,
  items,
  label,
  tone = "warn",
  className,
  title,
  fix,
}: {
  code: HealthCode;
  /** 相关条目（传给解释面板）；不传则只解释词本身 */
  items?: readonly HealthItem[];
  /** 默认显示词本身；可带数量，例如「缺参考图 2」 */
  label?: ReactNode;
  tone?: "warn" | "neutral";
  className?: string;
  /** 默认用词表解释句；可覆盖为对象说明 */
  title?: string;
  /** 调用方自定义修复动作（例如先切 tab 再定位）；不传按词表 goto 跳工作区 */
  fix?: () => void;
}) {
  const w = healthWord(code);
  return (
    <button
      type="button"
      data-reason-code={code}
      data-health-word={w.word}
      title={title ?? w.explain}
      aria-label={`${w.word}：查看原因与修复动作`}
      className={cn(
        "f2-focus inline-flex items-center gap-1 rounded border px-1 py-0.5 text-micro font-medium leading-4 transition-colors",
        tone === "warn"
          ? "border-amber-900/70 bg-amber-950/25 text-amber-300 hover:border-amber-700"
          : "border-ink-700 bg-ink-800/80 text-ink-300 hover:border-ink-500 hover:text-ink-100",
        className,
      )}
      onClick={(e) => {
        // 卡片/表格行本身可点，点 chip 只开原因面板，不触发外层跳转
        e.stopPropagation();
        openReason({ code, items, fix });
      }}
    >
      {label ?? w.word}
    </button>
  );
}
