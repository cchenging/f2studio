import {
  api,
  type Episode,
  type LlmResult,
  type LlmScene,
} from "../../../lib/api";
import { contentHash } from "../../../lib/hash";
import { cleanScriptText } from "../../../lib/scriptClean";
import { lockPatch, unlockPatch } from "../../../lib/episodeLock";
import type { ScriptActionBase } from "./scriptActionBase";
import type { ScriptChanges } from "./useScriptChanges";
import type { ScriptVersions } from "./useScriptVersions";

/** 正文生成与落库：AI 生成/改稿（带台账与版本快照）、保存、定稿锁 */
export function useScriptGenerate(
  base: ScriptActionBase,
  deps: { versions: ScriptVersions; changes: ScriptChanges },
) {
  const { project, episode, reloadEpisodes, onLockChange, state } = base;
  const {
    providerId,
    setBusy,
    setErr,
    setInfo,
    epCount,
    outline,
    script,
    setScript,
    setDirty,
    setSavedAt,
  } = state;
  const { epNo, epText, locked } = base.derived;
  const { loadChanges } = base.data;
  const { snapshot } = deps.versions;
  const { recordAiChange } = deps.changes;

  /** 输入一律取库里的项目字段（不再用页面草稿，避免与流水线读到不同的设定）。 */
  const baseInputs = (extra: Record<string, unknown> = {}) => ({
    project_title: String(project?.title ?? "未命名项目"),
    genre: String(project?.genre ?? ""),
    platform: String(project?.platform ?? "抖音/快手竖屏"),
    brief: String(project?.logline ?? ""),
    topic: String(project?.topic ?? ""),
    setting: String(project?.world ?? ""),
    episode_count: Math.max(1, Math.min(60, parseInt(epCount, 10) || 12)),
    ...extra,
  });

  async function run(
    scene: LlmScene,
    inputs: Record<string, unknown>,
    onDone: (r: LlmResult) => string | void | Promise<string | void>,
  ) {
    if (!project) return;
    // 定稿锁：文本场景一律不许在 locked 集上跑（按钮已禁用，这里再兜一层，防键盘/程序化触发）
    if (locked && (scene === "outline" || scene === "script")) {
      setErr(`${epText} 正文已定稿：解锁后才能重生成大纲 / 正文`);
      return;
    }
    setErr("");
    setInfo("");
    setBusy(scene);
    try {
      const r = await api.generate(scene, inputs, providerId || undefined);
      const tip = await onDone(r);
      setInfo(typeof tip === "string" && tip ? tip : `已由「${r.provider} · ${r.model}」生成，耗时 ${Math.round(r.latency_ms / 100) / 10}s`);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 按上方大纲生成正文：只填文本框，需点保存才落库；生成后记台账 + 留版本快照 */
  async function generateScript() {
    if (!episode) return;
    await run(
      "script",
      baseInputs({ ep_index: epNo, episode_title: String(episode.title ?? ""), outline }),
      async (r) => {
        const before = script;
        const cleaned = cleanScriptText(r.text);
        const next = cleaned.text || r.text;
        setScript(next);
        setDirty(true);
        const note =
          cleaned.removedDupes + cleaned.removedIntro + cleaned.removedThinking > 0
            ? `（已清掉 ${cleaned.removedDupes} 个重复场景块、${cleaned.removedIntro} 行开场草稿、${cleaned.removedThinking} 行思考插入）`
            : "";
        await recordAiChange("script", before, next, "AI 生成" + epText + "正文" + note);
        await snapshot("ai_generate", "AI 生成" + epText + "正文", { script: next });
      },
    );
  }

  /** 快捷改稿：把预设要求拼进 outline 后重生成正文，照样记台账 + 留版本快照（PRD 页面 3） */
  async function reviseScript(preset: { label: string; extra: string }) {
    if (!episode || locked) return;
    await run(
      "script",
      baseInputs({
        ep_index: epNo,
        episode_title: String(episode.title ?? ""),
        outline: `${outline}\n\n${preset.extra}`,
      }),
      async (r) => {
        const before = script;
        const cleaned = cleanScriptText(r.text);
        const next = cleaned.text || r.text;
        setScript(next);
        setDirty(true);
        await recordAiChange("script", before, next, `AI 改稿 · ${preset.label}`);
        await snapshot("ai_generate", `AI 改稿 · ${preset.label}`, { script: next });
      },
    );
  }

  async function saveEpisode() {
    if (!episode) return;
    // 定稿锁：locked 的集不许被保存覆盖（要先解锁；解锁后 status 回到 scripted，指纹保留）
    if (locked) {
      setErr(`${epText} 正文已定稿：改动请先点「解锁」`);
      return;
    }
    setBusy("save");
    try {
      await api.upsertTracked<Episode>(`episode:${episode.id}:script`, "episode", {
        ...episode,
        outline,
        script,
        // 正文指纹：拆镜时写进每个 shot.source_script_hash，用来判断分镜是否过期
        script_hash: contentHash(script),
        status: script.trim() ? "scripted" : outline.trim() ? "outlined" : "planned",
      });
      setDirty(false);
      setSavedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      // 手动保存接管：用户自己存了，就把这批 AI 变更视为已接受，之后回滚不会删掉他写的内容
      try {
        const r = await api.wcAcceptAll(episode.id, "episode");
        if (r.accepted > 0) await loadChanges();
      } catch {
        /* 台账失败不影响保存 */
      }
      await reloadEpisodes(String(episode.project_id));
      // 每落库一版就留一条历史版本：抽屉里能回到任一保存点
      await snapshot("manual_save", `手动保存${epText}`, { outline, script });
      setInfo(`已保存${epText}的大纲与正文`);
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 剧本定稿 / 解锁：后端没有专门命令，直接改 episode.status（正文指纹一并冻结） */
  async function setLock(next: boolean) {
    if (!episode) return;
    setBusy("save");
    setErr("");
    setInfo("");
    try {
      const patch = next ? lockPatch({ script }) : unlockPatch(episode);
      await api.upsert<Episode>("episode", { ...episode, ...patch });
      await reloadEpisodes(String(episode.project_id));
      // 定稿这一版必须留档：它是下游造型 / 分镜的基准
      if (next) await snapshot("lock", `${epText} 已定稿`);
      onLockChange?.(next);
      setInfo(
        next
          ? `${epText} 正文已定稿：下游造型 / 分镜都按这版剧本走，改动请先解锁`
          : `${epText} 已解锁：可以继续改正文；改完记得重新定稿，否则下游的角色与场景、分镜会提示需要重做`,
      );
    } catch (e) {
      setErr(`${next ? "定稿" : "解锁"}失败：${String(e)}`);
    } finally {
      setBusy("");
    }
  }

  return { baseInputs, run, generateScript, reviseScript, saveEpisode, setLock };
}

export type ScriptGenerate = ReturnType<typeof useScriptGenerate>;
