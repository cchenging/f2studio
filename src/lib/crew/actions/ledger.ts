import { api } from "../../api";
import { asStr } from "./helpers";
import type { CrewAction } from "./types";

export const ACTIONS_LEDGER: Record<string, CrewAction> = {
  "asset.adopt": {
    id: "asset.adopt", label: "设为参考图", risk: "mutate", needs: ["asset"],
    args: [{ key: "assetType", label: "类型", type: "string" }, { key: "assetId", label: "资产", type: "string" }],
    run: async (ctx, args) => {
      const type = asStr(args.assetType) || "character";
      const id = asStr(args.assetId);
      if (!id) return { ok: false, text: "哪个资产的图设为参考图？" };
      const r = await api.assetPhotoEnsureAdopted(type, id);
      return { ok: true, text: r.adopted ? `已设 ${r.adopted} 张参考图。` : "没有可设为参考图的图。" };
    },
  },

"asset.frameFit": {
    id: "asset.frameFit", label: "查画幅", risk: "read", needs: ["asset"],
    args: [{ key: "path", label: "图片路径", type: "string" }],
    run: async (ctx, args) => {
      const path = asStr(args.path);
      if (!path) return { ok: false, text: "给一张图片路径，我来量画幅。" };
      const r = await api.assetFrameFit(path);
      const cut = r.top_cut || r.bottom_cut;
      return { ok: true, text: `${r.width}x${r.height}，${cut ? "有裁切" : "整身入画"}` };
    },
  },
  "change.list": {
    id: "change.list", label: "看待审改动", risk: "read", needs: ["project"],
    run: async () => {
      const rows = await api.wcList({ status: "active" });
      const list = Array.isArray(rows) ? rows : [];
      return { ok: true, text: list.length ? `有 ${list.length} 条待审改动。` : "没有待审改动。" };
    },
  },

"change.accept": {
    id: "change.accept", label: "接受改动", risk: "mutate", needs: ["project"],
    args: [{ key: "changeId", label: "改动", type: "string" }],
    run: async (ctx, args) => {
      const rows = await api.wcList({ status: "active" });
      const id = asStr(args.changeId) || asStr((Array.isArray(rows) ? rows[0] : null)?.id);
      if (!id) return { ok: false, text: "接受哪一条改动？" };
      await api.wcAccept(id);
      return { ok: true, text: "已接受这条改动。" };
    },
  },
  "change.reject": {
    id: "change.reject", label: "拒绝改动", risk: "mutate", needs: ["project"],
    args: [{ key: "changeId", label: "改动", type: "string" }],
    run: async (ctx, args) => {
      const rows = await api.wcList({ status: "active" });
      const id = asStr(args.changeId) || asStr((Array.isArray(rows) ? rows[0] : null)?.id);
      if (!id) return { ok: false, text: "拒绝哪一条改动？" };
      await api.wcReject(id);
      return { ok: true, text: "已拒绝这条改动。" };
    },
  },

"change.acceptAll": {
    id: "change.acceptAll", label: "全接受", risk: "destructive",
    // destructive：影响面必须说清（几条、落在哪些对象上、写回后能不能退）
    confirmText: async () => {
      const rows = await api.wcList({ status: "active" }).catch(() => []);
      const list = Array.isArray(rows) ? rows : [];
      if (!list.length) return "接受全部待审改动：现在没读到待审条目（可能已经处理完）。要我先列一遍吗？";
      const by: Record<string, number> = {};
      for (const r of list) {
        const k = asStr(r.resource_type) || "其他对象";
        by[k] = (by[k] ?? 0) + 1;
      }
      const detail = Object.entries(by).map(([k, v]) => `${k} ${v} 条`).join("、");
      return `接受全部 ${list.length} 条待审改动（${detail}）：会一次性把它们写回各自的原位置，覆盖原文/原值，写回后不能撤回。确认？`;
    },
    run: async (ctx) => {
      await api.wcAcceptAll(ctx.projectId);
      return { ok: true, text: "已接受全部待审改动。" };
    },
  },
};
