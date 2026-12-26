/**
 * 「不可用原因」唯一解释面板（G-14）。
 *
 * 挂在 App 根部：任何位置（镜头卡徽章 / 体检条 / 门禁 / 合成缺口 / 合成页草案标记）
 * 点状态词都派发 f2-reason，这里展开同一张面板——同一个词、同一句解释、同一句修复动作。
 * 面板走 Modal（data-f2-overlay），打开时其他快捷键自动让位；Esc 可关。
 */
import { useEffect, useState } from "react";
import { Button } from "../ui";
import { Modal } from "../ui/Modal";
import { buildReasonPanel, reasonPanelTitle, type ReasonRequest } from "../../lib/health/reason";
import { onReason } from "../../lib/health/reasonBus";
import { healthItemText } from "../../lib/health/report";

export function ReasonLayer() {
  const [req, setReq] = useState<ReasonRequest | null>(null);

  useEffect(() => onReason((next) => setReq(next)), []);

  if (!req) return null;
  const panel = buildReasonPanel(req);
  const close = () => setReq(null);
  const fix = () => {
    const run = req.fix;
    setReq(null);
    if (run) run();
    else window.dispatchEvent(new CustomEvent("f2-goto", { detail: panel.goto }));
  };

  return (
    <Modal
      open
      size="md"
      title={reasonPanelTitle(panel.word)}
      onClose={close}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={close}>
            关闭
          </Button>
          <Button size="sm" variant="primary" data-reason-fix={panel.code} onClick={fix}>
            {panel.fix}
          </Button>
        </>
      }
    >
      <div data-reason-panel={panel.code} className="space-y-2">
        <div className="flex items-center gap-2">
          <span
            data-health-word={panel.word}
            className="rounded border border-amber-900/70 bg-amber-950/25 px-1.5 py-0.5 text-micro font-medium text-amber-300"
          >
            {panel.word}
          </span>
          {panel.total > 0 ? <span className="text-micro text-ink-500">涉及 {panel.total} 项</span> : null}
        </div>
        <p className="break-words text-note leading-5 text-ink-200">{panel.explain}</p>
        {panel.items.length > 0 ? (
          <ul className="space-y-0.5 rounded border border-ink-800 bg-ink-950/40 px-2 py-1.5">
            {panel.items.map((it, i) => (
              <li key={`${it.code}-${it.object}-${i}`} className="break-words text-micro leading-5 text-ink-400">
                {healthItemText(it)}
              </li>
            ))}
            {panel.more > 0 ? (
              <li className="text-micro text-ink-600">另有 {panel.more} 项同类问题（同上口径）</li>
            ) : null}
          </ul>
        ) : null}
      </div>
    </Modal>
  );
}
