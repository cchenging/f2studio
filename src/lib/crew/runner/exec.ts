import type { RunnerDeps } from "./types";
import { NEED_TEXT, chipHint } from "./chips";
import { enqueue, resetAbort, rstate } from "./state";
import { act } from "./control";
import { ACTIONS, stationOf, type ActionArgs, type CrewAction, type CrewCtx, type NeedKey } from "../actions";
import { yuan } from "../cost";
import { getState, patchMsg, persist, sayCrew, type Msg } from "../store";

const RESUMES = new Set(["run.resume", "run.auto", "dispatch.resume"]);
/** run.stop 不能被自己的停止位挡住，否则永远停不了后端 */
const ALWAYS_ALLOWED = new Set(["run.stop"]);

function missing(ctx: CrewCtx, needs?: NeedKey[]): NeedKey | null {
  if (!needs?.length) return null;
  for (const n of needs) {
    if (n === "project" && !ctx.projectId) return n;
    if (n === "episode" && !ctx.episodeId) return n;
    if (n === "shot" && !ctx.shotId) return n;
    if (n === "task" && !ctx.tasks.some((t) => ["failed", "action_required"].includes(String(t.status)))) return n;
    if (n === "asset" && !ctx.shotId) return n;
    if (n === "script" && !ctx.episodeId) return n;
  }
  return null;
}

/** 参数校验（spec §6.2）：必填齐全 + 类型对得上，不合格就不执行，回去反问 */
function argProblem(act: CrewAction, args: ActionArgs): string | null {
  for (const spec of act.args ?? []) {
    const raw = args[spec.key];
    const has = raw !== undefined && raw !== null && String(raw).trim() !== "";
    if (!has) {
      if (spec.required) {
        return `执行「${act.label}」还差一个参数：${spec.label}。说清楚点，或者点下面的按钮：${chipHint()}。`;
      }
      continue;
    }
    if (spec.type === "number" && !Number.isFinite(Number(raw))) {
      return `「${act.label}」的${spec.label}得是数字，你给的是「${String(raw).slice(0, 20)}」。`;
    }
    if (spec.type === "boolean" && typeof raw !== "boolean") {
      return `「${act.label}」的${spec.label}只认开/关。`;
    }
    if (spec.type === "string" && typeof raw !== "string" && typeof raw !== "number") {
      return `「${act.label}」的${spec.label}得是文字。`;
    }
  }
  return null;
}

/** 真跑一个动作：确认卡已过、needs 已满足才进来 */
export async function exec(
  deps: RunnerDeps,
  msgId: string,
  actionId: string,
  args: ActionArgs,
): Promise<void> {
  const acts = ACTIONS[actionId];
  const ctx = deps.ctx();
  if (!acts || !ctx) {
    patchMsg(msgId, { status: "failed", error: "动作不存在或当前没有上下文" });
    return;
  }
  patchMsg(msgId, { status: "running" });
  try {
    const r = await acts.run(ctx, args);
    const patch: Partial<Msg> = {
      status: r.ok ? "done" : "failed",
      text: r.text || acts.label,
      error: r.ok ? undefined : r.text,
    };
    // 花费记账（spec §7）：动作自己报的估算金额随这条消息落 meta_json.est_cost
    if (r.cost !== undefined) patch.cost = r.cost;
    // 撤销句柄：只有可逆动作才有，落 meta_json.undo，重启后按钮还在
    if (r.undo) patch.undo = r.undo;
    patchMsg(msgId, patch);
    await persist(getState().msgs.find((m) => m.id === msgId) as Msg, deps.projectId, deps.episodeId);
  } catch (e) {
    const raw = String((e as Error)?.message ?? e).slice(0, 160);
    patchMsg(msgId, { status: "failed", error: raw });
    await persist(getState().msgs.find((m) => m.id === msgId) as Msg, deps.projectId, deps.episodeId);
  }
}

/**
 * 触发一个动作。
 * `confirm` 为 true 表示用户已经在卡上点了「执行」，costly/destructive 不再拦。
 */
export function fire(deps: RunnerDeps, actionId: string, args: ActionArgs = {}, confirm = false) {
  return enqueue(async () => {
    const acts = ACTIONS[actionId];
    const ctx = deps.ctx();
    if (!acts || !ctx) {
      sayCrew("这个我做不了：动作不在剧组目录里。", { status: "failed" });
      return;
    }
    const lack = missing(ctx, acts.needs);
    if (lack) {
      sayCrew(NEED_TEXT[lack], { status: "failed" });
      return;
    }
    // 开关必须是真开关：全自动没开就不许自动派单（含派单续跑），先问一句
    if ((actionId === "run.auto" || actionId === "dispatch.resume") && !ctx.autoRun) {
      sayCrew("全自动是关的，要我先开吗？打开右上角「全自动」再发这句。", { status: "failed" });
      return;
    }
    // 停止位与 run.stop 呼应：停止先落位（自己的闸门放行），重新开跑先解除
    if (RESUMES.has(actionId)) resetAbort();
    if (actionId === "run.stop") rstate.aborted = true;
    if (rstate.aborted && !ALWAYS_ALLOWED.has(actionId)) {
      sayCrew("已经停了，这条没执行。说「继续」我就接着干。", { status: "canceled" });
      return;
    }
    // 参数不合格不硬跑：缺必填项就反问，别拿空参数去调后端
    const bad = argProblem(acts, args);
    if (bad) {
      sayCrew(bad, { status: "failed" });
      return;
    }

    const needConfirm = (acts.risk === "costly" || acts.risk === "destructive") && !confirm;
    if (needConfirm) {
      // 花费记账：先算钱（拿不到单价就是 null），再让文案引用同一个数，避免卡上两处不一致
      const cost = acts.estimate ? await acts.estimate(ctx, args).catch(() => null) : undefined;
      const said =
        (await acts.confirmText?.(ctx, args, cost)) ??
        `要执行「${acts.label}」吗？${cost === undefined ? "" : `（${yuan(cost)}）`}`;
      const ask = sayCrew(said, {
        status: "awaiting",
        kind: "confirm",
        action: actionId,
        args,
        risk: acts.risk,
        cost,
        // 岗位标识：气泡上写清是谁在请你确认，别全退化成「剧组」
        refKind: stationOf(actionId),
      });
      await persist(ask, deps.projectId, deps.episodeId);
      return;
    }

    const row = sayCrew(`正在执行「${acts.label}」…`, {
      status: "pending",
      action: actionId,
      args,
      risk: acts.risk,
      refKind: stationOf(actionId),
    });
    const saved = await persist(row, deps.projectId, deps.episodeId);
    await exec(deps, saved.id, actionId, args);
  });
}

/** 确认卡：点「执行」继续，点「取消」把这条收掉 */
