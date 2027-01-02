/**
 * 角色与场景 · 状态与数据加载
 *
 * P3 拆分：只做代码移动。状态声明、列表/门禁/覆盖名单/深链承接的副作用集中在这里，
 * 派生值与 handler 分别见 useCastingDerived / useCastingDraft / useCasting*Actions。
 */
import { FOCUS_KEY, errText, readOverride, type CastRow, type ChipKey } from "./shared";
import { defaultGenSettings, type CharacterGenSettings } from "./imageSettings";
import { generatePrompt, loadedPrompt, promptDirtyOf, savedPrompt, type PromptDraftState } from "./promptDraft";
import type { DesignContextKey } from "./characterDesign";
import { api, type AssetView, type Character, type EpisodeAssetReadiness, type Shot } from "../../lib/api";
import { confirmAction, toast } from "../../components/ui";
import { useApp } from "../../store";
import { useCallback, useEffect, useRef, useState } from "react";
import { useJobRefresh } from "../../lib/useJobRefresh";
import type { LightboxItem } from "../../components/ui";

export function useCastingState() {

  const { projectId, project, episodes, episode, episodeId, setEpisodeId } = useApp();

  const [rows, setRows] = useState<CastRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [chip, setChip] = useState<ChipKey>("all");
  const [mode, setMode] = useState<"wall" | "list">("wall");
  /** 角色与场景的三个子页：角色 / 场景 / 道具 */
  const [assetTab, setAssetTab] = useState<"character" | "location" | "prop">("character");

  /* ---- 抽屉 ---- */
  const [openId, setOpenId] = useState("");
  const [drawerFocus, setDrawerFocus] = useState<"" | "anchor" | "casting">("");
  /** anchor＝编辑器当前值，savedAnchor＝已落库基准；生成提示词只改 anchor，保持 dirty 可保存 */
  const [promptDraft, setPromptDraft] = useState<PromptDraftState>(loadedPrompt(""));
  const anchor = promptDraft.anchor;
  const savedAnchor = promptDraft.savedAnchor;
  const anchorDirty = promptDirtyOf(promptDraft);
  const setAnchor = (v: string) => setPromptDraft((prev) => savedPrompt(prev, v));
  const setDraftAnchor = (v: string) => setPromptDraft((prev) => generatePrompt(prev, v));
  const [views, setViews] = useState<AssetView[]>([]);
  const [viewsModal, setViewsModal] = useState(false);
  /** 项目设定弹窗（世界观 / 人物 / 道具 / 场景）：2026-12-16 从「项目配置 · ② 设定」搬来 */
  const [settingOpen, setSettingOpen] = useState(false);

  /* ---- 数据 ---- */
  const [gate, setGate] = useState<EpisodeAssetReadiness | null>(null);
  const [shotTexts, setShotTexts] = useState<string[]>([]);
  const [overrideIds, setOverrideIds] = useState<string[] | null>(null);
  /* ---- 忙碌态 ---- */
  const [castingBusy, setCastingBusy] = useState(false);
  const [castingProg, setCastingProg] = useState("");
  const [refBusy, setRefBusy] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [viewBusy, setViewBusy] = useState("");
  const [sheetBusy, setSheetBusy] = useState(false);
  const [designBusy, setDesignBusy] = useState(false);

  /* ---- 角色页图片生成设置（模型/参考图/比例/质量/负向，按角色记忆）---- */
  const [genSettings, setGenSettings] = useState<CharacterGenSettings>(defaultGenSettings);
  const [designCustomReq, setDesignCustomReq] = useState("");
  // §3.77：选题/大纲/剧本/分镜默认全选，只作生成提示词时的参考输入
  const [designInclude, setDesignInclude] = useState<Record<DesignContextKey, boolean>>({
    topic: true, outline: true, script: true, storyboard: true,
  });
  const [refLibrary, setRefLibrary] = useState<{ path: string; label: string }[]>([]);
  const [refPickerOpen, setRefPickerOpen] = useState(false);

  /* ---- 配音·音色 ---- */
  const [voiceName, setVoiceName] = useState("");
  const [voiceRate, setVoiceRate] = useState("1");
  const [voiceEmotion, setVoiceEmotion] = useState("");
  const [voicePitch, setVoicePitch] = useState("0");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceMsg, setVoiceMsg] = useState("");

  /* ---- 浮层 ---- */
  const [pickOpen, setPickOpen] = useState(false);
  const [pickIds, setPickIds] = useState<string[]>([]);
  const [zoom, setZoom] = useState<{ items: LightboxItem[]; index: number } | null>(null);

  /* ---- 数据加载 ---- */

  const load = useCallback(async () => {
    if (!projectId) {
      setRows([]);
      return;
    }
    const list = (await api.assetList<Character>("character", projectId)).filter(
      (c) => !String((c as { deleted_at?: string }).deleted_at ?? "").trim(),
    );
    list.sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? ""), "zh"));
    setRows(list);
  }, [projectId]);

  useEffect(() => {
    void load()
      .catch(() => setRows([]))
      .finally(() => setLoaded(true));
  }, [load]);

  // 任务一落库就重取角色列表：批量出图期间逐张刷新，不用等整批跑完
  useJobRefresh(load);

  /**
   * 删除角色（软删）：先统计本集有多少镜头绑定了它，确认后只写 deleted_at。
   * 不删行、不删磁盘参考图——镜头的 character_ids 保留原 id，用户重绑时自然覆盖。
   */
  const removeCharacter = useCallback(
    async (id: string, name: string) => {
      const cid = String(id ?? "").trim();
      if (!cid) return;
      let bound: number[] = [];
      try {
        const rows = await api.list<Shot>("shot", "episode_id", String(episode?.id ?? ""));
        bound = rows
          .filter((s) => !String(s.deleted_at ?? "").trim() && String(s.character_ids ?? "").includes(cid))
          .map((s) => Number(s.index_no))
          .filter((n) => Number.isFinite(n));
      } catch {
        bound = [];
      }
      const ok = await confirmAction({
        title: `删除角色「${name}」？`,
        desc:
          bound.length > 0
            ? `本集有 ${bound.length} 个镜头绑定了它（第 ${bound.slice(0, 8).join("、")} 镜${bound.length > 8 ? " 等" : ""}）。删除后这些镜头会失去该角色参考，需要重新绑定。参考图仍保留在磁盘。`
            : "删除后不再出现在角色列表与镜头绑定列表里；参考图仍保留在磁盘，可重新建同名角色后复用。",
        confirmText: "删除",
        danger: true,
      });
      if (!ok) return;
      try {
        await api.upsert<Character>("character", {
          id: cid,
          deleted_at: new Date().toISOString(),
        } as Partial<Character>);
        setOpenId("");
        await load();
        toast({ tone: "ok", text: `已删除角色「${name}」` });
      } catch (e) {
        toast({ tone: "err", text: `删除失败：${errText(e)}` });
      }
    },
    [episode?.id, load, setOpenId],
  );

  /* 本集正文（弱匹配唯一依据；没有正文就退化为全项目视图，绝不锁编辑） */
  const scriptText = String(episode?.script ?? "");
  const hasScript = scriptText.trim().length > 0;

  /* 分镜镜头文本：只用于补齐提示词时的 shot_refs 上下文 */
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!episode) {
        setShotTexts([]);
        return;
      }
      try {
        const shots = await api.list<Shot>("shot", "episode_id", episode.id);
        if (alive) setShotTexts(shots.map((s) => `镜头${s.index_no}：${s.description ?? ""} ${s.dialogue ? `台词「${s.dialogue}」` : ""}`));
      } catch {
        if (alive) setShotTexts([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [episode?.id]);

  /* 分镜门禁快照：只做展示参照（本集门禁 N/M 与未就绪名单），不锁任何编辑 */
  useEffect(() => {
    let alive = true;
    if (!episodeId) {
      setGate(null);
      return;
    }
    api
      .episodeAssetReadiness(episodeId)
      .then((r) => {
        if (alive) setGate(r);
      })
      .catch(() => {
        if (alive) setGate(null);
      });
    return () => {
      alive = false;
    };
  }, [episodeId, rows]);

  /* 手动勾选覆盖名单：切项目/切集时重读 */
  useEffect(() => {
    setOverrideIds(projectId && episodeId ? readOverride(projectId, episodeId) : null);
  }, [projectId, episodeId]);

  /* ---- 深链承接：f2studio.assetFocus → 选中并展开抽屉，用后清除（本页不写该键） ---- */
  const focusConsumed = useRef(false);
  useEffect(() => {
    if (focusConsumed.current || !loaded) return;
    focusConsumed.current = true;
    let key = "";
    try {
      key = String(sessionStorage.getItem(FOCUS_KEY) ?? "");
      sessionStorage.removeItem(FOCUS_KEY);
    } catch {
      key = "";
    }
    const id = key.trim();
    if (!id) return;
    if (rows.some((r) => String(r.id) === id)) setOpenId(id);
    else toast({ tone: "warn", text: "跳转指定的角色不存在（可能已删除）" });
  }, [loaded, rows]);

  return { anchor, anchorDirty, assetTab, castingBusy, castingProg, chip, designBusy, designCustomReq, designInclude,
     drawerFocus, episode, episodeId, genSettings, removeCharacter,
     episodes, gate, hasScript, keyword, load, loaded, mode, openId,
     overrideIds, pickIds, pickOpen, planBusy, project, projectId, refBusy, refLibrary, refPickerOpen,
     rows, savedAnchor, scriptText, setAnchor, setAssetTab, setCastingBusy, setCastingProg, setDraftAnchor,
     setChip, setDesignBusy, setDesignCustomReq, setDesignInclude, setDrawerFocus, setEpisodeId, setGate,
     setGenSettings, setKeyword, setLoaded, setMode, setOpenId, setOverrideIds,
     setPickIds, setPickOpen, setPlanBusy, setRefBusy, setRefLibrary, setRefPickerOpen, setRows, setSettingOpen,
     setSheetBusy, setShotTexts, setViewBusy, setViews, setViewsModal, setVoiceBusy, setVoiceEmotion,
     setVoiceMsg, setVoiceName, setVoicePitch, setVoiceRate, setZoom, settingOpen, sheetBusy, shotTexts,
     viewBusy, views, viewsModal, voiceBusy, voiceEmotion, voiceMsg, voiceName, voicePitch, voiceRate, zoom,
  };
}

/** 状态与数据加载的对外类型。 */
export type CastingState = ReturnType<typeof useCastingState>;
