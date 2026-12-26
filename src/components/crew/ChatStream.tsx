/**
 * 消息流：左侧一条"场记栏"（秒级等宽时码 + 岗位缩写 + 状态点），右侧气泡。
 * 这是本面板的签名元素——时间永远在左边对齐成一列，扫一眼就知道谁在什么时候干了什么。
 */
import React, { useEffect, useRef, useState } from "react";
import { ACTIONS } from "../../lib/crew/actions";
import { CHIPS } from "../../lib/crew/runner";
import { roleOf, skillLine, skillsOf } from "../../lib/crew/roles";
import type { Msg } from "../../lib/crew/store";
import { ConfirmCard } from "./ConfirmCard";

/** 岗位 → 名称 + 色（只用既有色板：灰阶分主次，emerald 给分镜/视听，warn 给审查） */
const STATION: Record<string, { name: string; color: string }> = {
  producer: { name: "制片", color: "var(--color-ember-500)" },
  writer: { name: "编剧", color: "var(--color-ink-300)" },
  art: { name: "美术", color: "var(--color-ink-400)" },
  storyboard: { name: "分镜", color: "var(--color-emerald-400)" },
  review: { name: "审查", color: "var(--color-signal-warn)" },
  av: { name: "视听", color: "var(--color-emerald-500)" },
  editor: { name: "剪辑", color: "var(--color-ink-200)" },
};

const hhmmss = (iso: string) => {
  const t = String(iso ?? "");
  const m = t.match(/T(\d{2}:\d{2}:\d{2})/) ?? t.match(/^(\d{2}:\d{2}:\d{2})/);
  return m ? m[1] : "--:--:--";
};

/** 状态：形 + 色双编码，不靠颜色单独承载语义 */
function Dot({ status }: { status: Msg["status"] }) {
  const base = "h-[7px] w-[7px] rounded-full";
  if (status === "running") return <span className={`${base} bg-[var(--color-emerald-500)]`} title="执行中" />;
  if (status === "pending") return <span className={`${base} border border-[var(--color-emerald-500)]`} title="排队中" />;
  if (status === "awaiting") return <span className={`${base} border-2 border-[var(--color-signal-warn)]`} title="等确认" />;
  if (status === "failed")
    return <span className="block h-[6px] w-[6px] rotate-45 bg-[var(--color-signal-err)]" title="失败" />;
  if (status === "canceled") return <span className="text-micro leading-none text-[var(--f2-t3)]" title="已取消">—</span>;
  return <span className={`${base} bg-[var(--f2-t3)]`} title="完成" />;
}

function Row({
  m,
  onConfirm,
  onUndo,
  onRetry,
  onSkip,
}: {
  m: Msg;
  onConfirm: (ok: boolean) => void;
  onUndo: () => void;
  onRetry: () => void;
  onSkip: () => void;
}) {
  const [open, setOpen] = useState(false);
  const isBoss = m.role === "boss";
  const isBroadcast = m.kind === "broadcast";
  /** 撤销：只有「成功 + 动作在可逆白名单 + 带反向句柄」才给按钮，撤过就变「已撤销」 */
  const canUndo =
    !isBoss && m.status === "done" && !m.undone && !!m.undo && !!m.action && !!ACTIONS[m.action]?.undoable;
  /** 失败且动作还在目录里 → 给「重试 / 跳过」，两个都真能执行 */
  const canRetry = !isBoss && m.status === "failed" && !!m.action && !!ACTIONS[m.action];
  /** 广播是背景流：灰底细字，超过 3 行折起来，点开看全 */
  const long = isBroadcast && m.text.length > 90;
  const post = STATION[String(m.refKind ?? "")];
  const role = roleOf(String(m.refKind ?? ""));
  const station = post?.name ?? (isBoss ? "老板" : "剧组");
  /** 这条消息的动作属于哪个角色、搭档哪些技能包（从 action 反查，不额外落库） */
  const kit = m.action ? skillsOf(m.action) : [];
  const kitText = kit.length ? skillLine(kit) : "";

  const bubble = isBoss
    ? "bg-[var(--f2-s3)] text-[var(--f2-t1)]"
    : isBroadcast
      ? "bg-[var(--f2-s2)] text-[var(--f2-t2)]"
      : "bg-[var(--f2-s2)] text-[var(--f2-t1)] border-l-2 border-[var(--f2-glass-line)]";

  return (
    <div className={`flex gap-2 ${isBoss ? "flex-row-reverse" : ""}`}>
      <div className="w-[52px] shrink-0 pt-1 text-right">
        <div className="text-micro leading-4 tabular-nums text-[var(--f2-t3)] font-[var(--font-mono)]">
          {hhmmss(m.createdAt)}
        </div>
        <div className="mt-0.5 flex items-center justify-end gap-1">
          <span
            className="text-micro leading-4"
            style={{ color: post?.color ?? "var(--f2-t3)" }}
            title={`${role?.duty ?? station}${kitText ? ` · 技能包：${kitText}` : ""}`}
          >
            {station}
          </span>
          <Dot status={m.status} />
        </div>
      </div>
      <div className={`min-w-0 max-w-[78%] ${isBoss ? "text-right" : ""}`}>
        <div
          className={`inline-block rounded-tag px-2 py-1 leading-5 text-left ${bubble} ${
            isBroadcast ? "text-micro" : "text-body"
          }`}
          style={post && !isBoss && !isBroadcast ? { borderLeftColor: post.color } : undefined}
        >
          {long && !open ? `${m.text.slice(0, 90)}…` : m.text}
          {long ? (
            <button
              onClick={() => setOpen(!open)}
              className="ml-1 text-micro text-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
            >
              {open ? "收起" : "展开"}
            </button>
          ) : null}
        </div>
        {/* 次级行：这个角色用哪个技能包（花钱卡/结果卡上都看得到） */}
        {kitText && !isBoss ? (
          <div className="mt-0.5 text-micro leading-4 text-[var(--f2-t3)]">技能包：{kitText}</div>
        ) : null}
        {m.error && m.status === "failed" && !isBoss ? (
          <div className="mt-1 text-micro text-[var(--color-signal-err)]">失败原因：{m.error}</div>
        ) : null}
        {/* 花费记账（spec §7）：跑完在结果气泡下标出估算金额，拿不到单价就说未知 */}
        {m.cost !== undefined && m.status === "done" && !isBoss ? (
          <div className="mt-1 text-micro leading-4 tabular-nums text-[var(--f2-t3)]">
            {m.cost == null ? "花费未知（没拿到单价）" : `花费 ¥${m.cost.toFixed(2)}`}
          </div>
        ) : null}
        {/* 撤销（spec §7）：可逆动作的成果上才出现按钮，撤过就换成「已撤销」 */}
        {canUndo ? (
          <button
            onClick={onUndo}
            title="回到这一步之前"
            className="mt-1 rounded-tag border border-[var(--f2-glass-line)] px-2 py-0.5 text-micro text-[var(--f2-t2)] hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
          >
            撤销
          </button>
        ) : m.undone ? (
          <div className="mt-1 text-micro leading-4 text-[var(--f2-t3)]">已撤销</div>
        ) : null}
        {canRetry ? (
          <div className="mt-1 flex gap-1">
            <button
              onClick={onRetry}
              title={`重新执行「${ACTIONS[m.action as string]?.label ?? m.action}」`}
              className="rounded-tag border border-[var(--f2-glass-line)] px-2 py-0.5 text-micro text-[var(--f2-t2)] hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
            >
              重试
            </button>
            <button
              onClick={onSkip}
              title="标成已跳过，队列继续"
              className="rounded-tag px-2 py-0.5 text-micro text-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
            >
              跳过
            </button>
          </div>
        ) : null}
        {m.kind === "confirm" && m.status === "awaiting" ? (
          <ConfirmCard msg={m} onPick={onConfirm} />
        ) : null}
      </div>
    </div>
  );
}

export function ChatStream({
  msgs,
  onConfirm,
  onPick,
  onUndo,
  onRetry,
  onSkip,
  onLoadMore,
  hasMore,
  loading,
}: {
  msgs: Msg[];
  onConfirm: (msgId: string, ok: boolean) => void;
  onPick: (actionId: string) => void;
  onUndo: (msgId: string) => void;
  onRetry: (msgId: string) => void;
  onSkip: (msgId: string) => void;
  onLoadMore: () => void;
  hasMore: boolean;
  loading: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);

  useEffect(() => {
    const el = box.current;
    if (el && bottom.current) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  return (
    <div
      ref={box}
      className="flex-1 overflow-y-auto px-3 py-3 space-y-2"
      onScroll={(e) => {
        const el = e.currentTarget;
        bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      {hasMore ? (
        <div className="text-center">
          <button className="text-micro text-[var(--f2-t3)] hover:text-[var(--f2-t1)]" onClick={onLoadMore}>
            {loading ? "读取中…" : "向上翻看更早"}
          </button>
        </div>
      ) : null}

      {msgs.length === 0 ? (
        <div className="px-1 py-6">
          <div className="text-title leading-6 text-[var(--f2-t1)]">这里只跟剧组说人话</div>
          <div className="mt-1 text-body leading-5 text-[var(--f2-t2)]">
            说「重出这镜」「全部重试」「第 3 集」「暂停」，我直接去办；要说清代价的会先给你一张确认卡。
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {CHIPS.map((id) => (
              <button
                key={id}
                onClick={() => onPick(id)}
                className="rounded-tag border border-[var(--f2-glass-line)] px-2 py-1 text-micro text-[var(--f2-t2)] hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)]"
              >
                {ACTIONS[id]?.label ?? id}
              </button>
            ))}
          </div>
        </div>
      ) : (
        msgs.map((m) => (
          <Row
            key={m.id}
            m={m}
            onConfirm={(ok) => onConfirm(m.id, ok)}
            onUndo={() => onUndo(m.id)}
            onRetry={() => onRetry(m.id)}
            onSkip={() => onSkip(m.id)}
          />
        ))
      )}
    </div>
  );
}

