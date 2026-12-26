/**
 * 回收站（G-04 / C-10）
 *
 * 口径：删项目 = 挪进回收站，不是真删。
 *   - 项目行还在，集 / 镜头 / 资产一个都没删，所以「恢复」几乎是瞬时的；
 *   - 永久删除只在这里开放，删前必须二次确认（危险色、主按钮不响应回车）；
 *   - 永久删除会把连带清掉的表与行数报给用户，不拿一句「已删除」糊过去。
 */
import { useCallback, useEffect, useState } from "react";
import { api, type Project } from "../../lib/api";
import { cn } from "../../lib/utils";
import { useApp } from "../../store";
import { confirmAction, Modal, notify, toast } from "../../components/ui";

/** 回收站里一行：标题 + 删除时间 + 两个动作 */
function TrashRow({
  p,
  busy,
  onRestore,
  onPurge,
}: {
  p: Project;
  busy: boolean;
  onRestore: (p: Project) => void;
  onPurge: (p: Project) => void;
}) {
  const at = String(p.deleted_at ?? "");
  const when = at ? at.replace("T", " ").slice(0, 16) : "——";
  return (
    <li className="flex items-center gap-3 rounded-card bg-ink-850 px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body text-ink-100">{String(p.title ?? p.id)}</span>
        <span className="f2-mono block text-note text-ink-500">删除于 {when}</span>
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={() => onRestore(p)}
        className="f2-focus inline-flex h-8 items-center rounded-ctl bg-ink-800 px-3 text-note font-medium text-ink-200 transition-colors hover:bg-ink-700 disabled:opacity-40"
      >
        恢复
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => onPurge(p)}
        className="f2-focus inline-flex h-8 items-center rounded-ctl px-3 text-note font-medium text-signal-err-deep transition-colors hover:bg-signal-err-deep/15 disabled:opacity-40"
      >
        永久删除
      </button>
    </li>
  );
}

export function ProjectTrash({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { reloadProjects } = useApp();
  const [rows, setRows] = useState<Project[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      setRows(await api.projectTrashList());
      setErr("");
    } catch (e) {
      setErr(String(e));
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const restore = async (p: Project) => {
    const name = String(p.title ?? p.id);
    setBusy(true);
    try {
      const ok = await api.projectRestore(String(p.id));
      if (!ok) throw new Error("恢复失败：这个项目可能已被永久删除");
      toast({ tone: "ok", text: `「${name}」已恢复到项目列表` });
      await load();
      await reloadProjects();
    } catch (e) {
      toast({ tone: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  const purge = async (p: Project) => {
    const name = String(p.title ?? p.id);
    const ok = await confirmAction({
      title: `永久删除「${name}」？`,
      desc:
        "这一步不可恢复：项目的剧集、分镜、角色与资产记录会一并清掉。\n" +
        "如果只是想让项目从列表里消失，用「移入回收站」就够了，回收站不影响别的东西。",
      confirmText: "永久删除",
      danger: true,
      requireCheck: "我已确认：永久删除不可恢复，将连带清掉该项目的剧集、镜头与资产记录",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const out = await api.projectPurge(String(p.id));
      const parts = (out.deleted ?? []).map(([t, n]) => `${t} ${n} 行`).join("、");
      await notify({
        title: `「${name}」已永久删除`,
        desc: parts ? `连带清掉：${parts}` : "只删掉了项目本身，没有连带数据。",
      });
      await load();
      await reloadProjects();
    } catch (e) {
      toast({ tone: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`回收站${rows.length > 0 ? `（${rows.length}）` : ""}`}
      size="md"
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="text-note text-ink-500">回收站里的项目不占项目列表位置，可随时恢复</span>
          <button
            type="button"
            onClick={onClose}
            className="f2-focus inline-flex h-9 items-center rounded-ctl bg-ink-800 px-3 text-body font-medium text-ink-200 transition-colors hover:bg-ink-700"
          >
            关闭
          </button>
        </div>
      }
    >
      {err ? <p className="mb-3 text-note text-signal-err-deep">{err}</p> : null}
      {rows.length === 0 ? (
        <p className={cn("py-10 text-center text-body text-ink-500")}>回收站是空的</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((p) => (
            <TrashRow key={p.id} p={p} busy={busy} onRestore={restore} onPurge={purge} />
          ))}
        </ul>
      )}
    </Modal>
  );
}