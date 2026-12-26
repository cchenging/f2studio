import { hitPrompts } from "./invokeHandlers/prompts";
import { hitDb } from "./invokeHandlers/db";
import { hitProviders } from "./invokeHandlers/providers";
import { hitLlm } from "./invokeHandlers/llm";
import { hitMedia } from "./invokeHandlers/media";
import { hitCost } from "./invokeHandlers/cost";
import { hitExportDoc } from "./invokeHandlers/exportdoc";
import { hitCharacterApply } from "./invokeHandlers/characterApply";
import { hitDiag } from "./invokeHandlers/diag";
import { hitEnv } from "./invokeHandlers/env";

/**
 * 浏览器预览（无 Tauri）时的命令回退：按域分给 invokeHandlers 下的命中器，命中即返回，
 * 都没命中则抛「mock 未实现命令」。各 handler 自行加载 mock 库，未命中的不会写回。
 */
export function mockInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return (
    hitPrompts<T>(cmd, args) ??
    hitDb<T>(cmd, args) ??
    hitProviders<T>(cmd, args) ??
    hitLlm<T>(cmd, args) ??
    hitMedia<T>(cmd, args) ??
    hitCost<T>(cmd, args) ??
    hitExportDoc<T>(cmd, args) ??
    hitCharacterApply<T>(cmd, args) ??
    hitEnv<T>(cmd) ??
    hitDiag<T>(cmd) ??
    Promise.reject(new Error(`mock 未实现命令: ${cmd}`))
  );
}
