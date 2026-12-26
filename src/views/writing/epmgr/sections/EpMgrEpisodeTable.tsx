/**
 * 剧集管理抽屉 · 剧集表：集数 / 标题 / 正文字数 / 状态 / 操作。
 */
import type { Episode } from "../../../../lib/api";
import { isLocked } from "../../../../lib/episodeLock";
import { cn } from "../../../../lib/utils";
import { Badge, Button, EmptyState } from "../../../../components/ui";

export function EpMgrEpisodeTable({
  projectId,
  rows,
  episodeId,
  busy,
  onOpen,
  onRemove,
}: {
  projectId: string;
  rows: Episode[];
  episodeId: string;
  busy: string;
  onOpen: (ep: Episode) => void;
  onRemove: (ep: Episode) => void;
}) {
  if (!projectId) {
    return (
      <div className="rounded-card bg-ink-850 px-3 py-6 text-center text-micro text-ink-400">
        缺少项目信息，请从作品列表重新进入。
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <EmptyState title="还没有剧集" desc="点右上「新增一集」手工建集，或回「项目配置」用整季规划一次建出全季。" />
    );
  }

  return (
    <div className="max-h-[60vh] overflow-auto rounded-md bg-ink-850" role="table" aria-label="剧集列表">
      <table className="w-full text-micro">
        <thead className="sticky top-0 bg-ink-850/95 text-micro text-ink-500">
          <tr>
            <th className="w-[64px] px-3 py-2 text-left font-medium">集数</th>
            <th className="px-3 py-2 text-left font-medium">标题</th>
            <th className="w-[92px] px-3 py-2 text-right font-medium">正文字数</th>
            <th className="w-[92px] px-3 py-2 text-left font-medium">状态</th>
            <th className="w-[168px] px-3 py-2 text-right font-medium">操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((ep) => {
            const no = Number(ep.index_no);
            const current = String(ep.id) === episodeId;
            const len = String(ep.script ?? "").replace(/\s/g, "").length;
            const status = String(ep.status ?? "").trim() || "draft";
            return (
              <tr
                key={String(ep.id)}
                className={cn("cursor-pointer align-top hover:bg-ink-850/40", current && "bg-ink-850/60")}
                onClick={() => onOpen(ep)}
                title={`打开第${no}集 · ${String(ep.title ?? "")}`}
              >
                <td className="px-3 py-2 font-mono text-ink-400">
                  {Number.isFinite(no) ? String(no).padStart(2, "0") : "—"}
                </td>
                <td className="px-3 py-2">
                  <span className={cn("text-ink-200", current && "font-medium text-ink-100")}>
                    {String(ep.title ?? "").trim() || "未命名"}
                  </span>
                  {current ? (
                    <Badge tone="accent" className="ml-1.5">
                      当前
                    </Badge>
                  ) : null}
                </td>
                <td className={cn("px-3 py-2 text-right font-mono", len > 0 ? "text-ink-200" : "text-ink-600")}>{len}</td>
                <td className="px-3 py-2">
                  <Badge tone={isLocked(ep) ? "ok" : status === "scripted" ? "accent" : "neutral"}>
                    {isLocked(ep)
                      ? "已定稿"
                      : status === "scripted"
                        ? "已正文"
                        : status === "outlined"
                          ? "已大纲"
                          : "草稿"}
                  </Badge>
                </td>
                <td className="px-3 py-2 text-right">
                  <div className="inline-flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(ep);
                      }}
                    >
                      打开本集
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === `del:${ep.id}`}
                      title="删除这一集及其正文（不可恢复）"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemove(ep);
                      }}
                    >
                      {busy === `del:${ep.id}` ? "删除中…" : "删除剧集"}
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}