/**
 * 角色与场景 · 其余动作
 *
 * P3 拆分：只做代码移动。新建角色、保存小传、音色试听、出场名单覆盖、跳转与抽屉开启。
 */
import type { CastingState } from "./useCastingState";
import type { CastingDerived } from "./useCastingDerived";
import { api, type Character } from "../../lib/api";
import { normalizeGender, parseLook, stringifyLook } from "../../lib/look";
import { clearOverride, errText, writeOverride } from "./shared";
import { toast } from "../../components/ui";

export function useCastingMiscActions(s: CastingState, d: CastingDerived) {
  const { anchor, bio, episodeId, hasScript, load, pickIds, projectId, rows, setDrawerFocus, setOpenId,
     setOverrideIds, setPickIds, setPickOpen, setVoiceBusy, setVoiceMsg, voiceEmotion, voiceName, voicePitch, voiceRate,
  } = s;
  const { current, onstageIds, weakHit } = d;

  async function createChar() {
    if (!projectId) return;
    try {
      // 新建即带默认值：定位先给「配角」、性别先标「未指定」，
      // 都不算定案，但抽屉里一眼能看到还差什么，而不是一片空白
      const made = await api.upsert<Character>("character", {
        project_id: projectId,
        name: "新角色",
        role: "配角",
        gender: "unspecified",
      });
      await load();
      const newId = String((made as { id?: unknown } | null)?.id ?? "");
      if (newId) setOpenId(newId);
      toast({ tone: "ok", text: "已创建角色：在抽屉里补名称、定位与提示词" });
    } catch (e) {
      toast({ tone: "err", text: `创建失败：${errText(e)}` });
    }
  }

  async function saveBio() {
    if (!current || !bio) return;
    const name = String(bio.name ?? "").trim();
    if (!name) {
      toast({ tone: "warn", text: "角色名不能为空" });
      return;
    }
    try {
      const g = normalizeGender(bio.gender);
      const patch: Partial<Character> = {
        id: current.id,
        project_id: projectId,
        name,
        role: String(bio.role ?? "").trim(),
        gender: String(bio.gender ?? "").trim(),
        identity: String(bio.identity ?? "").trim(),
        personality: String(bio.personality ?? "").trim(),
        goal: String(bio.goal ?? "").trim(),
      };
      // G-17：已建结构化造型的角色，小传里改性别时把 look_json.gender 同步，避免两处打架
      const lookRaw = String((current as { look_json?: string | null }).look_json ?? "").trim();
      if (lookRaw) {
        const look = parseLook(lookRaw);
        if (g) look.gender = g;
        patch.look_json = stringifyLook(look);
      }
      await api.upsertTracked<Character>(`character:${current.id}:bio`, "character", patch);
      await load();
      toast({ tone: "ok", text: "小传已保存" });
      // 剧组群联动：手动改动沉一条系统消息（无监听方时 dispatchEvent 不报错）
      window.dispatchEvent(
        new CustomEvent("f2-crew-note", { detail: { text: `小传已保存：${name}`, at: new Date().toISOString() } }),
      );
    } catch (e) {
      toast({ tone: "err", text: `小传保存失败：${errText(e)}` });
    }
  }

  /** 提示词落库：写 sheet_prompt 与 appearance（单一口径），views_json 一并保存 */

  async function saveVoice() {
    if (!current || !projectId) return;
    setVoiceBusy(true);
    setVoiceMsg("");
    try {
      await api.voiceSave({
        projectId,
        characterId: current.id,
        voice: voiceName.trim(),
        rate: Number(voiceRate) || 1,
        pitch: Number(voicePitch) || 0,
        emotion: voiceEmotion.trim() || undefined,
      });
      setVoiceMsg(`已保存：${voiceName.trim() || "（空）"}（本角色配音将用它；情绪/音高只在通道支持时下发）`);
    } catch (e) {
      setVoiceMsg(`保存失败：${errText(e)}`);
    } finally {
      setVoiceBusy(false);
    }
  }

  async function previewVoice() {
    if (!current) return;
    setVoiceBusy(true);
    setVoiceMsg("试听生成中…");
    try {
      const r = await api.voicePreview({ characterId: current.id, projectId: projectId || undefined });
      setVoiceMsg(
        `试听完成：来源 ${r.voice_source ?? "?"} · 音色 ${r.voice ?? "?"} · ${Math.round((r.audio_duration ?? 0) * 100) / 100}s → ${r.path ?? ""}` +
          (r.expression_note ? ` · ${r.expression_note}` : ""),
      );
    } catch (e) {
      setVoiceMsg(`试听失败：${errText(e)}`);
    } finally {
      setVoiceBusy(false);
    }
  }

  /* ---- 出场名单 ---- */

  /** 按正文重算出场：清掉手动覆盖，重跑弱匹配并汇报结果 */
  function recomputeOnstage() {
    if (!projectId || !episodeId) return;
    clearOverride(projectId, episodeId);
    setOverrideIds(null);
    if (!hasScript) {
      toast({ tone: "warn", text: "本集还没有正文：弱匹配没有可依据的文本，可手动勾选出场角色（不影响编辑）" });
      return;
    }
    const n = rows.filter(weakHit).length;
    if (n === 0) toast({ tone: "warn", text: "正文弱匹配完成：0 命中。名单待确认，可手动勾选出场角色（不影响编辑）" });
    else toast({ tone: "ok", text: `正文弱匹配完成：本集命中 ${n} 名出场角色` });
  }

  function openPick() {
    setPickIds([...onstageIds]);
    setPickOpen(true);
  }

  function togglePick(id: string) {
    setPickIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function savePick() {
    if (!projectId || !episodeId) return;
    writeOverride(projectId, episodeId, pickIds);
    setOverrideIds([...pickIds]);
    setPickOpen(false);
    toast({ tone: "ok", text: `已记住手动勾选：本集出场 ${pickIds.length} 名（仅存浏览器本地）` });
  }

  function clearPick() {
    if (!projectId || !episodeId) return;
    clearOverride(projectId, episodeId);
    setOverrideIds(null);
    setPickOpen(false);
    toast({ tone: "info", text: "已清除手动覆盖：回到正文弱匹配" });
  }

  /* ---- 跳转 ---- */

  function gotoStoryboard() {
    window.dispatchEvent(new CustomEvent("f2-goto", { detail: "storyboard" }));
    toast({ tone: "info", text: "已切到分镜页：镜头卡上也能出三视图/设参考图（两处入口等价）" });
  }

  /* ---- 抽屉开启：卡片 / 列表 / 徽章统一走这里 ---- */
  const openDrawer = (id: string, focus: "" | "anchor" | "casting") => {
    setOpenId(id);
    setDrawerFocus(focus);
  };

  return { clearPick, createChar, gotoStoryboard, openDrawer, openPick, previewVoice, recomputeOnstage, saveBio, savePick,
     saveVoice, togglePick,
  };
}

/** useCastingMiscActions 的对外类型。 */
export type CastingMiscActions = ReturnType<typeof useCastingMiscActions>;
