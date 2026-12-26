/**
 * 分镜制作页 · 区块 2 · 统计卡与提示条（P3 拆分：只做代码移动）
 *
 * 纯展示，props 进 props 出，无 api 调用。
 */
import { AlertTriangle } from "lucide-react";
import { Button } from "../../../components/ui";
import { gotoWorkspace } from "../shared";
import { StatCard } from "../parts";
import type { ShootData } from "../useShootData";
import type { ShootActions } from "../useShootActions";
import type { ShootDerived } from "../useShootDerived";
import { DRAFT_FIX_TAIL } from "../../../lib/health/tokens";

type Props = Pick<ShootData, "err" | "lineTab" | "setLineTab"> &
  Pick<ShootDerived, "dash" | "stats">;

export function ShootStats(p: Props) {
  const { err, lineTab, setLineTab, dash, stats } = p;

  return (
    <>
      <div className="grid grid-cols-4 gap-2">
        <StatCard
          label="出图"
          value={stats ? `${stats.image_ok}/${stats.total}` : dash}
          note={stats ? `图为草案 ${stats.image_draft} · 缺 ${stats.no_image}` : "计划统计读取失败"}
          tone={stats && stats.image_ok === stats.total && stats.total > 0 ? "ok" : "neutral"}
          title="已出正式静帧（不含图为草案的）/ 本集镜头数 · 点此聚焦静帧产线"
          active={lineTab === "image"}
          onClick={() => setLineTab("image")}
        />
        <StatCard
          label="视频"
          value={stats ? `${stats.video_ok}/${stats.total}` : dash}
          note={stats ? `缺 ${Math.max(0, stats.total - stats.video_ok)}` : "计划统计读取失败"}
          tone={stats && stats.video_ok === stats.total && stats.total > 0 ? "ok" : "neutral"}
          title="已有视频产物的镜头数 / 本集镜头数 · 点此聚焦视频产线"
          active={lineTab === "video"}
          onClick={() => setLineTab("video")}
        />
        <StatCard
          label="配音"
          value={stats ? `${stats.audio_ok}/${stats.total}` : dash}
          note={stats ? `缺 ${Math.max(0, stats.total - stats.audio_ok)}` : "计划统计读取失败"}
          tone={stats && stats.audio_ok === stats.total && stats.total > 0 ? "ok" : "neutral"}
          title="已有音频产物的镜头数 / 本集镜头数 · 点此聚焦配音产线"
          active={lineTab === "voice"}
          onClick={() => setLineTab("voice")}
        />
        <StatCard
          label="已采用参考图"
          value={stats ? `${stats.cast_ready}/${stats.bound}` : dash}
          note={stats ? (stats.unbound > 0 ? `未绑定角色 ${stats.unbound}` : "全部镜头已绑定角色") : "计划统计读取失败"}
          tone={stats && stats.bound > 0 && stats.cast_ready === stats.bound ? "ok" : stats && stats.cast_ready < stats.bound ? "warn" : "neutral"}
          title="绑定角色且已采用参考图的镜头数 / 已绑定角色的镜头数；未采用参考图出图会被标「图为草案」"
        />
      </div>

      {stats && stats.bound > 0 && stats.cast_ready < stats.bound ? (
        <div className="flex items-start gap-2 rounded bg-amber-950/20 px-2 py-1.5 text-micro leading-5 text-amber-300">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">
            有 {stats.bound - stats.cast_ready} 个绑定角色的镜头还没采用参考图：这些镜头出的图会被标「图为草案」，不进合成。
            {DRAFT_FIX_TAIL}。
          </span>
          <Button size="sm" variant="ghost" className="shrink-0" onClick={() => gotoWorkspace("casting")}>
            去角色与场景
          </Button>
        </div>
      ) : null}

      {err ? (
        <div className="rounded bg-red-950/20 px-2 py-1.5 text-micro leading-5 text-red-300">
          {err}
        </div>
      ) : null}
    </>
  );
}
