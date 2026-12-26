import { loadMock } from "../db";
import { mockAssetPlan, mockCastCard, mockShotFix } from "../shots";
import type { AssetView, ProviderConfig } from "../../api";

/** mock 分发占位：db/now/a/ensure 与原实现同口径，未命中返回 null 交给下一个 handler */
function ctxOf(args?: Record<string, unknown>) {
  const db = loadMock();
  const now = new Date().toISOString();
  const a = args ?? {};
  const ensure = (t: string) => (db[t] ??= []);
  return { db, now, a, ensure };
}

export function hitLlm<T>(cmd: string, args?: Record<string, unknown>): Promise<T> | null {
  const { db, now, a, ensure } = ctxOf(args);

  if (cmd === "llm_generate") {
    const scene = String(a.scene ?? "");
    if (scene === "asset") {
      const sheet = mockAssetPlan((a.inputs as Record<string, unknown> | undefined) ?? {});
      return new Promise((resolve) =>
        setTimeout(
          () =>
            resolve({
              ok: true,
              scene,
              text: "",
              asset_sheet: sheet,
              model: "mock",
              provider: "browser-preview",
              latency_ms: 420,
              usage: null,
            } as unknown as T),
          420,
        ),
      );
    }
    if (scene === "cast") {
      const card = mockCastCard((a.inputs as Record<string, unknown> | undefined) ?? {});
      return new Promise((resolve) =>
        setTimeout(
          () =>
            resolve({
              ok: true,
              scene,
              text: "",
              cast: card,
              model: "mock",
              provider: "browser-preview",
              latency_ms: 420,
              usage: null,
            } as unknown as T),
          420,
        ),
      );
    }
    if (scene === "shot_fix") {
      const fix = mockShotFix((a.inputs as Record<string, unknown> | undefined) ?? {});
      return new Promise((resolve) =>
        setTimeout(
          () =>
            resolve({
              ok: true,
              scene,
              text: "",
              fix,
              model: "mock",
              provider: "browser-preview",
              latency_ms: 180,
              usage: null,
            } as unknown as T),
          320,
        ),
      );
    }
    return new Promise((resolve) =>
      setTimeout(
        () =>
          resolve({
            ok: true,
            scene,
            text: `浏览器预览模式：不会真实调用模型。\n阶段 = ${scene}\n（在桌面版里配置 Text 通道后即可真实生成）`,
            model: "mock",
            provider: "browser-preview",
            latency_ms: 120,
            usage: null,
          } as unknown as T),
        260,
      ),
    );
  }

  return null;
}
