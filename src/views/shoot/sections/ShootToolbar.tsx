/**
 * 分镜制作页 · 区块 1 · 通道预告与批量入口（P3 拆分：只做代码移动）
 *
 * 纯展示，props 进 props 出，无 api 调用。
 */
import {
  Clapperboard,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Mic,
  RefreshCw,
} from "lucide-react";
import { Button, SectionTitle } from "../../../components/ui";
import { SubmitForecast } from "../../../components/SubmitForecast";
import { ACTIONS, actionLabel } from "../../../lib/actions";
import type { ShootData } from "../useShootData";
import type { ShootActions } from "../useShootActions";
import type { ShootDerived } from "../useShootDerived";

type Props = Pick<ShootData, 
    "activeCount"
    | "load"
    | "loading"
    | "refreshTasks"
    | "setTaskOpen"
  > &
  Pick<ShootActions, "genAllImages" | "genAllVideos" | "genAllVoices"> &
  Pick<ShootDerived, 
    "busyVideos"
    | "pendingImages"
    | "pendingVideos"
    | "shotCount"
    | "videoDisabledReason"
  > & {
    /** PRD 7.5：出图主入口在分镜页；工具栏「一键出图」改跳转兜底（不传则退回旧批量行为） */
    onGotoImage?: () => void;
  };

export function ShootToolbar(p: Props) {
  const { activeCount, load, loading, refreshTasks, setTaskOpen, genAllImages, genAllVideos, genAllVoices, busyVideos, pendingImages, pendingVideos, shotCount, videoDisabledReason, onGotoImage } = p;

  return (
    <>
      <SectionTitle
        band
        extra={
          <span className="flex flex-wrap items-center gap-2">
            <SubmitForecast kind="image" tasks={pendingImages || shotCount} unit="镜" />
            <SubmitForecast kind="video" tasks={pendingVideos} unit="镜" />
            <Button
              size="sm"
              variant="primary"
              disabled={shotCount === 0}
              title={
                shotCount === 0
                  ? "本集还没有镜头，先到分镜页拆镜"
                  : onGotoImage
                    ? "去分镜页出图（出图主入口）：批量出图已在分镜页「更多工具」里"
                    : pendingImages === 0
                      ? `一键重出：本集 ${shotCount} 镜都已有静帧，点它会按当前参考图与提示词全部重画（旧图留在候选里，可随时换回）`
                      : `一键出图：给 ${pendingImages} 个缺静帧的镜头各提交一个（按 250ms 错峰发车）`
              }
              onClick={() => {
                if (onGotoImage) onGotoImage();
                else genAllImages();
              }}
            >
              <ImageIcon size={13} /> {pendingImages > 0 ? `一键${ACTIONS.genImage.label} (${pendingImages})` : `一键${actionLabel("genImage", "regen")} (${shotCount})`}
            </Button>
            <Button
              size="sm"
              onClick={genAllVoices}
              disabled={shotCount === 0}
              title={`${ACTIONS.genVoice.label}：只补「还没配音且有台词」的镜头，不覆盖已有音频`}
            >
              <Mic size={13} /> {ACTIONS.genVoice.label}
            </Button>
            <Button
              size="sm"
              onClick={genAllVideos}
              disabled={!!videoDisabledReason}
              title={
                videoDisabledReason ||
                `一键${ACTIONS.genVideo.label}：给 ${pendingVideos} 个缺视频的镜头各提交一个（按 250ms 错峰发车，进度看「${ACTIONS.tasks.label}」）`
              }
            >
              {busyVideos > 0 ? <Loader2 size={13} className="animate-spin" /> : <Clapperboard size={13} />} 一键生视频{busyVideos > 0 ? ` (跑 ${busyVideos})` : pendingVideos > 0 ? ` (${pendingVideos})` : ""}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void load();
                void refreshTasks();
              }}
              disabled={loading}
              title="重新读取本集镜头、计划统计与任务列表"
            >
              {loading ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} 刷新
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setTaskOpen(true)}
              title="本集任务：进度、失败原因、重试与取消（数据来自 job 表）"
            >
              <ListChecks size={13} /> {ACTIONS.tasks.label}
              {activeCount > 0 ? (
                <span className="ml-1 rounded bg-ember-500/15 px-1 text-micro text-ember-300">{activeCount}</span>
              ) : null}
            </Button>
          </span>
        }
      />
    </>
  );
}
