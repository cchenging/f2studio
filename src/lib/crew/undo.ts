/**
 * 撤销（spec §7「mutate 消息带撤销」）：只给真正可逆的动作提供反向操作。
 *
 * 三条纪律：
 *   ① 白名单在 actions.ts 的 `undoable`，这里再查一次 —— 不在白名单的按钮不存在；
 *   ② 反向操作只用既有命令（script_version_restore），不新增后端命令；
 *   ③ 撤不掉就说撤不掉：原因原样回给老板，绝不把失败当成功、也不把消息标成已撤销。
 */
import { api } from "../api";
import { ACTIONS } from "./actions";
import { getState, patchMsg, persist, sayCrew, type Msg, type UndoRef } from "./store";
import type { RunnerDeps } from "./runner";

const errText = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 120);

/** 反向执行：目前只有剧本版本可逆（save 回到上一版正文、restore 回到备份正文） */
async function revert(ref: UndoRef): Promise<void> {
  if (ref.kind !== "script") throw new Error(`不支持的撤销类型：${ref.kind}`);
  if (!ref.id) throw new Error("没有记录可回退的版本");
  await api.scriptVersionRestore(ref.id);
}

/** 撤销某条成功消息对应的动作；成功才标「已撤销」，失败保留原因 */
export async function undoMsg(deps: RunnerDeps, msgId: string): Promise<void> {
  const m = getState().msgs.find((x) => x.id === msgId) as Msg | undefined;
  if (!m || m.undone) return;

  const act = m.action ? ACTIONS[m.action] : undefined;
  if (!act?.undoable || !m.undo) {
    sayCrew("这一条没有可撤销的反向操作，只能往前改。", { status: "failed" });
    return;
  }
  if (m.status !== "done") {
    sayCrew("这条还没跑完，没有可撤销的东西。", { status: "failed" });
    return;
  }

  try {
    await revert(m.undo);
    patchMsg(msgId, { undone: true, text: `${m.text}（已撤销）` });
    await persist(getState().msgs.find((x) => x.id === msgId) as Msg, deps.projectId, deps.episodeId);
    const done = sayCrew(`已撤销「${act.label}」：${m.undo.kind === "script" ? "正文已回到这一步之前。" : "已反向执行。"}`);
    await persist(done, deps.projectId, deps.episodeId);
  } catch (e) {
    // 失败不吞：保留原因，消息保持原状（还能再点一次或手动处理）
    const raw = errText(e);
    const bad = sayCrew(`撤销没成功：${raw}`, { status: "failed" });
    await persist(bad, deps.projectId, deps.episodeId);
  }
}