/**
 * 语义化确认 / 告知：confirmAction / notify + ConfirmHost 宿主。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { canConfirm, initialChecked, needsCheck } from "../../lib/confirmGuard";
import { cn } from "../../lib/utils";

/* --------------------------------------------------------- 确认对话框 */

export interface ConfirmOptions {
  /** 标题：一句话说清「要做什么」，带宾语，不要只写「确认」 */
  title: string;
  /** 补充说明：后果、范围、是否可恢复；换行用 \n */
  desc?: string;
  /** 主按钮文案，默认「确定」；破坏性操作建议写清动作，如「删除项目」 */
  confirmText?: string;
  /** 次按钮文案，默认「取消」 */
  cancelText?: string;
  /** 破坏性操作：主按钮走警示红、且不响应 Enter（防连按误确认） */
  danger?: boolean;
  /** 「先勾选再确认」：非空时显示勾选框，未勾选前主按钮禁用 */
  requireCheck?: string;
}

type ConfirmRequest = ConfirmOptions & {
  /** confirm = 两个按钮；notify = 只有「知道了」 */
  kind: "confirm" | "notify";
  resolve: (ok: boolean) => void;
};

let confirmEmit: ((r: ConfirmRequest) => void) | null = null;

/** 语义化确认：替代 window.confirm，返回 true=确认，false=取消/关闭。 */
export function confirmAction(opts: ConfirmOptions | string): Promise<boolean> {
  const o: ConfirmOptions = typeof opts === "string" ? { title: opts } : opts;
  if (!confirmEmit) {
    // 宿主未挂载（理论上不该发生）时退回原生，保证不吞掉用户确认
    return Promise.resolve(window.confirm(o.desc ? `${o.title}\n\n${o.desc}` : o.title));
  }
  return new Promise<boolean>((resolve) => confirmEmit?.({ ...o, kind: "confirm", resolve }));
}

/** 语义化告知：替代 window.alert，只有一个「知道了」按钮。 */
export function notify(opts: ConfirmOptions | string): Promise<void> {
  const o: ConfirmOptions = typeof opts === "string" ? { title: opts } : opts;
  if (!confirmEmit) {
    window.alert(o.desc ? `${o.title}\n\n${o.desc}` : o.title);
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    confirmEmit?.({ ...o, kind: "notify", resolve: () => resolve() });
  });
}

/** 挂在 App 根上的宿主（与 ToastHost 同级）：全局单例，同时只存在一个对话框。 */
export function ConfirmHost() {
  const [req, setReq] = React.useState<ConfirmRequest | null>(null);
  const [checked, setChecked] = React.useState(initialChecked);
  const reqRef = React.useRef<ConfirmRequest | null>(null);
  const checkedRef = React.useRef(checked);
  const cancelRef = React.useRef<HTMLButtonElement | null>(null);
  const overlayDownRef = React.useRef(false);

  const setCheckedSafe = React.useCallback((v: boolean) => {
    checkedRef.current = v;
    setChecked(v);
  }, []);

  React.useEffect(() => {
    confirmEmit = (r) => {
      // 后到的请求直接覆盖前一个（前一个按取消结算，避免 Promise 永远悬着）
      reqRef.current?.resolve(false);
      reqRef.current = r;
      setCheckedSafe(initialChecked());
      setReq(r);
    };
    return () => {
      confirmEmit = null;
    };
  }, [setCheckedSafe]);

  const settle = React.useCallback((ok: boolean) => {
    const r = reqRef.current;
    reqRef.current = null;
    setCheckedSafe(initialChecked());
    setReq(null);
    r?.resolve(ok);
  }, [setCheckedSafe]);

  // 焦点默认落「取消」：误按一次回车不会执行破坏性动作
  React.useEffect(() => {
    if (req) cancelRef.current?.focus();
  }, [req]);

  React.useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        settle(false);
        return;
      }
      if (e.key !== "Enter" || req.danger || !canConfirm(req, checkedRef.current)) return;
      const t = e.target as HTMLElement | null;
      // 多行文本 / 输入框里回车归控件自己用
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT")) return;
      e.preventDefault();
      settle(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [req, settle]);

  if (!req) return null;
  const isNotify = req.kind === "notify";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-6"
      role="dialog"
      aria-modal="true"
      aria-label={req.title}
      onMouseDown={(e) => {
        overlayDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const fromOverlay = overlayDownRef.current;
        overlayDownRef.current = false;
        if (fromOverlay && e.target === e.currentTarget) settle(false);
      }}
    >
      <div
        className="w-full max-w-[420px] overflow-hidden rounded-card bg-ink-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-2 px-4 py-4">
          <h3 className="text-body font-semibold text-ink-100">{req.title}</h3>
          {req.desc ? (
            <p className="whitespace-pre-line text-note leading-5 text-ink-300">{req.desc}</p>
          ) : null}
          {needsCheck(req) ? (
            <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-ctl bg-ink-850 px-3 py-2 text-note leading-5 text-ink-200">
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => setCheckedSafe(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--signal-err-deep,#e05252)]"
              />
              <span>{req.requireCheck}</span>
            </label>
          ) : null}
        </div>
        <div className="flex justify-end gap-2 bg-ink-850 px-4 py-3">
          {isNotify ? null : (
            <button
              ref={cancelRef}
              className="f2-focus inline-flex h-9 items-center justify-center rounded-ctl bg-ink-800 px-3 text-body font-medium text-ink-200 transition-colors hover:bg-ink-700"
              onClick={() => settle(false)}
            >
              {req.cancelText ?? "取消"}
            </button>
          )}
          <button
            ref={isNotify ? cancelRef : undefined}
            className={cn(
              "f2-focus inline-flex h-9 items-center justify-center rounded-ctl px-3 text-body font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              req.danger
                ? "bg-signal-err-deep text-white hover:brightness-110"
                : "bg-ember-500 text-ink-950 hover:bg-ember-400",
            )}
            disabled={!canConfirm(req, checked)}
            onClick={() => settle(true)}
          >
            {isNotify ? req.confirmText ?? "知道了" : req.confirmText ?? "确定"}
          </button>
        </div>
      </div>
    </div>
  );
}
