import { api } from "../../api";
import { mediaCost, shotCount, yuan } from "../cost";
import { resumeDispatch } from "../dispatch";
import { asStr } from "./helpers";
import type { CrewAction } from "./types";

export const ACTIONS_EPISODE: Record<string, CrewAction> = {
  "episode.compose": {
    // TODO(PRD 7.5 入口收敛·二期)：剧组自动派发里的「合成成片」仍直接调 compose_render。
    // 高风险项，本轮保持原样不拆；待入口收敛二期再评估是否改走合成页主入口 / 确认卡。
    id: "episode.compose", label: "合成成片", risk: "costly", needs: ["episode"],
    // 合成是本地渲染，不按张计费：明确 0 元，别让老板以为又要点钱
    estimate: async () => 0,
    confirmText: (ctx) =>
      `合成第 ${ctx.episodeNo ?? "?"} 集成片：本地渲染 1 次，${yuan(0)}，预计 3 分钟以上，跑起来要等它跑完。确认？`,
    run: async (ctx) => {
      await api.composeRender(ctx.episodeId);
      return { ok: true, text: "已派出去合成。" };
    },
  },

"run.auto": {
    id: "run.auto", label: "全自动跑这一集", risk: "destructive", needs: ["episode"],
    // destructive + costly：影响面（整集正文/分镜/图/视频/成片）+ 估算金额，两样都要写清
    estimate: (ctx) => mediaCost(ctx),
    confirmText: async (ctx, _args, cost) => {
      if (_args.scope === "season") {
        return `全自动跑整季（不可逆）：从第 1 集起逐集派单，任一集整条链失败即停；同一派单范围内连续 2 集整条链全挂会停下列出请示，不再往下跑；${yuan(cost)}；每个花钱点仍会停下等你确认。确认？`;
      }
      const n = await shotCount(ctx);
      const scope = n > 0 ? `${n} 镜` : "本集全部镜头";
      return `全自动跑第 ${ctx.episodeNo ?? "?"} 集（不可逆）：会重写本集大纲与正文，并按新正文重排分镜（${scope}）、重出图（${scope}）与视频（${scope}）、重合成 1 次成片；${yuan(cost)}；每个花钱点会停下等你确认。确认？`;
    },
    run: async (ctx, args) => {
      // 开关是真开关：全自动关着就不许自己派单（确认卡点过也照样拦）
      if (!ctx.autoRun) return { ok: false, text: "全自动是关的，要我先开吗？打开右上角「全自动」再发这句。" };
      const scope = args.scope === "season" ? "season" : "episode";
      // P6：宿主接通了派单层就走真派单（5 张工单串行 + 门禁 + 花钱确认）
      if (ctx.dispatchAuto) return { ok: true, text: await ctx.dispatchAuto(scope) };
      // 没接（默认 off）：仍交给后端状态机排队，保持旧行为
      const steps = Array.isArray(args.steps) ? args.steps.map(asStr).filter(Boolean) : [];
      if (!steps.length) return { ok: false, text: "还没拿到派单计划，先让我排一下顺序。" };
      const r = await api.crewStart({ projectId: ctx.projectId, episodeId: ctx.episodeId, steps, confirmAt: [] });
      return { ok: true, text: `已开跑，共 ${steps.length} 步。`, runId: asStr(r.run_id) };
    },
  },

  /**
   * 派单续跑：出图 / 生视频的确认卡点了「执行」后从这里接上。
   * 不在动作表里的 id 一律不存在 —— 所以它必须在这里注册，parse.ts 不产出它。
   */
  "dispatch.resume": {
    id: "dispatch.resume", label: "确认后继续派单", risk: "costly", needs: ["episode"],
    estimate: (ctx) => mediaCost(ctx),
    run: async (ctx) => {
      // 派单续跑同样受开关约束：关掉之后不许链条自己往下走
      if (!ctx.autoRun) return { ok: false, text: "全自动是关的，派单不往下走了。打开「全自动」再说「继续」。" };
      const r = await resumeDispatch();
      // 结果消息也带上这笔钱：确认卡上写了多少，跑完就记多少
      return { ok: r.ok, text: r.text, cost: await mediaCost(ctx).catch(() => null) };
    },
  },

"script.save": {
    id: "script.save", label: "存剧本", risk: "mutate", needs: ["episode"], undoable: true,
    args: [{ key: "script", label: "正文", type: "string" }, { key: "title", label: "标题", type: "string" }],
    run: async (ctx, args) => {
      const script = asStr(args.script);
      if (!script) return { ok: false, text: "要存的正文没给我，粘贴一段再发。" };
      // 撤销目标＝保存前最新的那一版正文（list 按时间倒序，第一条就是"保存前"）
      const before = await api.scriptVersionList(ctx.episodeId, { limit: 1 }).catch(() => null);
      const prev = before?.items?.[0]?.id;
      const v = await api.scriptVersionSave({
        projectId: ctx.projectId, episodeId: ctx.episodeId,
        script, title: asStr(args.title) || undefined,
        kind: "working", source: "manual_save",
      });
      return {
        ok: true,
        // 没有更早的版本就别许愿：不给撤销按钮，明确说这是第一版
        text: prev ? `已存版本 ${v.id.slice(0, 6)}，撤销可回到保存前的正文。` : `已存版本 ${v.id.slice(0, 6)}（这是第 1 版，没有可回退的正文）。`,
        undo: prev ? { kind: "script", id: prev } : undefined,
      };
    },
  },

"script.restore": {
    id: "script.restore", label: "回到旧版本", risk: "destructive", needs: ["episode"], undoable: true,
    args: [{ key: "versionId", label: "版本", type: "string" }],
    // destructive：说清覆盖哪一集的哪一版正文、备份到哪
    confirmText: async (ctx, args) => {
      const id = asStr(args.versionId);
      const list = await api.scriptVersionList(ctx.episodeId, { limit: 50 }).catch(() => null);
      const v = (list?.items ?? []).find((x) => String(x.id) === id);
      const which = v
        ? `版本「${asStr(v.title) || "未命名"}」（${asStr(v.created_at).slice(0, 16)}）`
        : id
          ? `版本 ${id.slice(0, 6)}`
          : "你指定的版本";
      return `把第 ${ctx.episodeNo ?? "?"} 集正文回滚到${which}：会覆盖本集当前正文全文；当前正文会先存成一个备份版本，之后还能再滚回来。确认？`;
    },
    run: async (ctx, args) => {
      const id = asStr(args.versionId);
      if (!id) return { ok: false, text: "回到哪个版本？给我版本号。" };
      const r = await api.scriptVersionRestore(id);
      return { ok: true, text: `已回到该版本，当前正文备份为 ${r.backup_id.slice(0, 6)}。`, undo: { kind: "script", id: r.backup_id } };
    },
  },
};
