import { api } from "../../api";
import { shotCount, estimateCost, shotLabel, yuan } from "../cost";
import { asStr, noShot, shotNeed } from "./helpers";
import type { CrewAction } from "./types";

export const ACTIONS_SHOT: Record<string, CrewAction> = {
  "shot.revideo": {
    id: "shot.revideo", label: "重生视频", risk: "costly", needs: ["shot"],
    estimate: () => estimateCost("video", 1),
    confirmText: async (ctx, _args, cost) =>
      `重出${await shotLabel(ctx)}的视频：生视频 1 条，${yuan(cost)}。确认？`,
    run: async (ctx) => {
      if (!shotNeed(ctx)) return noShot;
      const cost = await estimateCost("video", 1);
      await api.videoGenerate(ctx.shotId);
      return { ok: true, text: "已派出去生视频。", cost };
    },
  },

"shot.tts": {
    // TODO(PRD 7.5 入口收敛·二期)：剧组自动派发的「重新配音」仍直接调 tts_generate，
    // 高风险项，本轮保持原样；二期再评估是否改走生视频页（shoot）配音主入口。
    id: "shot.tts", label: "重新配音", risk: "costly", needs: ["shot"],
    estimate: () => estimateCost("tts", 1),
    confirmText: async (ctx, _args, cost) =>
      `重配${await shotLabel(ctx)}的配音：配音 1 条，${yuan(cost)}。确认？`,
    run: async (ctx) => {
      if (!shotNeed(ctx)) return noShot;
      const cost = await estimateCost("tts", 1);
      await api.ttsGenerate(ctx.shotId);
      return { ok: true, text: "已派出去配音。", cost };
    },
  },
  "shot.cast": {
    id: "shot.cast", label: "看这镜用了谁", risk: "read", needs: ["shot"],
    run: async (ctx) => {
      if (!shotNeed(ctx)) return noShot;
      const p = await api.shotCastPanel(ctx.shotId);
      if (!p.character_count) return { ok: true, text: "这镜还没绑角色。" };
      const bad = p.not_ready.length ? `，未就绪：${p.not_ready.join("、")}` : "";
      return { ok: true, text: `这镜用 ${p.character_count} 个角色${bad}` };
    },
  },

"shot.prompt": {
    id: "shot.prompt", label: "补提示词", risk: "costly", needs: ["shot"],
    args: [
      { key: "target", label: "目标", type: "string" },
      { key: "all", label: "整集", type: "boolean" },
    ],
    // 提示词走模型按 token 计费：没有 token 单价就估不出来，明说未知
    estimate: async () => null,
    confirmText: async (ctx, args, cost) => {
      if (args.all) {
        const n = await shotCount(ctx);
        return `重写本集${n > 0 ? ` ${n} ` : "全部"}镜的提示词：走模型逐镜改写，按 token 计费，${yuan(cost)}。确认？`;
      }
      return `重写${await shotLabel(ctx)}的提示词：走模型改 1 条，按 token 计费，${yuan(cost)}。确认？`;
    },
    run: async (ctx, args) => {
      const target = args.target === "video" ? "video" : "image";
      if (args.all) {
        await api.shotPromptBuildEpisode(ctx.episodeId, target, "write", "missing");
        return { ok: true, text: "本集提示词已重写。" };
      }
      if (!shotNeed(ctx)) return noShot;
      await api.shotPromptBuild(ctx.shotId, target, "write");
      return { ok: true, text: "这一镜的提示词已重写。" };
    },
  },

"asset.image": {
    id: "asset.image", label: "给这个资产出图", risk: "costly", needs: ["asset"],
    args: [{ key: "assetType", label: "类型", type: "string" }, { key: "assetId", label: "资产", type: "string" }],
    estimate: () => estimateCost("image", 1),
    confirmText: (ctx, args, cost) =>
      `给这个${asStr(args.assetType) || "资产"}出图：出图 1 张，${yuan(cost)}。确认？`,
    run: async (ctx, args) => {
      const table = asStr(args.assetType) || "characters";
      const id = asStr(args.assetId);
      if (!id) return { ok: false, text: "哪个资产出图？先在左边选中它。" };
      const cost = await estimateCost("image", 1);
      await api.assetImageGenerate(table, id);
      return { ok: true, text: "已派出去出图。", cost };
    },
  },

"asset.sheet": {
    id: "asset.sheet", label: "出定妆表", risk: "costly", needs: ["asset"],
    args: [{ key: "assetType", label: "类型", type: "string" }, { key: "assetId", label: "资产", type: "string" }],
    estimate: () => estimateCost("image", 4),
    confirmText: (_ctx, _args, cost) => `出一张定妆表：4 视角出图 4 张，${yuan(cost)}。确认？`,
    run: async (ctx, args) => {
      const table = asStr(args.assetType) || "characters";
      const id = asStr(args.assetId);
      if (!id) return { ok: false, text: "哪个资产出定妆表？先选中它。" };
      const cost = await estimateCost("image", 4);
      await api.assetSheetGenerate(table, id);
      return { ok: true, text: "已派出去出定妆表。", cost };
    },
  },
};
