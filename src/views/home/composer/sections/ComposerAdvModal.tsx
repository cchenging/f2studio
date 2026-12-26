/**
 * 首页输入条 · 高级选项弹窗：名称 / 画幅（画幅暂无库字段，写进剧本方向备注）。
 */
import { Modal } from "../../../../components/ui";
import { cn } from "../../../../lib/utils";
import { ASPECTS } from "../../mockHome";

export function ComposerAdvModal({
  open,
  busy,
  advName,
  advAspect,
  onClose,
  onName,
  onAspect,
  onCreate,
}: {
  open: boolean;
  busy: boolean;
  advName: string;
  advAspect: string;
  onClose: () => void;
  onName: (v: string) => void;
  onAspect: (v: string) => void;
  onCreate: () => void;
}) {
  return (
    <Modal
      open={open}
      title="高级选项"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="f2-focus inline-flex h-9 items-center rounded-md px-3 text-ink-300 hover:bg-white/8 hover:text-ink-100"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onCreate}
            className="f2-focus inline-flex h-9 items-center rounded-md bg-ember-500 px-3.5 font-medium text-ink-950 hover:bg-ember-400 disabled:opacity-50"
          >
            {busy ? "创建中…" : "创建"}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block space-y-1.5">
          <span className="block text-note font-medium text-ink-300">项目名称</span>
          <input
            value={advName}
            onChange={(e) => onName(e.target.value)}
            placeholder="留空则自动取名"
            className="f2-focus h-9 w-full rounded-md bg-white/5 px-2.5 text-ink-100 outline-none placeholder:text-ink-500"
          />
        </label>
        <div className="space-y-1.5">
          <span className="block text-note font-medium text-ink-300">画幅</span>
          <div className="flex flex-wrap gap-1.5">
            {ASPECTS.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => onAspect(a)}
                className={cn(
                  "f2-focus inline-flex h-7 items-center rounded-md px-2.5 text-note transition-colors",
                  advAspect === a ? "bg-white/12 font-medium text-ink-100" : "bg-white/5 text-ink-300 hover:text-ink-100",
                )}
              >
                {a}
              </button>
            ))}
          </div>
          <p className="text-note text-ink-600">画幅暂无独立库字段，作为备注写进剧本方向。</p>
        </div>
      </div>
    </Modal>
  );
}