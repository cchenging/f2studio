import { api } from "../../api";
import { estimateCost, shotLabel, yuan } from "../cost";
import { stopDispatch } from "../dispatch";
import { asStr, noShot, retryable, shotNeed, currentRunId } from "./helpers";
import type { CrewAction } from "./types";

export const ACTIONS_TASK: Record<string, CrewAction> = {
  "task.cancel": {
    id: "task.cancel", label: "停掉任务", risk: "mutate", needs: ["task"],
    run: async (ctx, args) => {
      const id = asStr(args.taskId) || asStr(retryable(ctx)[0]?.id);
      if (!id) return { ok: false, text: "没有说清停哪条任务。" };
      await api.taskCancel(id);
      return { ok: true, text: "已取消这条任务。" };
    },
  },

"run.pause": {
    id: "run.pause", label: "暂停", risk: "mutate",
    run: async () => {
      const rid = await currentRunId();
      if (!rid) return { ok: false, text: "现在没有在跑的编排。" };
      await api.crewPause(rid);
      return { ok: true, text: "已暂停：当前节点跑完就停。" };
    },
  },
  "run.resume": {
    id: "run.resume", label: "继续", risk: "mutate",
    run: async () => {
      const rid = await currentRunId();
      if (!rid) return { ok: false, text: "没有可继续的编排。" };
      await api.crewResume(rid, false);
      return { ok: true, text: "已继续。" };
    },
  },

"run.stop": {
    id: "run.stop", label: "停止", risk: "mutate",
    run: async () => {
      // 派单在 TS 里跑：先置本地停止位，让节点边界立刻收手
      stopDispatch();
      const rid = await currentRunId();
      if (!rid) return { ok: false, text: "没有在跑的编排。" };
      // 走 crew_stop：任意时刻落终态、清待确认动作、保留已完成步骤与产物
      await api.crewStop(rid, "手动停止");
      return { ok: true, text: "已停止，队列清空，已完成的步骤和产物保留。" };
    },
  },
  "episode.switch": {
    id: "episode.switch", label: "切集", risk: "mutate",
    args: [{ key: "no", label: "集号", type: "number", required: true }],
    run: async (ctx, args) => {
      const no = Number(args.no);
      if (!Number.isFinite(no) || no <= 0) return { ok: false, text: "第几集？" };
      ctx.switchEpisode(no);
      return { ok: true, text: `已切到第 ${no} 集。` };
    },
  },

"shot.regenerate": {
    // TODO(PRD 7.5 入口收敛·二期)：剧组自动派发的「重出这镜」仍直接调 imageGenerate，
    // 高风险项，本轮保持原样；二期再评估是否改走分镜页（storyboard）出图主入口。
    id: "shot.regenerate", label: "重出这镜", risk: "costly", needs: ["shot"],
    estimate: () => estimateCost("image", 1),
    confirmText: async (ctx, _args, cost) =>
      `重出${await shotLabel(ctx)}的图：出图 1 张，${yuan(cost)}。确认？`,
    run: async (ctx) => {
      if (!shotNeed(ctx)) return noShot;
      const cost = await estimateCost("image", 1);
      await api.imageGenerate(ctx.shotId);
      return { ok: true, text: "已重出这一镜。", cost };
    },
  },
};
