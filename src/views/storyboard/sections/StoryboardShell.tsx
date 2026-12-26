/**
 * 分镜页 · 渲染区（P3 拆分：只做代码移动）
 *
 * 纯展示：工具栏 / 通知条 / 镜头列表 / 全部弹窗编排，props 进 props 出，无 api 调用。
 * 各区块已拆到 ./shell/，这里只做组装。
 */
import { SbCastModals } from "./shell/SbCastModals";
import { SbEditModals } from "./shell/SbEditModals";
import { SbShotArea } from "./shell/SbShotArea";
import { SbTopArea } from "./shell/SbTopArea";
import { ShotTemplateCard } from "./ShotTemplateCard";
import { ShotRecipeCard } from "./ShotRecipeCard";
import type { ShellProps } from "./shell/types";

export function StoryboardShell(props: ShellProps) {
  return (
    <div className="space-y-3">
      <SbTopArea {...props} />
      {/* NF-07 分镜模板库：套用节奏模板追加镜头骨架（不覆盖既有镜头、不生成内容） */}
      <ShotTemplateCard
        episodeId={String(props.episode?.id ?? "")}
        existingCount={props.shots.length}
        onApplied={props.load}
      />
      {/* NF-09 出图生视频参数配方：成功任务的「通道 + 参数 + 提示词」存配方，一键套用 */}
      <ShotRecipeCard selectedShotId={String(props.selId ?? "")} onApplied={props.load} />
      <SbShotArea {...props} />
      <SbEditModals {...props} />
      <SbCastModals {...props} />
    </div>
  );
}