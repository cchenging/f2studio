/**
 * G-07 字段级保存状态位：固定占位，不靠一闪而过的 toast。
 * 与设置页 SaveState 保持同一文案口径（正在保存 / 已保存 HH:mm:ss / 保存失败：原因）。
 */
import { useSaveStatus, type SaveStatus } from "../../lib/saveStatus";

export function SaveBadge({ statusKey, status }: { statusKey?: string; status?: SaveStatus }) {
  const live = useSaveStatus(statusKey);
  const s = status ?? live;
  if (!s) return null;
  if (s.phase === "saving") {
    return <span className="text-micro leading-4 tabular-nums text-ink-500">正在保存…</span>;
  }
  if (s.phase === "error") {
    const msg = s.error || "未知错误";
    return (
      <span className="text-micro leading-4 tabular-nums text-red-400" title={msg}>
        保存失败：{msg}
      </span>
    );
  }
  const hhmmss = s.at ? new Date(s.at).toLocaleTimeString("zh-CN", { hour12: false }) : "";
  return (
    <span className="text-micro leading-4 tabular-nums text-emerald-400/90" title={`已保存 ${hhmmss}`}>
      已保存{hhmmss ? ` ${hhmmss}` : ""}
    </span>
  );
}
