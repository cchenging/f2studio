/**
 * 首页输入条 · 点菜器（PRD 页面 1）：选题材 / 人设 / 爽点 → 拼 3 个开场骨架 → 点一张直接回填开机框。
 */
import { Modal } from "../../../../components/ui";
import { cn } from "../../../../lib/utils";
import { PICK_HEROES, PICK_HOOKS } from "../shared";

export function ComposerPickModal({
  open,
  pickHero,
  pickHook,
  pickIdeas,
  onClose,
  onHero,
  onHook,
  onPick,
}: {
  open: boolean;
  pickHero: string;
  pickHook: string;
  pickIdeas: { name: string; text: string }[];
  onClose: () => void;
  onHero: (h: string) => void;
  onHook: (h: string) => void;
  onPick: (text: string) => void;
}) {
  return (
    <Modal
      open={open}
      title="点菜生成故事"
      onClose={onClose}
      footer={
        <button
          type="button"
          onClick={onClose}
          className="f2-focus inline-flex h-9 items-center rounded-md px-3 text-ink-300 hover:bg-white/8 hover:text-ink-100"
        >
          关闭
        </button>
      }
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <span className="block text-note font-medium text-ink-300">主角是谁</span>
          <div className="flex flex-wrap gap-1.5">
            {PICK_HEROES.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => onHero(h)}
                className={cn(
                  "f2-focus rounded-md px-2 py-1 text-note transition-colors",
                  pickHero === h ? "bg-white/10 text-ink-100" : "text-ink-400 hover:bg-white/5 hover:text-ink-200",
                )}
              >
                {h}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="block text-note font-medium text-ink-300">核心爽点</span>
          <div className="flex flex-wrap gap-1.5">
            {PICK_HOOKS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => onHook(h)}
                className={cn(
                  "f2-focus rounded-md px-2 py-1 text-note transition-colors",
                  pickHook === h ? "bg-white/10 text-ink-100" : "text-ink-400 hover:bg-white/5 hover:text-ink-200",
                )}
              >
                {h}
              </button>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <span className="block text-note font-medium text-ink-300">
            三个开场骨架（点一张填进开机框，进去再改都行）
          </span>
          {pickIdeas.map((it) => (
            <button
              key={it.name}
              type="button"
              onClick={() => onPick(it.text)}
              className="f2-focus block w-full rounded-md bg-white/[0.03] px-3 py-2 text-left transition-colors hover:bg-white/[0.07]"
            >
              <div className="text-note font-medium text-ink-100">{it.name}</div>
              <p className="mt-0.5 text-note leading-relaxed text-ink-400">{it.text}</p>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}