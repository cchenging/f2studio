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
import type { ShellProps } from "./shell/types";

export function StoryboardShell(props: ShellProps) {
  return (
    <div className="space-y-3">
      <SbTopArea {...props} />
      <SbShotArea {...props} />
      <SbEditModals {...props} />
      <SbCastModals {...props} />
    </div>
  );
}
