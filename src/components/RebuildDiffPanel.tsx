/**
 * 分镜重建的「差异确认」面板（T0-3）。
 *
 * 只做展示：数据全部来自纯函数 `diffShotRebuild`（不写库）。
 * 分镜页的「拆镜预览」与剧本页的「批量流水线」共用这一个面板，
 * 保证两处的差异口径、文案、风险提示完全一致。
 */
import { AlertTriangle } from "lucide-react";
import type { RebuildDiff } from "../lib/shotRebuild";
import { Badge } from "./ui";

export function RebuildDiffPanel({
  diff,
  discard,
  withAssets,
  compact,
}: {
  diff: RebuildDiff;
  /** 是否走了「丢弃产物后重建」 */
  discard?: boolean;
  /** 有产物的旧镜数 */
  withAssets?: number;
  /** 紧凑模式：批量流水线里用，限高更小 */
  compact?: boolean;
}) {
  const assets = withAssets ?? 0;
  return (
    <div className="rounded-md bg-amber-950/20 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-body font-medium text-amber-300">
          <AlertTriangle size={14} />
          写入前请确认以下差异（共 {diff.total} 处）
        </div>
        {discard && assets > 0 ? <Badge tone="err">将丢弃 {assets} 个产物挂载</Badge> : null}
      </div>
      {diff.identical ? (
        <p className="text-micro text-ink-400">新方案与现有镜头逐字段一致，无变更；写入仅刷新正文指纹。</p>
      ) : (
        <div className={`${compact ? "max-h-[180px]" : "max-h-[240px]"} space-y-2 overflow-auto text-micro`}>
          {diff.added.length > 0 ? (
            <div>
              <Badge tone="ok">新增 {diff.added.length} 镜</Badge>
              <span className="ml-2 font-mono text-ink-400">
                {diff.added.map((n) => String(n).padStart(2, "0")).join(" ")}
              </span>
            </div>
          ) : null}
          {diff.removed.length > 0 ? (
            <div>
              <Badge tone="err">删除 {diff.removed.length} 镜</Badge>
              <span className="ml-2 font-mono text-ink-400">
                {diff.removed.map((n) => String(n).padStart(2, "0")).join(" ")}
              </span>
            </div>
          ) : null}
          {diff.changed.map((sd) => (
            <div key={sd.index_no} className="rounded bg-ink-900/60 p-2">
              <div className="mb-1 flex items-center gap-2">
                <span className="font-mono text-ink-300">#{String(sd.index_no).padStart(2, "0")}</span>
                <Badge tone="warn">变更 {sd.changes.length} 字段</Badge>
                {sd.hasAssets ? <Badge tone="accent">含产物</Badge> : null}
              </div>
              <div className="space-y-1">
                {sd.changes.map((c) => (
                  <div key={c.field} className="grid grid-cols-[72px_1fr_1fr] gap-2 leading-5">
                    <span className="text-ink-500">{c.label}</span>
                    <span className="truncate text-red-300/80" title={c.oldValue}>
                      {c.oldValue || "（空）"}
                    </span>
                    <span className="truncate text-emerald-300" title={c.newValue}>
                      {c.newValue || "（空）"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
          {diff.keptAssets.length > 0 ? (
            <p className="text-ink-400">
              将保留 {diff.keptAssets.length} 个已有产物（按镜号迁移到新镜头，文件不覆盖）。
            </p>
          ) : null}
          {diff.unmountedAssets.length > 0 ? (
            <p className="text-amber-400/80">
              有 {diff.unmountedAssets.length} 个旧产物无法按镜号对齐，将列入「未挂载产物」（文件不删）。
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
