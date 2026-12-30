import { invoke, skillOffArg, TAURI } from "../core";
import { resolveForCurrent } from "../../modelSelector";
import type { FfmpegProbe, LlmResult, LlmScene } from "../types";

export const llm = {
  generate: async (
    scene: LlmScene,
    inputs: Record<string, unknown>,
    providerId?: string,
    onEvent?: (ev: Record<string, unknown>) => void,
    /** 要禁用的技能包（逗号分隔 stage）；不给则按设置里的角色技能分配自动取 */
    skillOff?: string,
  ) => {
    // 后端 llm_generate 的 on_event 是必填 Channel（Tauri 的 Channel 不支持 Option 反序列化），
    // 不订阅流式事件时也必须传一个空 Channel，否则命令在参数校验阶段就整条失败。
    let ch: unknown = null;
    if (TAURI) {
      const mod = await import("@tauri-apps/api/core");
      const c = new mod.Channel<Record<string, unknown>>();
      if (onEvent) c.onmessage = onEvent;
      ch = c;
    }
    // §5：设置里禁用的阶段通过 skill_off 透传，后端命中就跳过该阶段方法论（00-common 仍在）
    const off = skillOffArg(skillOff);
    // 2026-12-30：调用方没显式指定时，按「当前项目 + 文本类型」的模型选择器选择注入 provider_id + model_override
    const sel = resolveForCurrent("text", providerId);
    return invoke<LlmResult>("llm_generate", {
      scene,
      provider_id: sel.providerId ?? null,
      model_override: sel.model ?? null,
      inputs: off ? { ...inputs, skill_off: off } : inputs,
      on_event: ch,
    });
  },

  ffmpegProbe: () => invoke<FfmpegProbe>("ffmpeg_probe"),

  /**
   * 把模型原文落盘到 temp（浏览器预览模式没有文件系统，返回空串）。
   * 用于「解析失败时原文不能丢」：用户既能在页面看到原文，也能事后复盘。
   */
  dumpRaw: async (name: string, text: string): Promise<string> => {
    if (!TAURI) return "";
    try {
      return await invoke<string>("llm_dump_raw", { name, text });
    } catch {
      return "";
    }
  },
};
