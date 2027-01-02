/**
 * 角色与场景 · 其余动作
 *
 * 新建角色、角色信息卡保存、角色设计分段提示词生成、图片生成设置与参考图管理、
 * 配音音色保存/试听、出场名单覆盖、跳转与抽屉开启。
 */
import type { CastingState } from "./useCastingState";
import type { CastingDerived } from "./useCastingDerived";
import type { CastingSheetActions } from "./useCastingSheetActions";
import { api, type Character } from "../../lib/api";
import { cardToCharacterPatch, serializeCharacterCard } from "./characterCard";
import {
  DEFAULT_NEGATIVE_PROMPT,
  buildCharacterDesignPrompt,
  detailCellsOf,
  templateOf,
  type DesignContextKey,
} from "./characterDesign";
import { MAX_REFERENCE_IMAGES, writeGenSettings, type CharacterGenSettings } from "./imageSettings";
import { adoptedOf, clearOverride, errText, writeOverride } from "./shared";
import { lookFromCharacter } from "../../lib/look";
import { pickImageFile } from "../../lib/pickFile";
import { confirmAction, toast } from "../../components/ui";

export function useCastingMiscActions(
  s: CastingState,
  d: CastingDerived,
  persistSheet: CastingSheetActions["persistSheet"],
) {
  const { anchorDirty, designBusy, designCustomReq, designInclude, episode, episodeId, genSettings, hasScript, load,
     openId, pickIds, project, projectId, rows, setAnchor, setDesignBusy, setDrawerFocus, setDraftAnchor, setGenSettings, setOpenId,
     setOverrideIds, setPickIds, setPickOpen, setRefPickerOpen, setSheetBusy, setVoiceBusy, setVoiceEmotion,
     setVoiceMsg, setVoiceName, setVoiceRate, shotTexts, views, voiceEmotion, voiceName, voicePitch, voiceRate,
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
      toast({ tone: "ok", text: "已创建角色：在抽屉里编辑角色信息与提示词" });
    } catch (e) {
      toast({ tone: "err", text: `创建失败：${errText(e)}` });
    }
  }

  /** 单份社区角色卡落库：解析「字段名：值」，同步 character 列与 look_json；不写 sheet_prompt（唯一锚点由提示词区维护） */
  async function saveCharacterCard(text: string) {
    if (!current) return;
    const patch = cardToCharacterPatch(text, current);
    if (!patch.name) {
      toast({ tone: "warn", text: "角色卡「姓名」不能为空" });
      return;
    }
    setSheetBusy(true);
    try {
      await api.upsertTracked<Character>(`character:${current.id}:bio`, "character", {
        id: current.id,
        project_id: projectId,
        ...patch,
      } as Partial<Character>);
      await load();
      toast({ tone: "ok", text: "角色信息已保存" });
      window.dispatchEvent(
        new CustomEvent("f2-crew-note", { detail: { text: `角色信息已保存：${patch.name}`, at: new Date().toISOString() } }),
      );
    } catch (e) {
      toast({ tone: "err", text: `角色信息保存失败：${errText(e)}` });
    } finally {
      setSheetBusy(false);
    }
  }

  /* ---- 图片生成设置：按角色记忆，不落 character 表新列 ---- */
  function updateGenSettings(patch: Partial<CharacterGenSettings>) {
    if (!current) return;
    const next: CharacterGenSettings = {
      ...genSettings,
      ...patch,
      refPaths: (patch.refPaths ?? genSettings.refPaths).slice(0, MAX_REFERENCE_IMAGES),
    };
    setGenSettings(next);
    writeGenSettings(String(current.id), next);
  }

  function addRefPath(path: string) {
    const p = String(path ?? "").trim();
    if (!p || !current) return;
    if (genSettings.refPaths.includes(p)) {
      toast({ tone: "info", text: "这张参考图已在列表里" });
      return;
    }
    if (genSettings.refPaths.length >= MAX_REFERENCE_IMAGES) {
      toast({ tone: "warn", text: `参考图最多 ${MAX_REFERENCE_IMAGES} 张，先删一张再加` });
      return;
    }
    updateGenSettings({ refPaths: [...genSettings.refPaths, p] });
  }

  function removeRefPath(path: string) {
    updateGenSettings({ refPaths: genSettings.refPaths.filter((x) => x !== path) });
  }

  /** 本地上传参考图：走既有 pose_ref_import 拷进工程 assets 目录，再进参考图列表 */
  async function uploadRefImage() {
    if (!current) return;
    const path = await pickImageFile("选择参考图");
    if (!path) return;
    try {
      const r = await api.poseRefImport(path);
      addRefPath(String(r.path ?? path));
      toast({ tone: "ok", text: "参考图已导入并加入生成列表" });
    } catch (e) {
      toast({ tone: "err", text: `参考图导入失败：${errText(e)}` });
    }
  }

  /**
   * 点击「生成提示词」：按所选内置「角色设计」模板生成分段提示词（不自动落库，点保存才生效）。
   * 输入增强＝项目题材/画风/世界观 + 9 行角色信息 + 已采用参考图 + 相关分镜 + 自定义要求 + 带入复选。
   * 浏览器预览或模型失败时用纯函数模板兜底，但仍产出真实分段结构。
   */
  async function generateDesignPrompt() {
    if (!current || designBusy) return;
    const tpl = templateOf(genSettings.templateId);
    const cardText = serializeCharacterCard(current);
    const look = lookFromCharacter(current);
    const cells = detailCellsOf(
      `${cardText}\n${look?.top ?? ""}\n${look?.extras ?? ""}\n${designCustomReq}`,
      tpl.lang,
    );
    const name = String(current.name ?? "").trim();
    const shotRefs = name ? shotTexts.filter((t) => t.includes(name)).slice(0, 12).join("\n") : "";
    const ctx = (k: DesignContextKey) => {
      if (!designInclude[k]) return "";
      if (k === "topic") return String(project?.topic ?? "").trim();
      if (k === "outline") return String(episode?.outline ?? "").trim();
      if (k === "script") return String(episode?.script ?? "").trim();
      return shotTexts.slice(0, 12).join("\n");
    };
    const inputs: Record<string, unknown> = {
      template_name: tpl.name,
      template_short_name: tpl.shortName,
      lang: tpl.lang,
      with_detail: tpl.withDetail ? "1" : "0",
      with_bio: tpl.withBio ? "1" : "0",
      character_card: cardText,
      genre: String(project?.genre ?? ""),
      style: String(project?.style_prompt ?? ""),
      world: String(project?.world ?? ""),
      adopted_ref: adoptedOf(current),
      shot_refs: shotRefs,
      custom_req: designCustomReq.trim(),
      detail_cells_hint: cells.map((c) => c.title).join(" / "),
      negative_prompt: genSettings.negativePrompt || DEFAULT_NEGATIVE_PROMPT,
      topic: ctx("topic"),
      outline: ctx("outline"),
      script: ctx("script"),
      storyboard: ctx("storyboard"),
    };
    const fallback = buildCharacterDesignPrompt({
      templateId: tpl.id,
      characterCard: cardText,
      look,
      genre: String(project?.genre ?? ""),
      style: String(project?.style_prompt ?? ""),
      world: String(project?.world ?? ""),
      adoptedRef: adoptedOf(current),
      shotRefs,
      customReq: designCustomReq.trim(),
      include: designInclude,
      topic: inputs.topic as string,
      outline: inputs.outline as string,
      script: inputs.script as string,
      storyboard: inputs.storyboard as string,
      detailCells: cells,
    });
    setDesignBusy(true);
    try {
      const r = await api.generate("character_design", inputs);
      const isMock = r.provider === "browser-preview" || r.model === "mock";
      const modelText = String(r.character_design?.prompt ?? "").trim();
      const neg = String(r.character_design?.negative_prompt ?? "").trim();
      const used = !isMock && modelText ? modelText : fallback;
      setDraftAnchor(used);
      if (!genSettings.negativePrompt.trim() && neg) updateGenSettings({ negativePrompt: neg });
      // §3.77：生成成功即真实落库，不必再猜要不要点保存
      try {
        await persistSheet(current, used.trim(), views);
        setAnchor(used.trim());
        await load();
      } catch (e) {
        toast({ tone: "err", text: `生成提示词自动保存失败：${errText(e)}，请点「保存提示词」重试` });
      }
      const cellN = Math.min(6, Math.max(4, r.character_design?.detail_cells?.length || cells.length));
      toast({
        tone: !isMock && modelText ? "ok" : "warn",
        text: `已按「${tpl.name}」生成并保存分段提示词${tpl.withDetail ? `（局部细节 ${cellN} 格）` : ""}${isMock ? "（预览模式用内置模板）" : ""}`,
      });
    } catch (e) {
      setDraftAnchor(fallback);
      try {
        await persistSheet(current, fallback.trim(), views);
        setAnchor(fallback.trim());
        await load();
      } catch (saveErr) {
        toast({ tone: "err", text: `兜底提示词自动保存失败：${errText(saveErr)}，请点「保存提示词」重试` });
      }
      toast({ tone: "warn", text: `模型生成失败，已用内置模板兜底并保存：${errText(e)}` });
    } finally {
      setDesignBusy(false);
    }
  }

  /* ---- 配音·音色 ---- */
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

  /* ---- 抽屉开启：卡片 / 列表 / 徽章统一走这里；未保存提示词先拦，避免生成后丢内容 ---- */
  const openDrawer = async (id: string, focus: "" | "anchor" | "casting") => {
    if (anchorDirty && id !== openId) {
      const go = await confirmAction({
        title: "生成的提示词还没保存",
        desc: "当前提示词有未保存改动，切换或关闭角色会丢失。要放弃未保存内容吗？",
        confirmText: "放弃并继续",
        danger: true,
      });
      if (!go) return;
    }
    setOpenId(id);
    setDrawerFocus(focus);
  };

  return {
    addRefPath, clearPick, createChar, generateDesignPrompt, gotoStoryboard, openDrawer, openPick,
    previewVoice, recomputeOnstage, removeRefPath, saveCharacterCard, savePick, saveVoice, togglePick,
    updateGenSettings, uploadRefImage,
  };
}

/** useCastingMiscActions 的对外类型。 */
export type CastingMiscActions = ReturnType<typeof useCastingMiscActions>;
