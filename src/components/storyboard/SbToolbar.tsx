/** SbToolbar：分镜制作页顶部工具栏 —— 集数徽章 + 镜头统计 + 视图切换（导演拍摄表 / 故事板网格）+ 四主操作（AI 自动分镜 / + 加镜 / 批量生视频 / 去合成）+ 更多工具下拉。纯展示 + 回调，不直接调 api.* */
import {Video,  ChevronDown, Clapperboard, GalleryHorizontalEnd, Keyboard, LayoutGrid, Loader2, Plus, Square, Table2, Wand2 } from "lucide-react";
import type { Episode, Shot } from "../../lib/api";
import { Badge, Button, SectionTitle } from "../ui";
import { cn, fmtDuration } from "../../lib/utils";
import { parseCharacterIds } from "../../lib/characterBinding";
import { ACTIONS, actionLabel } from "../../lib/actions";

export type SbView = "table" | "grid";

export function SbToolbar({
  episode,
  shots,
  view,
  onView,
  canAutoSplit = false,
  onAutoSplit,
  splitBusy = false,
  splitNote = "",
  onAddShot,
  onBatchVideo,
  batchBusy = false,
  batchNote = "",
  videoPending = 0,
  onGoReview,
  onGotoVideos,
  onOpenShortcuts,
  moreActions,
}: {
  episode: Episode | null;
  shots: Shot[];
  view: SbView;
  onView: (v: SbView) => void;
  /** 剧本正文是否已保存：空正文时 AI 自动分镜置灰 */
  canAutoSplit?: boolean;
  onAutoSplit: () => void;
  splitBusy?: boolean;
  splitNote?: string;
  onAddShot: () => void;
  /** 未接入时按钮置灰（批量生视频串行队列单独实现） */
  onBatchVideo?: () => void;
  batchBusy?: boolean;
  batchNote?: string;
  /** 有图无视频的镜数：0 时批量生视频置灰 */
  videoPending?: number;
  onGoReview: () => void;
  /** 跳到「视频队列」（原 shoot 页）；入口统一到分镜制作 */
  onGotoVideos?: () => void;
  /** G-13：打开分镜页快捷键帮助（也可直接按 ?） */
  onOpenShortcuts?: () => void;
  /** 更多工具面板内容：现有入口原样搬入，点击逻辑仍由 StoryboardView 承担 */
  moreActions?: React.ReactNode;
}) {
  const count = shots.length;
  const totalSec = shots.reduce((a, s) => a + Number(s.duration_sec ?? 0), 0);
  /** 全部镜头都没绑角色：参考图 / 提示词无从判定，批量生视频必须禁用 */
  const noCharacters =
    count > 0 && shots.every((x) => parseCharacterIds((x as { character_ids?: unknown }).character_ids).length === 0);
  const withImg = shots.filter((s) => String(s.image_path ?? "").trim() !== "").length;
  const voiced = shots.filter((s) => String(s.audio_path ?? "").trim() !== "").length;

  const segBtn = (active: boolean) =>
    cn(
      "f2-focus flex h-7 shrink-0 items-center gap-1 px-2 text-micro",
      active ? "bg-ink-800 text-ink-100" : "text-ink-500 hover:text-ink-200",
    );

  return (
    <SectionTitle
      band
      extra={
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="accent" className="tabular-nums">
            {episode ? `第${Number(episode.index_no)}集` : "未选剧集"}
          </Badge>
          <span
            className="rounded bg-ink-850 px-2 py-1 text-micro leading-4 text-ink-400 tabular-nums"
            title={episode ? String(episode.title ?? "") : ""}
          >
            {count} 镜 · {fmtDuration(totalSec)} · 已出图 {withImg}/{count} · 已配音 {voiced}/{count}
          </span>

          <div className="flex items-center overflow-hidden rounded-md bg-ink-850">
            <button
              className={segBtn(view === "table")}
              onClick={() => onView("table")}
              title="导演拍摄表：竖向卡片流，左视觉区 + 右导演控制区"
            >
              <Table2 size={13} /> <span className="whitespace-nowrap">导演拍摄表</span>
            </button>
            <button
              className={segBtn(view === "grid")}
              onClick={() => onView("grid")}
              title="故事板网格：9:16 缩略图墙，看整集节奏与景别重复，点一格开抽屉"
            >
              <LayoutGrid size={13} /> <span className="whitespace-nowrap">故事板网格</span>
            </button>
            {/* 视频队列原本是独立的「生成视频」页；入口统一到分镜制作，导航不再占两格 */}
            <button
              className={segBtn(false)}
              onClick={() => onGotoVideos?.()}
              title="视频队列：批量生视频、看进度、重试失败、取消任务（原「生成视频」页）"
            >
              <Video size={13} /> <span className="whitespace-nowrap">视频队列</span>
            </button>
          </div>

          <Button
            variant="primary"
            disabled={splitBusy || !episode || !canAutoSplit}
            onClick={onAutoSplit}
            title={
              !canAutoSplit
                ? "本集还没有已保存的剧本正文：先去「剧本」生成并保存正文"
                : `${ACTIONS.autoShot.label}：按已保存正文拆镜，并为每镜写出图与生视频提示词（失败回落本地规则）`
            }
          >
            {splitBusy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}{" "}
            {splitBusy ? splitNote || "分镜中…" : ACTIONS.autoShot.label}
          </Button>

          <Button onClick={onAddShot} title="手动加一镜：默认排在最后一镜之后">
            <Plus size={14} /> 加镜
          </Button>

          {batchBusy && batchNote ? (
            <span className="shrink-0 text-micro leading-4 text-ink-400 tabular-nums" title="批量生视频进度">
              {batchNote}
            </span>
          ) : null}
          <Button
            variant={batchBusy ? "danger" : "outline"}
            disabled={!onBatchVideo || (!batchBusy && videoPending === 0)}
            onClick={() => onBatchVideo?.()}
            title={
              !onBatchVideo
                ? "批量生视频：串行队列，未接入时置灰"
                : noCharacters
                  ? "本集镜头还没绑定角色：先按角色名回填关联"
                : batchBusy
                  ? `正在串行生视频${batchNote ? `（${batchNote}）` : ""}：点这里停止后续排队，已在跑的那一镜会跑完`
                  : videoPending === 0
                    ? "所有镜头都已有视频，无需批量生视频"
                    : `批量生视频：只处理还没有视频的 ${videoPending} 镜（参考来自角色/场景/道具资产），串行执行，失败镜不重试`
            }
          >
            {batchBusy ? <Square size={14} /> : <Clapperboard size={14} />}{" "}
            {batchBusy ? "停止" : ACTIONS.genVideo.label}
          </Button>

          <Button onClick={onGoReview} title="去合成：跳到合成出片页">
            <GalleryHorizontalEnd size={14} /> 去合成
          </Button>

          <details className="group relative">
            <summary className="flex h-9 list-none cursor-pointer items-center gap-1 rounded-md bg-ink-850 px-2 text-micro text-ink-400 hover:text-ink-200">
              <ChevronDown size={14} className="transition-transform group-open:rotate-180" /> 更多工具
            </summary>
            <div className="absolute right-0 top-full z-30 mt-1 flex max-h-[75vh] w-[420px] max-w-[420px] flex-col gap-2 overflow-y-auto rounded-md bg-ink-900 p-2 shadow-xl">
              {moreActions}
            </div>
          </details>

          {/* G-13 快捷键帮助入口：与 ? 键同源，镜头级高频操作不看鼠标也能查 */}
          <button
            type="button"
            className="f2-focus flex h-9 shrink-0 items-center gap-1 rounded-md bg-ink-850 px-2 text-micro text-ink-400 hover:text-ink-200"
            onClick={() => onOpenShortcuts?.()}
            title="镜头快捷键：J / K 切镜 · 1–4 采用候选 · Space 预览 · D 标草案 · ? 打开本帮助（输入框内不触发）"
            aria-label="快捷键帮助"
          >
            <Keyboard size={14} /> <span className="whitespace-nowrap">快捷键 ?</span>
          </button>
        </div>
      }
    />
  );
}