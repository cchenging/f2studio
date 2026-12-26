import { Loader2, Wand2 } from "lucide-react";
import { Button, Modal } from "../ui";
import { cn } from "../../lib/utils";
import { Expandable } from "./Expandable";

/** 拆本集镜预览（从 StoryboardView 外提）：AI 拆分结果逐镜预览，确认后写入镜头表。 */
export interface ScriptSplitPreviewModalProps {
  preview: any;
  setPreview: any;
  applyPreview: any;
  busy: any;
  withAssetsCount: any;
  previewSrc: any;
}

export function ScriptSplitPreviewModal(props: ScriptSplitPreviewModalProps) {
  const {
    preview,
    setPreview,
    applyPreview,
    busy,
    withAssetsCount,
    previewSrc,
  } = props;

  return (
  <Modal
    open={!!preview}
    size="full"
    title={`拆镜预览 · ${preview?.length ?? 0} 个镜头`}
    onClose={() => setPreview(null)}
    footer={
      <>
        <Button variant="ghost" onClick={() => setPreview(null)}>
          取消
        </Button>
        {withAssetsCount > 0 ? (
          <Button
            variant="ghost"
            disabled={busy}
            className="text-red-400/80 hover:text-red-300"
            title={`不迁移产物：${withAssetsCount} 个已有出图/配音的产物将不再挂到新镜头上（文件不会被删）`}
            onClick={() => void applyPreview({ discard: true })}
          >
            全部丢弃产物后重建
          </Button>
        ) : null}
        <Button variant="primary" disabled={busy} onClick={() => void applyPreview()}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
          {busy ? "写入中…" : withAssetsCount > 0 ? `保留产物写入镜头表` : `写入镜头表`}
        </Button>
      </>
    }
  >
    <p className="text-note leading-relaxed text-ink-500">
      {previewSrc ? `来源：${previewSrc}。` : ""}
      每镜含出图提示词（画面静态细节：人物外貌服装表情、环境、光线、景别、画风）与生视频提示词（运镜方向与速度、动作起止、物理细节）。写入后仍可逐镜编辑。
    </p>
    <div className="overflow-auto rounded-md border border-ink-800">
      <table className="w-full min-w-[1100px] table-fixed text-note">
        <thead className="sticky top-0 z-10 bg-ink-850 text-note text-ink-500">
          <tr>
            <th className="w-[44px] px-2 py-2 text-left font-medium">#</th>
            <th className="w-[8%] px-2 py-2 text-left font-medium">场景</th>
            <th className="w-[18%] px-2 py-2 text-left font-medium">画面</th>
            <th className="w-[14%] px-2 py-2 text-left font-medium">台词</th>
            <th className="w-[56px] px-2 py-2 text-left font-medium">景别</th>
            <th className="w-[64px] px-2 py-2 text-left font-medium">机位</th>
            <th className="w-[56px] px-2 py-2 text-left font-medium">运镜</th>
            <th className="w-[48px] px-2 py-2 text-left font-medium">时长</th>
            <th className="px-2 py-2 text-left font-medium">出图提示词</th>
            <th className="px-2 py-2 text-left font-medium">视频提示词</th>
          </tr>
        </thead>
        <tbody>
          {(preview ?? []).map((r: any) => (
            <tr key={r.index_no} className="border-t border-ink-800/70 align-top">
              <td className="px-2 py-2 font-mono text-ink-500">{String(r.index_no).padStart(2, "0")}</td>
              <td className="px-2 py-2 text-note leading-5 text-ink-400">{r.scene}</td>
              <td className="px-2 py-2 text-note leading-5 text-ink-100">{r.description}</td>
              <td className="px-2 py-2 text-note leading-5 text-ink-300">{r.dialogue || "—"}</td>
              <td className="px-2 py-2 text-ink-400">{r.shot_size}</td>
              <td className="px-2 py-2 text-ink-400" title="机位 / 视角">
                {r.camera_position || "-"}
              </td>
              <td className="px-2 py-2 text-ink-400">{r.camera}</td>
              <td className={cn("px-2 py-2", Number(r.duration_sec) > 8 ? "text-amber-400" : "text-ink-400")}>{r.duration_sec}s</td>
              <td className="px-2 py-2 text-note leading-5">
                <Expandable text={r.prompt || "—"} lines={4} tone="dim" />
              </td>
              <td className="px-2 py-2 text-note leading-5">
                <Expandable text={r.video_prompt || "（未给，回落出图提示词）"} lines={4} tone="dim" />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </Modal>
  );
}
