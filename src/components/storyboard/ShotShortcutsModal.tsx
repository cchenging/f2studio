/**
 * 分镜页快捷键帮助（G-13）：`?` 或工具栏「快捷键」按钮打开。
 *
 * 内容来自 lib/shotKeyboard.ts 的 SHOT_SHORTCUT_ROWS / GLOBAL_SHORTCUT_ROWS，
 * 与 keydown 解析共用同一份键位表，不在别处重复写死。
 */
import { Keyboard } from "lucide-react";
import { Modal } from "../ui";
import { GLOBAL_SHORTCUT_ROWS, SHOT_SHORTCUT_ROWS, type ShortcutHint } from "../../lib/shotKeyboard";

function Row({ row }: { row: ShortcutHint }) {
  return (
    <div className="flex items-start gap-3 rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2">
      <kbd className="mt-0.5 inline-flex min-w-[64px] shrink-0 justify-center rounded bg-ink-850 px-2 py-1 font-mono text-micro text-ink-200">
        {row.keys}
      </kbd>
      <div className="min-w-0">
        <div className="text-note text-ink-100">{row.label}</div>
        {row.hint ? <div className="mt-0.5 text-micro leading-5 text-ink-500">{row.hint}</div> : null}
      </div>
    </div>
  );
}

export function ShotShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title="分镜页快捷键"
      size="md"
      onClose={onClose}
      footer={
        <span className="text-micro text-ink-500">在输入框 / 下拉框里打字时不会触发任何镜头快捷键</span>
      }
    >
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-note text-ink-300">
          <Keyboard size={14} className="text-ink-400" /> 镜头操作（选中一镜后生效）
        </div>
        {SHOT_SHORTCUT_ROWS.map((row) => (
          <Row key={row.keys} row={row} />
        ))}
      </div>
      <div className="space-y-2 pt-2">
        <div className="text-note text-ink-300">全局</div>
        {GLOBAL_SHORTCUT_ROWS.map((row) => (
          <Row key={row.keys} row={row} />
        ))}
      </div>
      <p className="text-micro leading-5 text-ink-500">
        弹窗 / 灯箱 / 命令面板打开时，J、K、1–4、Space、D 都会自动让位给浮层，不会误触底下的镜头。
        当前选中镜的镜号与高亮边框会随 J / K 移动。
      </p>
    </Modal>
  );
}
