/**
 * 首页输入条 · 高级选项弹窗：只保留真实落库的「项目名称」。
 */
import { Modal } from "../../../../components/ui";

export function ComposerAdvModal({
  open,
  busy,
  advName,
  onClose,
  onName,
  onCreate,
}: {
  open: boolean;
  busy: boolean;
  advName: string;
  onClose: () => void;
  onName: (v: string) => void;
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
      <label className="block space-y-1.5">
        <span className="block text-note font-medium text-ink-300">项目名称</span>
        <input
          value={advName}
          onChange={(e) => onName(e.target.value)}
          placeholder="留空则自动取名"
          className="f2-focus h-9 w-full rounded-md bg-white/5 px-2.5 text-ink-100 outline-none placeholder:text-ink-500"
        />
      </label>
    </Modal>
  );
}
