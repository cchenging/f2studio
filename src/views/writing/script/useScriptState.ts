/**
 * 剧本正文页 · 状态层：只持有 useState / useRef 与纯状态型副作用（暂停闸门 + 群聊暂停事件）。
 * 不含 api 调用、不含派生计算（见 useScriptData / useScriptDerived）。
 */
import { useEffect, useRef, useState } from "react";
import type { EpisodeStalenessReport, LlmScene, ProviderConfig, ScriptVersion, WorkingChange } from "../../../lib/api";
import type { ShotRebuildConfirm, StepKey, StepResult } from "../../../lib/pipeline";
import type { PipeRange } from "../../../lib/writing/shared";

export type ScriptBusy = LlmScene | "apply" | "save" | "";

export function useScriptState() {
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [providerId, setProviderId] = useState("");
  const [busy, setBusy] = useState<ScriptBusy>("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  const [epCount, setEpCount] = useState("12");
  const [outline, setOutline] = useState("");
  const [script, setScript] = useState("");
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  /** 剧集管理抽屉（对齐 aid 剧集管理页：剧集列表 + 角色/道具/场景速览都收在这里） */
  const [epMgrOpen, setEpMgrOpen] = useState(false);
  /** 批量执行卡收进顶部「批量处理」抽屉：默认收起，别让整块配置常年占屏 */
  const [pipeOpen, setPipeOpen] = useState(false);
  /** 本集大纲收成编辑器上方的可折叠条：默认收起，写正文时只看正文 */
  const [outlineOpen, setOutlineOpen] = useState(false);
  /** 正文视图：分场阅读（默认，PRD 页面 3）／原文编辑（直接改字） */
  const [scriptView, setScriptView] = useState<"scene" | "raw">("scene");

  /** 历史版本抽屉（对齐 aid 剧本页「历史版本」） */
  const [histOpen, setHistOpen] = useState(false);
  const [histItems, setHistItems] = useState<ScriptVersion[]>([]);
  const [histTotal, setHistTotal] = useState(0);
  const [histLoading, setHistLoading] = useState(false);
  /** 正在恢复 / 删除的那条版本 id（按行禁用，不锁整抽屉） */
  const [histBusyId, setHistBusyId] = useState("");
  /** 正在把当前内容手动存成一个版本 */
  const [histCreating, setHistCreating] = useState(false);

  const stopRef = useRef(false);
  const [pipeSteps, setPipeSteps] = useState<Record<StepKey, boolean>>({
    setting: false,
    plan: false,
    outline: true,
    script: true,
    costume: false,
    refimg: false,
    dress: true,
    shots: true,
    review: false,
    images: true,
    videos: false,
  });
  /** 显式「重做已完成步骤」：默认关（续跑语义：已有产物一律跳过、不覆盖） */
  const [pipeRedo, setPipeRedo] = useState(false);
  const [pipeRange, setPipeRange] = useState<PipeRange>("episode");
  const [pipeRunning, setPipeRunning] = useState(false);

  /** 暂停闸门：pauseRef 为真时，流水线在每个节点边界 await 住，恢复时放行 */
  const pauseRef = useRef(false);
  const resumeWaiters = useRef<(() => void)[]>([]);
  const [paused, setPausedState] = useState(false);
  /** 流水线在每个节点边界调用：paused 为真就 await 住，恢复时放行 */
  const waitWhile = async () => {
    if (!pauseRef.current) return;
    await new Promise<void>((res) => resumeWaiters.current.push(res));
  };
  const setPaused = (v: boolean) => {
    pauseRef.current = v;
    setPausedState(v);
    if (!v) {
      const waiters = resumeWaiters.current.splice(0);
      waiters.forEach((r) => r());
    }
  };

  // 群聊点「暂停/继续」时同步到这条流水线（跨组件用事件通信，避免把状态塞进 store）
  useEffect(() => {
    const onPause = (e: Event) => {
      const detail = String((e as CustomEvent).detail ?? "");
      setPausedState(detail === "pause");
    };
    window.addEventListener("f2-crew-pause", onPause);
    return () => window.removeEventListener("f2-crew-pause", onPause);
  }, []);

  const [pipeMsg, setPipeMsg] = useState("");
  const [pipeResults, setPipeResults] = useState<StepResult[]>([]);
  /** T4-1 脏标记：本集正文 / 大纲是否还跟上游一致（unknown ≠ 正常，绝不冒充一致） */
  const [health, setHealth] = useState<EpisodeStalenessReport | null>(null);
  /** AI 对当前集内容的未处理变更（可接受 / 回滚） */
  const [changes, setChanges] = useState<WorkingChange[]>([]);
  /** T0-3：流水线要重建分镜时弹出的差异确认（未确认前库内一行不动） */
  const [shotConfirm, setShotConfirm] = useState<ShotRebuildConfirm | null>(null);
  const shotConfirmResolve = useRef<((ok: boolean) => void) | null>(null);

  return {
    providers,
    setProviders,
    providerId,
    setProviderId,
    busy,
    setBusy,
    err,
    setErr,
    info,
    setInfo,
    epCount,
    setEpCount,
    outline,
    setOutline,
    script,
    setScript,
    dirty,
    setDirty,
    savedAt,
    setSavedAt,
    epMgrOpen,
    setEpMgrOpen,
    pipeOpen,
    setPipeOpen,
    outlineOpen,
    setOutlineOpen,
    scriptView,
    setScriptView,
    histOpen,
    setHistOpen,
    histItems,
    setHistItems,
    histTotal,
    setHistTotal,
    histLoading,
    setHistLoading,
    histBusyId,
    setHistBusyId,
    histCreating,
    setHistCreating,
    stopRef,
    pipeSteps,
    setPipeSteps,
    pipeRedo,
    setPipeRedo,
    pipeRange,
    setPipeRange,
    pipeRunning,
    setPipeRunning,
    pauseRef,
    resumeWaiters,
    paused,
    setPaused,
    waitWhile,
    pipeMsg,
    setPipeMsg,
    pipeResults,
    setPipeResults,
    health,
    setHealth,
    changes,
    setChanges,
    shotConfirm,
    setShotConfirm,
    shotConfirmResolve,
  };
}

export type ScriptState = ReturnType<typeof useScriptState>;