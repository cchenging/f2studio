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
import { ShotOverviewModal } from "../../../components/storyboard/ShotOverviewModal";
import type { ShellProps } from "./shell/types";

export function StoryboardShell(props: ShellProps) {
  const { shots, episode, overviewOpen, setOverviewOpen } = props;
  return (
    <div className="space-y-3">
      <SbTopArea {...props} />
      <SbShotArea {...props} />
      <SbEditModals {...props} />
      <SbCastModals {...props} />
      <ShotOverviewModal
        open={overviewOpen}
        shots={shots}
        episode={episode}
        onClose={() => setOverviewOpen(false)}
        onJump={(id) => {
          setOverviewOpen(false);
          // 弹窗卸载后再滚动，避免遮罩还在时定位被盖住；表格/网格两种视图的锚点都是 #shot-<id>
          requestAnimationFrame(() => {
            document.getElementById(`shot-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
          });
        }}
      />
    </div>
  );
}
