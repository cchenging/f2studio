/**
 * 剧本正文页 · 分镜重建差异确认弹窗（T0-3）：未确认前库内一行不动。
 * 纯渲染：props 进、事件出，无 api 调用。
 */
import type { ShotRebuildConfirm } from "../../../../lib/pipeline";
import { Button, Modal } from "../../../../components/ui";
import { RebuildDiffPanel } from "../../../../components/RebuildDiffPanel";

export function ScriptShotConfirmModal({
  info,
  onAnswer,
}: {
  info: ShotRebuildConfirm | null;
  onAnswer: (ok: boolean) => void;
}) {
  return (
    <Modal
      open={!!info}
      size="lg"
      title={`第${info?.episodeNo ?? 0}集 · 分镜重建差异待确认`}
      onClose={() => onAnswer(false)}
      footer={
        <>
          <Button variant="ghost" onClick={() => onAnswer(false)}>
            暂不写入（保留旧分镜）
          </Button>
          <Button variant="primary" onClick={() => onAnswer(true)} disabled={info?.diff.identical}>
            确认写入 {info?.diff.total ?? 0} 处变更
          </Button>
        </>
      }
    >
      {info ? (
        <>
          <p className="mb-3 text-micro leading-relaxed text-ink-400">
            下面这些差异来自刚拆出的新分镜。现在库内一行都还没改：选「暂不写入」旧分镜原样保留；
            选「确认写入」才会软删旧镜并按镜号迁移产物（文件不覆盖）。
          </p>
          <RebuildDiffPanel diff={info.diff} withAssets={info.withAssets} compact />
        </>
      ) : null}
    </Modal>
  );
}