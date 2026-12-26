import type React from "react";
import { Button, Modal, SaveBadge } from "../ui";
import type { Project, Shot } from "../../lib/api";
import { ShotPreviewPane } from "./shotEdit/sections/ShotPreviewPane";
import { CompositionSection } from "./shotEdit/sections/CompositionSection";
import { SubjectSection } from "./shotEdit/sections/SubjectSection";
import { ActionEmotionSection } from "./shotEdit/sections/ActionEmotionSection";
import { SceneSection } from "./shotEdit/sections/SceneSection";
import { CastSection } from "./shotEdit/sections/CastSection";
import { PromptSection } from "./shotEdit/sections/PromptSection";

/**
 * 分镜编辑弹窗（从 StoryboardView 外提，行为与字段口径不变）。
 * 状态仍由 StoryboardView 持有（editing 受控），这里只负责渲染与回调。
 */
export interface ShotEditModalProps {
  editing: Partial<Shot> | null;
  setEditing: React.Dispatch<React.SetStateAction<Partial<Shot> | null>>;
  /** editing 对应的已落库镜头（新增时为空） */
  editShot: Shot | null | undefined;
  shots: Shot[];
  project: Project | null;
  busy: boolean;
  /** 当前正在预览重组的提示词类型："" | "image" | "video" */
  pbBusy: string;
  onClose: () => void;
  onSave: () => void;
  openCast: (s: Shot) => void;
  setZoom: React.Dispatch<React.SetStateAction<{ items: { src: string; caption?: string }[]; index: number } | null>>;
  setVideoOpen: React.Dispatch<React.SetStateAction<{ src: string; title: string; shotId?: string; indexNo?: number } | null>>;
  isSubmitted: (kind: string, shotId: string) => boolean;
  genImage: (s: Shot) => unknown;
  genVideo: (s: Shot) => unknown;
  genVoice: (s: Shot) => unknown;
  previewShotPrompt: (kind: "image" | "video") => unknown;
  /** G-18：局部重绘/姿态锁后刷新镜头列表 */
  onReload?: () => void | Promise<void>;
}

export function ShotEditModal(props: ShotEditModalProps) {
  const {
    editing,
    setEditing,
    editShot,
    shots,
    project,
    busy,
    pbBusy,
    onClose,
    onSave,
    openCast,
    setZoom,
    setVideoOpen,
    isSubmitted,
    genImage,
    genVideo,
    genVoice,
    previewShotPrompt,
    onReload,
  } = props;

  return (
  <Modal
    open={!!editing}
    size="lg"
    title={`镜头 ${String(editing?.index_no ?? "")} · ${editing?.id ? "编辑" : "新增"}`}
    onClose={() => onClose()}
    footer={
      <>
        <Button variant="ghost" onClick={() => onClose()}>
          取消
        </Button>
        <SaveBadge statusKey={editing?.id ? `shot:${editing.id}:prompt` : undefined} />
        <Button variant="primary" disabled={busy} onClick={() => void onSave()}>
          {busy ? "保存中…" : "保存"}
        </Button>
      </>
    }
  >
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[220px_1fr]">
      <ShotPreviewPane
        editing={editing}
        editShot={editShot}
        setZoom={setZoom}
        setVideoOpen={setVideoOpen}
        isSubmitted={isSubmitted}
        genImage={genImage}
        genVideo={genVideo}
        genVoice={genVoice}
        onReload={onReload}
      />
      <div className="space-y-4">
        <CompositionSection editing={editing} setEditing={setEditing} />
        <SubjectSection editing={editing} setEditing={setEditing} />
        <ActionEmotionSection editing={editing} setEditing={setEditing} />
        <SceneSection editing={editing} setEditing={setEditing} />
        <CastSection editing={editing} shots={shots} openCast={openCast} />
        <PromptSection
          editing={editing}
          setEditing={setEditing}
          project={project}
          pbBusy={pbBusy}
          previewShotPrompt={previewShotPrompt}
          onReworkDone={onReload}
        />
      </div>
    </div>
  </Modal>
  );
}
