/**
 * 分镜页 · 镜头列表区（表格 / 卡片两种视图由 view 控制）。
 *
 * 纯展示：props 进 props 出，无 api 调用。
 */
import { ShotListArea } from "../../../../components/storyboard/ShotListArea";
import { badgesOf } from "../../../../components/storyboard/shotView";
import { blankShot } from "../../../../lib/shots";
import type { ShellProps } from "./types";

export function SbShotArea(props: ShellProps) {
  const {
    buildPreview, chars, propsList, drawerIdx, drawerShot, episode, imgBusy, move,
    openCast, patchShot, removeShot, selId, setDrawerShotId, setEditing,
    setSelId, setView, setVideoOpen, shots, submitImageTask, submitVideoTask, view, genVideoWithPrompt,
  } = props;

  return (
    <ShotListArea
      shots={shots}
      view={view}
      episode={episode}
      chars={chars}
      propsList={propsList}
      selId={selId}
      setSelId={setSelId}
      imgBusy={imgBusy}
      badgesOf={badgesOf}
      submitImageTask={submitImageTask}
      setEditing={setEditing}
      submitVideoTask={genVideoWithPrompt ?? submitVideoTask}
      onGenVideo={genVideoWithPrompt ?? submitVideoTask}
      setVideoOpen={setVideoOpen}
      move={move}
      removeShot={removeShot}
      patchShot={patchShot}
      openCast={openCast}
      drawerShot={drawerShot}
      drawerIdx={drawerIdx}
      setDrawerShotId={setDrawerShotId}
      blankShot={blankShot}
      setView={setView}
      canAutoSplit={!!String(episode?.script ?? "").trim()}
      onAutoSplit={() => void buildPreview()}
      onGoScript={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "script" }))}
    />
  );
}
