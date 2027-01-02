/**
 * 分镜制作页 · 区块 1 · 通道预告与批量入口（P3 拆分：只做代码移动）
 *
 * 纯展示，props 进 props 出，无 api 调用。
 */
import {
  Clapperboard,
  ListChecks,
  Loader2,
  Mic,
  RefreshCw,
} from "lucide-react";
import { Button, SectionTitle } from "../../../components/ui";
import { SubmitForecast } from "../../../components/SubmitForecast";
import { ACTIONS } from "../../../lib/actions";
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
  Pick<ShootActions, "genAllVideos" | "genAllVoices"> &
  Pick<ShootDerived, 
    "busyVideos"
    | "pendingVideos"
    | "shotCount"
    | "videoDisabledReason"
  >;

export function ShootToolbar(p: Props) {
  const { activeCount, load, loading, refreshTasks, setTaskOpen, genAllVideos, genAllVoices, busyVideos, pendingVideos, shotCount, videoDisabledReason } = p;

  return (
    <>
      <SectionTitle
        pageBand
        extra={
          <span className="flex flex-nowrap items-center gap-2 [&>*]:shrink-0">
            <SubmitForecast kind="video" tasks={pendingVideos} unit="镜" />
            <Button
              size="sm"
              onClick={genAllVoices}
              disabled={shotCount === 0}
              title="补配音（只补还没配音且有台词的镜头）"
            >
              <Mic size={13} /> {ACTIONS.genVoice.label}
            </Button>
            <Button
              size="sm"
              onClick={genAllVideos}
              disabled={!!videoDisabledReason}
              title={videoDisabledReason || `给 ${pendingVideos} 个缺视频的镜头提交生视频`}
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
