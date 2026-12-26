/**
 * 表单勾选控件：Checkbox / Radio（带第二行灰字说明）。
 * 从 src/components/ui.tsx 拆出（2026-12-22 P3 巨文件拆分），逻辑未改动。
 */
import React from "react";
import { cn } from "../../lib/utils";

/* --------------------------------------------------------- 表单控件 */

type CheckboxProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & {
  label?: React.ReactNode;
  /** 第二行灰字说明：只在「勾了会改变行为」且需要解释代价时用 */
  desc?: React.ReactNode;
};

export function Checkbox({ label, desc, className, ...props }: CheckboxProps) {
  return (
    <label
      className={cn(
        "flex items-start gap-2",
        props.disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer",
        className,
      )}
    >
      <input
        {...props}
        type="checkbox"
        className="f2-focus mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-ember-500 disabled:cursor-not-allowed"
      />
      {label || desc ? (
        <span className="min-w-0 space-y-0.5">
          {label ? <span className="block text-body leading-5 text-ink-200">{label}</span> : null}
          {desc ? <span className="block text-micro leading-4 text-ink-500">{desc}</span> : null}
        </span>
      ) : null}
    </label>
  );
}

type RadioProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & {
  label?: React.ReactNode;
  desc?: React.ReactNode;
};

export function Radio({ label, desc, className, ...props }: RadioProps) {
  return (
    <label
      className={cn(
        "flex items-start gap-2",
        props.disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer",
        className,
      )}
    >
      <input
        {...props}
        type="radio"
        className="f2-focus mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-ember-500 disabled:cursor-not-allowed"
      />
      {label || desc ? (
        <span className="min-w-0 space-y-0.5">
          {label ? <span className="block text-body leading-5 text-ink-200">{label}</span> : null}
          {desc ? <span className="block text-micro leading-4 text-ink-500">{desc}</span> : null}
        </span>
      ) : null}
    </label>
  );
}
