/**
 * 确认卡：说清"谁干、干什么、花多少"，右侧一条四档代价刻度。
 * costly / destructive 没点「执行」之前，后端一次都不会被调用。
 */
import React from "react";
import { ACTIONS } from "../../lib/crew/actions";
import type { Msg } from "../../lib/crew/store";

const TIERS = [
  { key: "read", label: "只读" },
  { key: "mutate", label: "改数据" },
  { key: "costly", label: "花钱" },
  { key: "destructive", label: "不可逆" },
];

export function ConfirmCard({ msg, onPick }: { msg: Msg; onPick: (ok: boolean) => void }) {
  const act = msg.action ? ACTIONS[msg.action] : undefined;
  const risk = msg.risk ?? act?.risk ?? "mutate";
  const at = Math.max(0, TIERS.findIndex((t) => t.key === risk));
  /** 花费（spec §7）：文案里已经写了金额就不再重复；没写就在这里补一行 */
  const money =
    msg.cost === undefined ? null : msg.cost == null ? "花费未知" : `预计花费 ¥${msg.cost.toFixed(2)}`;
  const showMoney = money && !/预计 ¥|花费未知/.test(msg.text) ? money : null;

  return (
    <div className="mt-1 rounded-tag border border-ink-100/50 bg-[var(--f2-s2)] p-2 text-left">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-body leading-5 text-[var(--f2-t1)]">
            {act?.label ?? "未知动作"}
          </div>
          <div className="mt-0.5 text-micro leading-4 text-[var(--f2-t2)]">
            {msg.text}
          </div>
          {showMoney ? (
            <div className="mt-0.5 text-micro leading-4 tabular-nums text-ink-100">{showMoney}</div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-end gap-0.5 pt-1" title={`代价：${TIERS[at]?.label ?? risk}`}>
          {TIERS.map((t, i) => (
            <span
              key={t.key}
              className="w-1 rounded-ctl"
              style={{
                height: 6 + i * 4,
                background: i <= at ? "var(--color-ember-500)" : "var(--f2-s4)",
              }}
            />
          ))}
        </div>
      </div>
      <div className="mt-2 flex gap-1">
        <button
          onClick={() => onPick(true)}
          className="rounded-tag bg-ember-500 px-2 py-1 text-micro text-ink-950 hover:brightness-110"
        >
          执行
        </button>
        <button
          onClick={() => onPick(false)}
          className="rounded-tag border border-[var(--f2-glass-line)] px-2 py-1 text-micro text-[var(--f2-t2)] hover:text-[var(--f2-t1)] hover:border-[var(--f2-t3)]"
        >
          取消
        </button>
      </div>
    </div>
  );
}