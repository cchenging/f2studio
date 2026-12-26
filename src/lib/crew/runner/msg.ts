import type { RunnerDeps } from "./types";
import { enqueue, isAborted } from "./state";
import { exec, fire } from "./exec";
import { act } from "./control";
import { ACTIONS, stationOf, type ActionArgs, type CrewAction, type CrewCtx, type NeedKey } from "../actions";
import { getState, patchMsg, persist, sayCrew, type Msg } from "../store";

export function confirmMsg(deps: RunnerDeps, msgId: string, ok: boolean) {
  const m = getState().msgs.find((x) => x.id === msgId);
  if (!m || m.status !== "awaiting" || !m.action) return;
  return enqueue(async () => {
    if (!ok) {
      patchMsg(msgId, { status: "canceled", kind: "reply", text: "已取消，没有执行。" });
      await persist(getState().msgs.find((x) => x.id === msgId) as Msg, deps.projectId, deps.episodeId);
      return;
    }
    patchMsg(msgId, { status: "pending", kind: "reply", text: "收到，这就办。" });
    await exec(deps, msgId, m.action as string, m.args ?? {});
  });
}

/**
 * 失败消息「重试」：同一动作同一参数再跑一遍。
 * 花钱 / 破坏类仍走 fire（先出确认卡），绝不因为点的是「重试」就跳过闸门。
 */
export async function retryMsg(deps: RunnerDeps, msgId: string): Promise<void> {
  const m = getState().msgs.find((x) => x.id === msgId);
  const act = m?.action ? ACTIONS[m.action] : undefined;
  if (!m || !act) {
    await persist(sayCrew("这条没有可重试的动作。", { status: "failed" }), deps.projectId, deps.episodeId);
    return;
  }
  if (isAborted()) {
    await persist(sayCrew("已经停了，先点「继续」再说重试。", { status: "canceled" }), deps.projectId, deps.episodeId);
    return;
  }
  if (act.risk === "costly" || act.risk === "destructive") {
    await fire(deps, act.id, m.args ?? {});
    return;
  }
  // 就地重跑同一行：不新增消息，老板看到的是「这一条又动了」
  patchMsg(msgId, { status: "pending", error: undefined, text: `重新执行「${act.label}」…` });
  await persist(getState().msgs.find((x) => x.id === msgId) as Msg, deps.projectId, deps.episodeId);
  await exec(deps, msgId, act.id, m.args ?? {});
}

/** 失败消息「跳过」：标成 skipped，串行队列照常往下走；不假装成功 */
export async function skipMsg(deps: RunnerDeps, msgId: string): Promise<void> {
  const m = getState().msgs.find((x) => x.id === msgId);
  if (!m || m.status === "skipped") return;
  const text = m.text.includes("（已跳过）") ? m.text : `${m.text}（已跳过）`;
  patchMsg(msgId, { status: "skipped", error: undefined, text });
  await persist(getState().msgs.find((x) => x.id === msgId) as Msg, deps.projectId, deps.episodeId);
}

/** L2 动作目录摘要：只给 id 与说法，不给模型看内部实现，也不让它自己编参数 */
