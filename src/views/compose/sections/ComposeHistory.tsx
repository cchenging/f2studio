/**
 * 合成页历史区：成片链路脏标记（T4-1）+「上次成片」卡。
 * 渲染区：props 进 props 出，不直接调用 api。
 */
import { FolderOpen } from "lucide-react";
import { isTauri } from "../../../lib/api";
import { Button, Card } from "../../../components/ui";
import { cn } from "../../../lib/utils";
import { dirOf, fileNameOf } from "../shared";

export interface ComposeHistoryProps {
  composeState: "fresh" | "stale" | "unknown";
  composeText: string;
  composeDetail: string;
  /** episode 上的上次成片字段；没成片过就是 null */
  lastCompose: {
    path: string;
    at: string;
    durationSec: number;
    voiceShots: number;
    subtitle: boolean;
  } | null;
  /** 本次刚跑出成片（结果卡已展示，这里标注「非本次」避免误读） */
  hasResult: boolean;
  onOpenDirectory: (dir: string) => void;
}

export function ComposeHistory({
  composeState,
  composeText,
  composeDetail,
  lastCompose,
  hasResult,
  onOpenDirectory,
}: ComposeHistoryProps) {
  return (
    <>
      {/* T4-1 轻量一行提示：成片链路三跳是否还跟当前素材一致 */}
      <div
        className={cn(
          "flex items-center gap-1.5 text-micro",
          composeState === "stale" ? "text-amber-400" : "text-ink-500",
        )}
        title={composeDetail}
      >
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            composeState === "fresh" ? "bg-emerald-400" : composeState === "stale" ? "bg-amber-400" : "bg-ink-500",
          )}
        />
        {composeText}
      </div>

      {/* 上次成片：来自 episode 的 compose_* 字段，重开应用照样能看到上一次产出 */}
      {lastCompose ? (
        <Card className="p-3">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-micro font-medium text-ink-300">上次成片{hasResult ? "（非本次）" : ""}</span>
            <span className="text-micro text-ink-500">{lastCompose.at}</span>
          </div>
          {/* 不再显示磁盘绝对路径（PRD：严禁暴露本地 debug 目录），只给成片文件名与时长信息 */}
          <p className="text-micro leading-4 text-ink-200">{fileNameOf(lastCompose.path)}</p>
          <p className="mt-1 text-micro text-ink-500">
            {lastCompose.durationSec.toFixed(1)}s · 配音 {lastCompose.voiceShots} 段 ·{" "}
            {lastCompose.subtitle ? "含字幕" : "无字幕"}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            disabled={!isTauri() || !dirOf(lastCompose.path)}
            title={isTauri() ? "在资源管理器里打开成片所在目录" : "浏览器预览模式无法打开本地目录，请在桌面版使用"}
            onClick={() => onOpenDirectory(dirOf(lastCompose.path))}
          >
            <FolderOpen size={12} /> 打开所在文件夹
          </Button>
        </Card>
      ) : null}
    </>
  );
}