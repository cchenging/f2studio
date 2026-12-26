import { api, type WorkingChange } from "../../../lib/api";
import { contentHash } from "../../../lib/hash";
import type { ScriptActionBase } from "./scriptActionBase";

/** AI 变更台账：生成即记账（留旧值与基线版本），可接受或按基线回滚 */
export function useScriptChanges(base: ScriptActionBase) {
  const { episode, state } = base;
  const { outline, script, setErr, setInfo, setOutline, setScript, setDirty } = state;
  const { loadChanges } = base.data;

  /** AI 写完内容立即记一条台账：保留旧值与基线版本，供接受 / 回滚。 */
  async function recordAiChange(field: "outline" | "script", before: string, after: string, summary: string) {
    if (!episode || before === after) return;
    try {
      await api.wcRecord({
        resourceType: "episode",
        resourceId: episode.id,
        field,
        changeType: "ai_generate",
        summary,
        oldText: before,
        newText: after,
        baseVersion: contentHash(before),
        resourcePath: `episode/${episode.id}/${field}`,
        source: "ai",
      });
      await loadChanges();
    } catch (e) {
      // 台账失败不影响内容本身，但不能静默：链路断了要能在控制台看到
      console.warn("[writing] 变更台账写入失败", episode?.id, field, e);
    }
  }

  /** 回滚：先校验基线版本，冲突就提示而不是覆盖用户改动。 */
  async function rollback(c: WorkingChange) {
    if (!episode) return;
    const current = c.field === "script" ? script : outline;
    try {
      const r = await api.wcReject(String(c.id), contentHash(current));
      if (!r.ok || r.conflict) {
        setErr(r.message ?? "回滚失败：内容已变更，未覆盖");
        return;
      }
      if (c.field === "script") setScript(String(r.old_text ?? ""));
      else setOutline(String(r.old_text ?? ""));
      setDirty(true);
      setInfo("已回滚到 AI 修改前的内容（记得再点保存）");
      await loadChanges();
    } catch (e) {
      setErr(`回滚失败：${String(e)}`);
    }
  }

  async function acceptChange(c: WorkingChange) {
    try {
      await api.wcAccept(String(c.id));
      await loadChanges();
    } catch (e) {
      setErr(`接受失败：${String(e)}`);
    }
  }

  return { recordAiChange, rollback, acceptChange };
}

export type ScriptChanges = ReturnType<typeof useScriptChanges>;
