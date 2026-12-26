import { dstate } from "./state";
import { api, type Character, type Episode, type Project } from "../../api";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 读后端 run 的状态（事件丢了也能对齐） */
async function runStatus(): Promise<string> {
  const st = await api.crewState().catch(() => null);
  const row = (st ?? {}) as Record<string, unknown>;
  return String(row.status ?? "");
}

/**
 * 节点边界闸门：停止就返回 stop；暂停就地挂起，恢复后返回 go。
 * 暂停不消耗额外 token —— 只是在这里等 crewState 变成非 paused。
 */
export async function gate(): Promise<"go" | "stop"> {
  if (dstate.stopFlag) return "stop";
  const s = await runStatus();
  if (s === "canceled") {
    dstate.stopFlag = true;
    return "stop";
  }
  if (s !== "paused") return "go";
  for (;;) {
    await sleep(800);
    if (dstate.stopFlag) return "stop";
    const t = await runStatus();
    if (t === "canceled") {
      dstate.stopFlag = true;
      return "stop";
    }
    if (t !== "paused") return "go";
  }
}

/** 取现场：项目、全部集、全部角色、当前集 */
