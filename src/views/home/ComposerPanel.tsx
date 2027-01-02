/**
 * 首页 · 一句话输入条（剪辑室版）：模式胶囊 + 输入框 + 控制行 + 高级选项。
 * 逻辑拆到 `src/views/home/composer/`，本文件只做装配。
 */
import { useComposerPage } from "./composer/useComposerPage";
import { ComposerModeBar } from "./composer/sections/ComposerModeBar";
import { ComposerInput } from "./composer/sections/ComposerInput";
import { ComposerControls } from "./composer/sections/ComposerControls";
import { ComposerAdvModal } from "./composer/sections/ComposerAdvModal";

export function ComposerPanel({
  draft,
  setDraft,
  advOpen,
  setAdvOpen,
  onEnterProject,
}: {
  draft: string;
  setDraft: (v: string) => void;
  advOpen: boolean;
  setAdvOpen: (v: boolean) => void;
  onEnterProject?: (pid: string, ws: import("../../store").WorkspaceKey, focus: import("../../lib/flow/tabStates").FlowTabKey | null) => void;
}) {
  const { state, actions } = useComposerPage({ draft, setDraft, advOpen, setAdvOpen, onCreated: onEnterProject });

  return (
    <section className="mx-auto w-full max-w-[1040px]">
      <ComposerModeBar
        mode={state.mode}
        onMode={(key, epCount) => {
          state.setMode(key);
          if (epCount) state.setEpCount(epCount);
        }}
      />

      <div className="f2-input-shell">
        <ComposerInput
          draft={draft}
          placeholder={state.placeholder}
          taRef={state.taRef}
          onDraft={setDraft}
          onDropFile={actions.readDroppedFile}
          onSubmit={() => void actions.submit()}
        />

        <ComposerControls
          draft={draft}
          genre={state.genre}
          epCount={state.epCount}
          busy={state.busy}
          onGenre={state.setGenre}
          onEpCount={state.setEpCount}
          onQuickTag={(d, n) => {
            setDraft(d);
            state.setEpCount(n);
            state.taRef.current?.focus();
          }}
          onInspire={() => void actions.inspire()}
          inspiring={state.inspiring}
          onAdvOpen={() => {
            state.setAdvName("");
            state.setAdvOpen(true);
          }}
          onSubmit={() => void actions.submit()}
        />
      </div>

      <ComposerAdvModal
        open={advOpen}
        busy={state.busy}
        advName={state.advName}
        onClose={() => setAdvOpen(false)}
        onName={state.setAdvName}
        onCreate={() => void actions.submitAdvanced(state.advName)}
      />
    </section>
  );
}
