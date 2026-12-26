import { ImageIcon, ListChecks, Loader2, Mic, ShieldCheck, Sparkles, UserRoundCheck } from "lucide-react";
import { Button, Select } from "../ui";
import { cn } from "../../lib/utils";
import { parseCharacterIds } from "../../lib/characterBinding";
import { OneTakeAction } from "./OneTakeAction";
import { ACTIONS, actionLabel } from "../../lib/actions";

/** 分镜页「更多工具」下拉内容（从 StoryboardView 外提）：体检 / 任务 / 生产向导 / 产物候选 / 本集重组 / 批量出图 / 批量配音。 */
export interface SbMoreActionsProps {
  shots: any;
  auditBad: any;
  audits: any;
  auditOk: any;
  setAuditNote: any;
  setAuditOpen: any;
  setTaskOpen: any;
  refreshTasks: any;
  activeTaskCount: any;
  submittedCount: any;
  openPlan: any;
  openAssetsPanel: any;
  epBuildTarget: any;
  setEpBuildTarget: any;
  epBuildOnly: any;
  setEpBuildOnly: any;
  epBuildBusy: any;
  pbBusy: any;
  runEpisodeBuild: any;
  batch: any;
  missingImg: any;
  isTauri: any;
  genAllImages: any;
  castMissing: any;
  gate: any;
  missingVoice: any;
  genAllVoices: any;
  episode: any;
  /** 复用分镜页既有的「按角色名回填关联」弹窗 */
  onRebind: any;
  /** 一键成片跑完要刷新镜头表 */
  onReload: any;
}

export function SbMoreActions(props: SbMoreActionsProps) {
  const {
    shots,
    auditBad,
    audits,
    auditOk,
    setAuditNote,
    setAuditOpen,
    setTaskOpen,
    refreshTasks,
    activeTaskCount,
    submittedCount,
    openPlan,
    openAssetsPanel,
    epBuildTarget,
    setEpBuildTarget,
    epBuildOnly,
    setEpBuildOnly,
    epBuildBusy,
    pbBusy,
    runEpisodeBuild,
    batch,
    missingImg,
    isTauri,
    genAllImages,
    castMissing,
    gate,
    missingVoice,
    genAllVoices,
    episode,
    onRebind,
    onReload,
  } = props;

  /**
   * 角色集合为空（或全部镜头都没绑 character_ids）时，门禁无从判定：
   * 不能显示「参考图已齐」，批量出图 / 批量生视频也必须禁用并指向回填入口。
   */
  const noCharacters =
    (shots?.length ?? 0) > 0 &&
    (shots as any[]).every((x) => parseCharacterIds(x?.character_ids).length === 0);

  return (
    <>
      {shots.length > 0 ? (
        <Button
          size="sm"
          variant="outline"
          className={cn("justify-start gap-1", auditBad.length === 0 ? "text-emerald-400/90" : "text-amber-400")}
          onClick={() => {
            setAuditNote("");
            setAuditOpen(true);
          }}
          title={auditBad.length === 0 ? "全部镜头的提示词体检通过" : "只检查不改写：点开看哪些镜头的提示词不合格，需要重写用下方「本集重组提示词」"}
        >
          <ShieldCheck size={13} /> {ACTIONS.auditPrompt.label} {auditOk}/{audits.length}
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="justify-start gap-1"
        onClick={() => {
          // 入口统一到任务页：本页不再为同一份数据再开一个弹窗
          window.dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" }));
        }}
        title={`${ACTIONS.tasks.label}：跳转到任务页看全部进度、失败原因与重试（本页不再弹窗，避免同一件事两处入口）`}
      >
        {activeTaskCount > 0 ? <Loader2 size={14} className="animate-spin" /> : <ListChecks size={14} />} {ACTIONS.tasks.label}
        {activeTaskCount > 0 ? ` ${activeTaskCount}` : submittedCount > 0 ? ` ${submittedCount}…` : ""}
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="justify-start gap-1"
        disabled={!episode || shots.length === 0}
        onClick={() => openPlan()}
        title={`${ACTIONS.producePlan.label}：状态总览 / 按步骤待办 / 合成前检查。这里只诊断不开跑——需要成片请用工具栏「一键成片」（可中途停止）`}
      >
        <ListChecks size={14} /> {ACTIONS.producePlan.label}
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="justify-start gap-1"
        disabled={shots.length === 0}
        onClick={() => void openAssetsPanel()}
        title={shots.length === 0 ? "本集还没有镜头" : "查看本集所有镜头的候选产物，并把其中一个设为当前采用"}
      >
        <ImageIcon size={14} /> 产物候选
      </Button>
      <div className="flex flex-wrap items-center gap-1 rounded-md bg-ink-950/60 p-1">
        <Select
          className="h-7 w-auto px-1 text-micro"
          value={epBuildTarget}
          onChange={(e) => setEpBuildTarget(e.target.value as "image" | "video")}
          title="要重组哪一路提示词（出图 110-190 字 / 生视频 60-120 字）"
        >
          <option value="image">{ACTIONS.genImage.label}</option>
          <option value="video">{ACTIONS.genVideo.label}</option>
        </Select>
        <Select
          className="h-7 w-auto px-1 text-micro"
          value={epBuildOnly}
          onChange={(e) => setEpBuildOnly(e.target.value as "missing" | "all" | "stale")}
          title="范围：只补空提示词的镜头 / 只重装快照过期的镜头 / 全部重装"
        >
          <option value="missing">只补空的</option>
          <option value="stale">只重装过期的</option>
          <option value="all">全部重装</option>
        </Select>
        <Button
          size="sm"
          variant="ghost"
          disabled={!episode || shots.length === 0 || epBuildBusy || pbBusy !== ""}
          onClick={() => void runEpisodeBuild()}
          title="按七段结构给本集镜头重组提示词：只写自动稿，手改稿（prompt_auto=0）一律跳过"
        >
          {epBuildBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} {ACTIONS.fillPrompt.label}
        </Button>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="justify-start gap-1"
        disabled={!!batch || missingImg === 0 || !isTauri() || noCharacters}
        onClick={() => void genAllImages()}
        title={
          !isTauri()
            ? "浏览器预览模式无法调用出图通道，请在桌面版操作"
            : noCharacters
              ? "本集镜头还没绑定角色：先按角色名回填关联"
              : missingImg === 0
                ? "本集所有镜头都已有静帧，无需再出图"
                : `批量提交出图任务：给 ${missingImg} 个缺静帧的镜头各提交一个出图任务（不阻塞界面）`
        }
      >
        {batch ? <Loader2 size={14} className="animate-spin" /> : <ImageIcon size={14} />}
        {`${ACTIONS.genImage.label}${missingImg ? ` (${missingImg})` : ""}`}
      </Button>
      {noCharacters ? (
        <span className="flex flex-wrap items-center gap-1 text-micro text-amber-300">
          <span>角色未绑定：参考图 / 提示词都无从判定</span>
          <button
            type="button"
            className="f2-focus rounded border border-amber-900/70 bg-amber-950/25 px-2 py-0.5 text-micro text-amber-200 hover:border-amber-700"
            title="兜底用：AI 自动分镜时已按剧本人名自动绑定；这里只给老镜头补空绑定（已有的不动）"
            onClick={() => onRebind?.()}
          >
            <UserRoundCheck size={12} strokeWidth={1.5} className="mr-1 inline" />
            按角色名回填关联
          </button>
        </span>
      ) : castMissing.length > 0 ? (
        <button
          type="button"
          className="f2-focus flex items-center gap-1 rounded border border-amber-900/70 bg-amber-950/25 px-2 py-1 text-micro text-amber-300 hover:border-amber-700"
          title={`${castMissing.length} 个角色还没采用参考图（${castMissing
            .map((c: any) => c.name || c.id)
            .slice(0, 6)
            .join("、")}）：现在出图会标「图为草案」且不进合成。判定依据 casting_ref 或照片表 adopted=1。`}
          onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "assets" }))}
        >
          去角色与场景 ({castMissing.length})
        </button>
      ) : gate ? (
        <span
          className="text-micro text-emerald-400/80"
          title="本集镜头已绑定角色，且这些角色都已采用参考图，可以放心批量出图"
        >
          参考图已齐
        </span>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="justify-start gap-1"
        disabled={!isTauri() || missingVoice === shots.length}
        onClick={() => void genAllVoices()}
        title={
          !isTauri()
            ? "浏览器预览模式无法调用配音通道，请在桌面版操作"
            : missingVoice === 0
              ? "本集所有有台词的镜头都已有配音"
              : `全部配本集音：给 ${missingVoice} 个有台词但缺音色的镜头配音（已有配音的不覆盖）`
        }
      >
        <Mic size={14} />
        {`${ACTIONS.genVoice.label}${missingVoice ? ` (${missingVoice})` : ""}`}
      </Button>
      {/* 一键成片：分镜 → 回填 → 出图 → 生视频（编排在 lib/oneTake.ts） */}
      <OneTakeAction episode={episode} shots={shots} isTauri={!!isTauri} onReload={onReload} />
    </>
  );
}
