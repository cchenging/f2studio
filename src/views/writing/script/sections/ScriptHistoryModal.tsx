/**
 * 剧本正文页 · 历史版本抽屉：手动保存 / 定稿 / AI 生成各留一条，可回退到任一保存点
 * （恢复前自动备份当前正文），也可把当前内容存为一个新版本。
 * 纯渲染：props 进、事件出，无 api 调用。
 */
import { Loader2, Save } from "lucide-react";
import { useState } from "react";
import type { ScriptVersion } from "../../../../lib/api";
import { VERSION_SOURCE_LABEL, fmtVersionTime } from "../../../../lib/writing/shared";
import { Badge, Button, EmptyState, Modal } from "../../../../components/ui";
import { VersionDiffModal } from "./VersionDiffModal";

export function ScriptHistoryModal({
  open,
  onClose,
  epText,
  episodeId,
  script,
  outline,
  locked,
  histItems,
  histTotal,
  histLoading,
  histBusyId,
  histCreating,
  onCreateSnapshot,
  onRestore,
  onDelete,
  onLoadMore,
}: {
  open: boolean;
  onClose: () => void;
  epText: string;
  episodeId: string;
  script: string;
  outline: string;
  locked: boolean;
  histItems: ScriptVersion[];
  histTotal: number;
  histLoading: boolean;
  histBusyId: string;
  histCreating: boolean;
  onCreateSnapshot: () => void;
  onRestore: (v: ScriptVersion) => void;
  onDelete: (v: ScriptVersion) => void;
  onLoadMore: () => void;
}) {
  const [diffOpen, setDiffOpen] = useState(false);
  return (
    <>
    <Modal
      open={open}
      size="lg"
      title={`历史版本 · ${epText}`}
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto text-micro text-ink-500">
            共 {histTotal} 条
            {histItems.length < histTotal ? `（已加载 ${histItems.length} 条）` : ""}
          </span>
          <Button variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={histCreating}
          title="把当前大纲与正文立刻存成一个可回退的版本（不改剧集内容）"
          onClick={onCreateSnapshot}
        >
          {histCreating ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
          把当前内容存为版本
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={histItems.length < 2 && !episodeId}
          title="任选两个版本并排 diff（剧本行级 / 分镜镜头级高亮）"
          onClick={() => setDiffOpen(true)}
        >
          版本对比
        </Button>
        {locked ? <span className="text-micro text-ink-500">本集已定稿：恢复前需先在下方解锁</span> : null}
      </div>
      {histLoading && histItems.length === 0 ? (
        <div className="flex items-center gap-2 px-1 py-6 text-body text-ink-400">
          <Loader2 size={14} className="animate-spin" /> 正在读取版本…
        </div>
      ) : histItems.length === 0 ? (
        <EmptyState title="暂无历史记录" desc="保存一次、定稿一次，或让 AI 生成一次正文，这里就会留下可回退的版本。" />
      ) : (
        <div className="space-y-2">
          {histItems.map((v) => {
            const busyRow = histBusyId === String(v.id);
            const sameAsNow = String(v.script ?? "") === script && String(v.outline ?? "") === outline;
            const preview = String(v.script ?? "").trim().replace(/\s+/g, " ").slice(0, 90);
            return (
              <div key={String(v.id)} className="rounded-md bg-ink-850 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-micro text-ink-200">{fmtVersionTime(String(v.created_at))}</span>
                  <Badge tone={v.kind === "working" ? "accent" : "neutral"}>
                    {VERSION_SOURCE_LABEL[String(v.source ?? "")] ?? String(v.source ?? "版本")}
                  </Badge>
                  <span className="text-micro text-ink-500">{Number(v.char_count ?? 0)} 字</span>
                  {sameAsNow ? <Badge tone="ok">与当前一致</Badge> : null}
                  <span className="ml-auto flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busyRow || locked || sameAsNow}
                      title={
                        locked
                          ? "剧本已定稿：请先解锁再恢复"
                          : sameAsNow
                            ? "内容与当前一致，无需恢复"
                            : "先备份当前正文，再把这一版写回剧集"
                      }
                      onClick={() => onRestore(v)}
                    >
                      {busyRow ? <Loader2 size={12} className="animate-spin" /> : null}
                      恢复此版本
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-ember-300 hover:text-ember-200"
                      disabled={busyRow}
                      title="删除这条版本记录（剧集正文不受影响）"
                      onClick={() => onDelete(v)}
                    >
                      删除
                    </Button>
                  </span>
                </div>
                {String(v.note ?? "").trim() ? <div className="mt-1 text-micro text-ink-400">{String(v.note)}</div> : null}
                <div className="mt-1 truncate text-micro text-ink-500">{preview || "（空正文）"}</div>
              </div>
            );
          })}
          {histItems.length < histTotal ? (
            <div className="pt-1 text-center">
              <Button size="sm" variant="ghost" disabled={histLoading} onClick={onLoadMore}>
                {histLoading ? <Loader2 size={12} className="animate-spin" /> : null}
                加载更多（还有 {histTotal - histItems.length} 条）
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
    <VersionDiffModal
      open={diffOpen}
      onClose={() => setDiffOpen(false)}
      episodeId={episodeId}
      versions={histItems}
    />
    </>
  );
}