/**
 * G-28 自然语言单镜返工 · 前端纯函数与动作。
 * 一句话 → 只重建该镜提示词（shot_rework_prompt）→ 只重出该镜图（imageGenerate, adopt=true）。
 * 不做批量、不触碰其它镜头、不新增服务或依赖。
 */
import { api, type Shot } from "./api";
import { toast } from "../components/ui";

export interface ShotReworkResult {
  ok?: boolean;
  shot_id?: string;
  instruction?: string;
  overrides?: Record<string, unknown>;
  fields?: string[];
  prompt?: string;
  written?: boolean;
  skipped?: string;
  message?: string;
}

/** 前端轻校验：与后端 200 字上限、空指令保持一致，避免无谓 invoke */
export function checkReworkInstruction(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!s) return "先写一句想改什么，例如「把这镜改成黄昏」";
  if ([...s].length > 200) return "返工指令最多 200 字";
  return "";
}

/** 一句话单镜返工：先重建该镜提示词，再只重出该镜图 */
export async function reworkShotOneLine(
  shot: Shot,
  instruction: string,
  after: () => Promise<void>,
): Promise<ShotReworkResult> {
  const err = checkReworkInstruction(instruction);
  if (err) {
    toast({ text: err, tone: "warn" });
    return { ok: false, message: err };
  }
  const sid = String(shot.id ?? "").trim();
  const r = await api.shotReworkPrompt(sid, instruction.trim());
  if (!r.written) {
    toast({ text: r.skipped || r.message || "本镜是手改稿，未覆盖提示词", tone: "warn", ttl: 8000 });
    await after();
    return r;
  }
  await api.imageGenerate(sid, undefined, undefined, undefined, true);
  await after();
  toast({ text: `第 ${Number(shot.index_no)} 镜已按「${instruction.trim()}」重出图，其余镜头未动`, tone: "ok" });
  return r;
}
