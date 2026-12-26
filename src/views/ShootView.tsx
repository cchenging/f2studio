/**
 * 分镜制作页（P3 拆分后）
 *
 * 组装壳：数据 / 动作 / 派生由 useShoot* 提供，渲染由 shoot/sections 承担。
 *
 * PRD 7.5 入口收敛（本轮）：
 * - 出图主入口是分镜页（storyboard）；本页「单镜出图」按钮改跳转兜底（gotoImageMain），
 *   本页不再直接调 imageGenerate（批量出图仍保留在本页，见 batchActions）。
 * - 配音主入口就是本页（shoot）的「配音产线」；单镜配音保留在本页。
 * - 合成主入口是合成页（compose），本页不做合成。
 */
import {
  Button,
  EmptyState,
  Lightbox,
  Modal,
} from "../components/ui";
import { ShootToolbar } from "./shoot/sections/ShootToolbar";
import { ShootStats } from "./shoot/sections/ShootStats";
import { ShotQueue } from "./shoot/sections/ShotQueue";
import { AssetPickerModal } from "./shoot/sections/AssetPickerModal";
import { TaskPanelModal } from "./shoot/sections/TaskPanelModal";
import { gotoWorkspace } from "./shoot/shared";
import { gotoImageMain } from "../lib/entryConverge";
import { useShootData } from "./shoot/useShootData";
import { useShootActions } from "./shoot/useShootActions";
import { useShootDerived } from "./shoot/useShootDerived";

export function ShootView() {
  const s = useShootData();
  const a = useShootActions(s);
  const d = useShootDerived(s, a);
  const z = { ...s, ...a, ...d };
  const { episode, episodes, project, setZoom, zoom } = z;

  /* 没有剧集时分镜制作页无事可做：给一句话 + 一个去处 */
  if (!episode) {
    return (
      <div className="space-y-3">
        <EmptyState
          title="还没有可制作的剧集"
          desc={
            project
              ? `项目「${String(project.title ?? "")}」下还没有剧集：剧集是分镜制作的单位，先建一集再回来。`
              : "先到「项目」工作区建一个项目，并在项目里新建第一集；分镜制作页按集提交出图 / 视频 / 配音任务。"
          }
          action={
            <Button size="sm" variant="primary" onClick={() => gotoWorkspace("projects")}>
              去项目
            </Button>
          }
        />
        {episodes.length > 0 ? (
          <p className="text-micro text-ink-600">当前项目已有 {episodes.length} 集，用顶栏的剧集选择器选一集即可。</p>
        ) : null}
      </div>
    );
  }

  /* PRD 7.5：本页单镜出图改跳分镜页（出图主入口）；配音主入口就在本页，保留 */
  const onGotoImage = () => gotoImageMain();

  return (
    <div className="space-y-3">
      {/* 区块 1：通道预告 + 批量入口 */}
      <ShootToolbar {...z} onGotoImage={onGotoImage} />

      {/* 区块 2：四张统计卡 + 定妆告警 + 错误条 */}
      <ShootStats {...z} />

      {/* 区块 3：镜头队列表（空态 / 产线切换 / 批量行操作） */}
      <ShotQueue {...z} onGotoImage={onGotoImage} />

      {/* 区块 4：候选产物 Modal */}
      <AssetPickerModal {...z} />

      {/* 区块 5：任务面板 Modal（本集任务表） */}
      <TaskPanelModal {...z} />

      {/* 区块 6：静帧放大 */}
      <Lightbox
        items={zoom?.items}
        index={zoom?.index ?? 0}
        onIndexChange={(next) => setZoom((v) => (v ? { ...v, index: next } : v))}
        onClose={() => setZoom(null)}
      />
    </div>
  );
}
