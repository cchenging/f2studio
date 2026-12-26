import { api } from "../../api";
import { RETRYABLE, asStr, retryable } from "./helpers";
import type { CrewAction } from "./types";

export const ACTIONS_STATUS: Record<string, CrewAction> = {
  "status.report": {
    id: "status.report", label: "报进度", risk: "read", needs: ["episode"],
    run: async (ctx) => {
      const [plan, st] = await Promise.all([
        api.episodeProductionPlan(ctx.episodeId).catch(() => null),
        api.crewState().catch(() => null),
      ]);
      const steps = Array.isArray(plan?.steps) ? plan.steps.length : 0;
      const status = asStr(st?.status) || "未开工";
      return { ok: true, text: `本集 ${steps} 个节点，剧组状态：${status}` };
    },
  },

"status.staleness": {
    id: "status.staleness", label: "查过期", risk: "read", needs: ["episode"],
    run: async (ctx) => {
      const r = await api.episodeStalenessReport(ctx.episodeId);
      const stale = r.stale_keys.length;
      const unk = r.unknown_keys.length;
      return { ok: true, text: `过期 ${stale} 项，未知 ${unk} 项` };
    },
  },

"status.readiness": {
    id: "status.readiness", label: "查就绪", risk: "read", needs: ["episode"],
    run: async (ctx) => {
      const r = await api.episodeAssetReadiness(ctx.episodeId);
      const miss = r.not_ready.length ? r.not_ready.join("、") : "没有缺的";
      return { ok: true, text: `缺参考图：${miss}` };
    },
  },

"task.list": {
    id: "task.list", label: "看任务", risk: "read", needs: ["project"],
    run: async (ctx) => {
      const rows = await api.taskList(ctx.episodeId || undefined, 40).catch(() => []);
      const list = Array.isArray(rows) ? rows : [];
      const bad = list.filter((t) => RETRYABLE.includes(asStr(t.status))).length;
      return { ok: true, text: `最近 ${list.length} 条任务，失败 ${bad} 条` };
    },
  },

"task.retry": {
    id: "task.retry", label: "重试", risk: "mutate", needs: ["task"],
    args: [{ key: "taskId", label: "任务", type: "string" }],
    run: async (ctx, args) => {
      const id = asStr(args.taskId) || asStr(retryable(ctx)[0]?.id);
      if (!id) return { ok: false, text: "没有可重试的任务。" };
      await api.taskRetry(id);
      return { ok: true, text: "已重新排队。" };
    },
  },

"task.retryAll": {
    id: "task.retryAll", label: "全部重试", risk: "mutate",
    run: async (ctx) => {
      const list = retryable(ctx).slice(0, 20);
      if (!list.length) return { ok: false, text: "没有失败的任务。" };
      for (const t of list) await api.taskRetry(asStr(t.id));
      return { ok: true, text: `已重排 ${list.length} 条。` };
    },
  },
};
