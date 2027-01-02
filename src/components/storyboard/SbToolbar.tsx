/** SbToolbar：分镜制作页顶部工具栏 —— 集数徽章 + 镜头统计 + 视图切换（导演拍摄表 / 故事板网格）+ 四主操作（AI 自动分镜 / + 加镜 / 批量生视频 / 去合成）+ 更多工具下拉。纯展示 + 回调，不直接调 api.* */
import { ChevronDown, Clapperboard, LayoutGrid, Loader2, MonitorPlay, Plus, Square, Table2, UserPlus, Wand2 } from "lucide-react";
import type { Episode, Shot } from "../../lib/api";
import { Badge, Button, SectionTitle } from "../ui";
import { cn, fmtDuration } from "../../lib/utils";
import { parseCharacterIds } from "../../lib/characterBinding";
import { ACTIONS, actionLabel } from "../../lib/actions";

export type SbView = "workbench" | "table" | "grid";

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
  unboundCount,
  onOpenRebind,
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
  /** 未绑定角色的镜头数 > 0 时显示「N 镜未关联」小徽章（点击触发回填弹窗） */
  unboundCount?: number;
  onOpenRebind?: () => void;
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

  const switchView = (v: SbView) => {
    onView(v);
    // 2026-12-28 用户拍板：工作台锁定一屏——通知 WorkspaceMain 关闭整页滚动（其余视图恢复）
    try {
      window.dispatchEvent(new CustomEvent("f2-sb-view", { detail: v }));
    } catch {
      /* 老 WebView 无 CustomEvent 也不影响功能 */
    }
  };

  return (
    <SectionTitle
      pageBand
      extra={
        <div className="flex flex-nowrap items-center gap-2 [&>*]:shrink-0">
          <Badge tone="accent" className="tabular-nums">
            {episode ? `第${Number(episode.index_no)}集` : "未选剧集"}
          </Badge>
          <span
            className="rounded bg-ink-850 px-2 py-1 text-micro leading-4 text-ink-400 tabular-nums"
            title={episode ? String(episode.title ?? "") : ""}
          >
            {count} 镜 · {fmtDuration(totalSec)} · 已出图 {withImg}/{count} · 已配音 {voiced}/{count}
          </span>
          {unboundCount && unboundCount > 0 ? (
            <button
              type="button"
              onClick={onOpenRebind}
              title="有镜头未绑定角色：点击按角色名回填关联"
              className="flex items-center gap-1 rounded-md border border-amber-800/60 bg-amber-950/40 px-2 py-1 text-micro leading-4 text-amber-300 transition-colors hover:border-amber-700 hover:bg-amber-950/70"
            >
              <UserPlus size={12} /> {unboundCount} 镜未关联
            </button>
          ) : null}

          <div className="flex items-center overflow-hidden rounded-md bg-ink-850">
            <button
              className={segBtn(view === "workbench")}
              onClick={() => switchView("workbench")}
              title="工作台：一镜一屏，左胶片导航 + 中预览操作 + 右信息分区（默认）"
            >
              <MonitorPlay size={13} /> <span className="whitespace-nowrap">工作台</span>
            </button>
            <button
              className={segBtn(view === "table")}
              onClick={() => switchView("table")}
              title="导演拍摄表：竖向卡片流，左视觉区 + 右导演控制区"
            >
              <Table2 size={13} /> <span className="whitespace-nowrap">拍摄表</span>
            </button>
            <button
              className={segBtn(view === "grid")}
              onClick={() => switchView("grid")}
              title="故事板网格：9:16 缩略图墙，看整集节奏与景别重复，点一格开抽屉"
            >
              <LayoutGrid size={13} /> <span className="whitespace-nowrap">网格</span>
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

          <details className="group relative">
            <summary className="flex h-9 list-none cursor-pointer items-center gap-1 rounded-md bg-ink-850 px-2 text-micro text-ink-400 hover:text-ink-200">
              <ChevronDown size={14} className="transition-transform group-open:rotate-180" /> 高级工具
            </summary>
            <div className="absolute right-0 top-full z-30 mt-1 flex max-h-[75vh] w-[420px] max-w-[420px] flex-col gap-2 overflow-y-auto rounded-md bg-ink-900 p-2 shadow-xl">
              {moreActions}
            </div>
          </details>

        </div>
      }
    />
  );
}
