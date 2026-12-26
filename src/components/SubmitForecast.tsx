/**
 * 提交前预告（阶段 4 · P0-2）。
 *
 * 一行小字，写在提交按钮旁边，回答「这次点下去会怎样」：
 *   会提交 N 条任务 · 通道名 · 模型 · 本地/按量
 *
 * 为什么不做成弹窗：预告的价值在于「随手可见」。拦一道确认框只会让人条件反射点「确定」，
 * 反而比一行常驻小字更容易被忽略。真正需要确认的（重建分镜、覆盖产物）另有专门的确认流程。
 *
 * **不写金额**：全库 `price_in/price_out` 都是 0，任何金额都是编的。只给「本地 / 按量」这一层
 * 用户真正能据此决策的信息。
 */
import { AlertTriangle, Coins, HardDrive } from "lucide-react";
import { cn } from "../lib/utils";
import { type ProviderKind } from "../lib/api";
import { useChannelBrief } from "../lib/channels";

export function SubmitForecast({
  kind,
  tasks,
  /** 任务单位，如「镜」「条」「集」；null 时只报通道不报数量 */
  unit = "条",
  /** 额外补充，如「含 3 条重试」 */
  note,
  className,
}: {
  kind: ProviderKind;
  tasks?: number | null;
  unit?: string;
  note?: string;
  className?: string;
}) {
  const ch = useChannelBrief(kind);

  if (!ch.ok) {
    return (
      <span className={cn("inline-flex items-center gap-1 text-micro text-amber-400/80", className)} title="通道配置读取失败，提交前建议先去「设置」确认">
        <AlertTriangle size={11} className="shrink-0" /> 通道未知
      </span>
    );
  }
  if (ch.count === 0) {
    return (
      <span className={cn("inline-flex items-center gap-1 text-micro text-amber-400/80", className)} title="这个类型还没有启用的通道，提交会失败">
        <AlertTriangle size={11} className="shrink-0" /> 无可用通道
      </span>
    );
  }

  const BillingIcon = ch.billing === "本地" ? HardDrive : Coins;
  const countText = tasks === null || tasks === undefined ? "" : `${tasks} ${unit}`;

  return (
    <span
      className={cn("inline-flex min-w-0 items-center gap-1.5 text-micro text-ink-500", className)}
      title={[
        countText ? `本次会提交 ${countText}任务` : "",
        `模型：${ch.label || "—"}`,
        ch.count > 1 ? `另有 ${ch.count - 1} 条同类型通道未参与（按优先级取第一条）` : "",
        ch.billing === "本地" ? "计费：本地运行（不产生云端费用）" : "计费：云端（具体费用以服务商账单为准，本工具不估算金额）",
        note ?? "",
      ]
        .filter(Boolean)
        .join("\n")}
    >
      {countText ? (
        <span className="shrink-0 tabular-nums text-ink-400">
          将提交 <span className="font-medium text-ink-200">{countText}</span>
        </span>
      ) : null}
      <span className="min-w-0 truncate">{ch.label}</span>
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-px text-micro",
          ch.billing === "本地" ? "bg-ink-800 text-ink-400" : "bg-ember-500/12 text-ember-300/90",
        )}
      >
        <BillingIcon size={9} />
        {ch.billing === "本地" ? "本地运行" : "云端计费"}
      </span>
      {note ? <span className="shrink-0 text-ink-600">{note}</span> : null}
    </span>
  );
}
