/**
 * 全自动开关：默认 off。
 * 打开后派单会一路跑到下一个确认点；花大钱的步骤照样弹卡，不因为"全自动"就跳过。
 */
import React, { useEffect, useState } from "react";

const KEY = "f2studio.crew.auto";

export function useAutoRun() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      setOn(localStorage.getItem(KEY) === "1");
    } catch {
      /* localStorage 不可用时保持默认 off */
    }
  }, []);
  const toggle = () => {
    setOn((v) => {
      try {
        localStorage.setItem(KEY, v ? "0" : "1");
      } catch {
        /* 同上 */
      }
      return !v;
    });
  };
  return { auto: on, toggle };
}

export function AutoSwitch({ auto, onToggle }: { auto: boolean; onToggle: () => void }) {
  return (
    <button
      onClick={onToggle}
      className="flex items-center gap-1 rounded-tag px-1 py-1 text-micro text-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
      title={auto ? "全自动：跑到下一个确认点才停" : "手动：每步都要你说一句"}
    >
      <span
        className={`relative inline-block h-3 w-6 rounded-full transition-colors ${
          auto ? "bg-[var(--color-emerald-500)]" : "bg-[var(--f2-s4)]"
        }`}
      >
        <span
          className={`absolute left-0.5 top-0.5 h-2 w-2 rounded-full bg-[var(--f2-s0)] transition-[transform,opacity] ${
            auto ? "translate-x-3" : "translate-x-0"
          }`}
        />
      </span>
      全自动
    </button>
  );
}