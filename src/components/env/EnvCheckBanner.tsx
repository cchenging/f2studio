/**
 * G-15 顶部环境提醒：启动体检发现失败/告警/待确认项时显示，点击直达「设置 → 关于」的体检卡。
 * 忽略只对本次结果生效：重新体检得到新结果（at 变化）会再次提醒。
 */
import { useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { useEnvCheck } from "./useEnvCheck";
import { firstEnvProblem } from "../../lib/envcheck";

export function EnvCheckBanner({ onOpen }: { onOpen: () => void }) {
  const st = useEnvCheck();
  const [dismissedAt, setDismissedAt] = useState(0);
  const report = st.report;
  if (!report || report.ok || st.at === 0 || dismissedAt === st.at) return null;
  const first = firstEnvProblem(report);
  const severe = report.level === "fail";
  return (
    <div
      role="alert"
      data-env-banner={report.level}
      className={
        severe
          ? "flex shrink-0 items-center gap-2 border-b border-red-500/30 bg-red-950/40 px-4 py-1.5 text-micro text-red-300"
          : "flex shrink-0 items-center gap-2 border-b border-amber-500/30 bg-amber-950/40 px-4 py-1.5 text-micro text-amber-300"
      }
    >
      <AlertTriangle size={13} strokeWidth={1.5} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate" title={report.summary}>
        {report.summary}
        {first ? ` · ${first.title}：${first.verdict}` : ""}
      </span>
      <button
        type="button"
        className="f2-focus shrink-0 underline hover:no-underline"
        onClick={onOpen}
      >
        查看体检
      </button>
      <button
        type="button"
        aria-label="忽略本次环境提醒"
        title="忽略本次提醒（重新体检后再提醒）"
        className="f2-focus shrink-0 rounded p-0.5 opacity-80 hover:opacity-100"
        onClick={() => setDismissedAt(st.at)}
      >
        <X size={13} strokeWidth={1.5} />
      </button>
    </div>
  );
}
