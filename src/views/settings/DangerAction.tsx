/**
 * 危险操作内联二次确认（设置页 §6「危险操作没保护」）：
 * 第一次点只展开确认条（写明影响面），再点「确认执行」才真的动手；
 * 3 秒内没确认就自动收起，避免误触后一直挂在那儿。
 */
import { useEffect, useState } from "react";
import { Button } from "../../components/ui";

export function DangerAction({
  label,
  impact,
  onConfirm,
  disabled,
  busy,
  confirmWord = "确认执行",
}: {
  label: string;
  /** 影响面：写清会动到什么、能不能退，禁止空话 */
  impact: string;
  onConfirm: () => void;
  disabled?: boolean;
  busy?: boolean;
  confirmWord?: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => setOpen(false), 3000);
    return () => window.clearTimeout(t);
  }, [open]);

  if (!open) {
    return (
      <Button
        size="sm"
        variant="ghost"
        disabled={disabled || busy}
        className="text-red-400/80 hover:text-red-300"
        onClick={() => setOpen(true)}
        title={`${label}：需要二次确认`}
      >
        {busy ? "处理中…" : label}
      </Button>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-ctl border border-red-500/30 bg-red-950/20 px-2 py-1">
      <span className="min-w-0 flex-1 text-micro leading-4 text-red-300">{impact}</span>
      <Button
        size="sm"
        variant="ghost"
        className="text-red-300"
        onClick={() => {
          setOpen(false);
          onConfirm();
        }}
      >
        {confirmWord}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        取消
      </Button>
    </div>
  );
}
