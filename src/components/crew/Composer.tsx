/**
 * 输入区：Enter 发送 / Shift+Enter 换行；@岗位 只塞前缀，不发无用消息。
 * 高度给三行就够，别把消息区挤没了。
 */
import React, { useState } from "react";
import { ACTIONS } from "../../lib/crew/actions";
import { isAborted } from "../../lib/crew/runner";

const POSTS: { key: string; label: string }[] = [
  { key: "writer", label: "编剧" },
  { key: "art", label: "美术" },
  { key: "storyboard", label: "分镜" },
  { key: "av", label: "视听" },
  { key: "editor", label: "剪辑" },
];

export function Composer({
  onSend,
  disabled,
  chips = [],
  onPick,
}: {
  onSend: (text: string) => void;
  disabled?: boolean;
  /** 常驻可点动作（只允许 ACTIONS 内的 id，断言在 runner.CHIPS 里） */
  chips?: string[];
  onPick: (actionId: string) => void;
}) {
  const [text, setText] = useState("");

  const send = () => {
    const t = text.trim();
    if (!t || disabled) return;
    onSend(t);
    setText("");
  };

  return (
    <div className="border-t border-[var(--f2-glass-line)] px-3 py-2">
      <div className="mb-1 flex flex-wrap gap-1">
        {POSTS.map((p) => (
          <button
            key={p.key}
            onClick={() => setText((v) => `${v}${v && !v.endsWith(" ") ? " " : ""}@${p.label} `)}
            className="rounded-tag px-1 py-1 text-micro text-[var(--f2-t3)] hover:text-[var(--f2-t1)] hover:bg-[var(--f2-s3)]"
            title={`@${p.label}`}
          >
            @{p.label}
          </button>
        ))}
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        rows={2}
        placeholder={
          isAborted()
            ? "已停止：说「继续」我就接着干"
            : "跟剧组说一句：重出这镜 / 全部重试 / 第 3 集 / 暂停"
        }
        className="w-full resize-none rounded-tag border border-[var(--f2-glass-line)] bg-[var(--f2-s0)] px-2 py-1 min-h-[72px] text-body leading-5 text-[var(--f2-t1)] outline-none focus:border-[var(--f2-t3)]"
      />
      <div className="mt-1 flex items-center justify-between">
        <span className="text-micro text-[var(--f2-t3)]">Enter 发送 · Shift+Enter 换行</span>
        <button
          onClick={send}
          disabled={disabled || !text.trim()}
          className="rounded-tag bg-[var(--f2-s4)] px-2 py-1 text-micro text-[var(--f2-t1)] hover:bg-[var(--f2-s5)] disabled:opacity-40"
        >
          发送
        </button>
      </div>
      {/* 常驻 chips：消息再多也在，点了就直接执行（花钱的照样先出确认卡） */}
      {chips.length ? (
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {chips.map((id) => (
            <button
              key={id}
              onClick={() => onPick(id)}
              disabled={disabled}
              title={id}
              className="rounded-tag border border-[var(--f2-glass-line)] px-2 py-1 text-micro text-[var(--f2-t2)] hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)] disabled:opacity-40"
            >
              {ACTIONS[id]?.label ?? id}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}