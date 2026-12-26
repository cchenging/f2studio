/**
 * 剧本正文页 · 编辑器区：定稿提示、生成 / 改稿 / 定稿 / 保存动作条、脏标记一行、AI 变更台账、
 * 可折叠大纲、正文（分场阅读 / 原文编辑）。
 * 纯渲染：props 进、事件出，无 api 调用。各区块已拆到 ./editor/。
 */
import { ChangeLedger } from "./editor/ChangeLedger";
import { EmptyEpisode } from "./editor/EmptyEpisode";
import { OutlineCard } from "./editor/OutlineCard";
import { ScriptBodyCard } from "./editor/ScriptBodyCard";
import { ScriptToolbar } from "./editor/ScriptToolbar";
import { StaleLine } from "./editor/StaleLine";
import type { ScriptEditorProps } from "./editor/types";

export function ScriptEditorPanel(props: ScriptEditorProps) {
  if (!props.episode) {
    return <EmptyEpisode onGotoPrep={props.onGotoPrep} />;
  }

  return (
    <div className="space-y-3">
      <ScriptToolbar {...props} />
      {/* T4-1 轻量一行提示：与分镜页同一套语义（fresh/stale/unknown），但只占一行小字 */}
      <StaleLine staleState={props.staleState} staleText={props.staleText} staleDetail={props.staleDetail} />
      <ChangeLedger
        changes={props.changes}
        onAcceptChange={props.onAcceptChange}
        onRollbackChange={props.onRollbackChange}
      />
      <OutlineCard
        outline={props.outline}
        setOutline={props.setOutline}
        setDirty={props.setDirty}
        locked={props.locked}
        outlineOpen={props.outlineOpen}
        setOutlineOpen={props.setOutlineOpen}
      />
      <ScriptBodyCard
        script={props.script}
        setScript={props.setScript}
        setDirty={props.setDirty}
        locked={props.locked}
        scriptView={props.scriptView}
        setScriptView={props.setScriptView}
        scriptScenes={props.scriptScenes}
      />
    </div>
  );
}