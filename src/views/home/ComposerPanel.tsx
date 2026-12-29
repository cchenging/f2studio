/**
 * 首页 · 一句话输入条（剪辑室版）
 *
 * 形态：居中的一条暗色输入条（外层 14px 圆角 / 内层控件 10px），
 * 左侧把「类型」「数量」压成小 chip，配两个能落地的快捷标签；
 * 右侧是等宽签名（画幅 · 时长）、两个 16px 图标按钮，以及全屏唯一高亮的主按钮。
 * 聚焦只把 1px 发丝边提亮，不发光、不加环。
 *
 * 功能与建项目链路完全不变：
 * - 类型 = 项目题材（Project.genre，写进 direction 备注）；
 * - 数量 = 建项目时同时建几集（episode 表 upsert）；
 * - 快捷标签：制作大片 / 制作连续剧 预填梗概（连续剧顺带设 8 集）；
 * - api.upsert("project") → reloadProjects() → setProjectId() → f2-goto writing。
 *
 * 页面逻辑已拆到 `src/views/home/composer/`（state / actions / page + sections），本文件只做装配。
 */
import { useComposerPage } from "./composer/useComposerPage";
import { ComposerModeBar } from "./composer/sections/ComposerModeBar";
import { ComposerInput } from "./composer/sections/ComposerInput";
import { ComposerControls } from "./composer/sections/ComposerControls";
import { ComposerIdeaCard } from "./composer/sections/ComposerIdeaCard";
import { ComposerPickModal } from "./composer/sections/ComposerPickModal";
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
  /** 2026-12-29 导航重构：建完项目 → 外壳落「项目 + 项目设定」（写 inProject 记录） */
  onEnterProject?: (pid: string, ws: import("../../store").WorkspaceKey, focus: import("../../lib/flow/tabStates").FlowTabKey | null) => void;
}) {
  const { state, actions, aspectShort } = useComposerPage({ draft, setDraft, advOpen, setAdvOpen, onCreated: onEnterProject });

  return (
    <section className="mx-auto w-full max-w-[1040px]">
      <ComposerModeBar
        mode={state.mode}
        onMode={(key, epCount) => {
          state.setMode(key);
          if (epCount) state.setEpCount(epCount);
        }}
        onPickOpen={() => state.setPickOpen(true)}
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
          aspectShort={aspectShort}
          onGenre={state.setGenre}
          onEpCount={state.setEpCount}
          onQuickTag={(d, n) => {
            setDraft(d);
            state.setEpCount(n);
            state.taRef.current?.focus();
          }}
          onRollIdea={actions.rollIdea}
          onAdvOpen={() => {
            state.setAdvName("");
            state.setAdvOpen(true);
          }}
          onSubmit={() => void actions.submit()}
        />
      </div>

      {state.idea ? (
        <ComposerIdeaCard
          idea={state.idea}
          genre={state.genre}
          onUse={(title) => {
            setDraft(title);
            state.taRef.current?.focus();
          }}
          onReroll={actions.rollIdea}
        />
      ) : null}

      <ComposerPickModal
        open={state.pickOpen}
        pickHero={state.pickHero}
        pickHook={state.pickHook}
        pickIdeas={state.pickIdeas}
        onClose={() => state.setPickOpen(false)}
        onHero={state.setPickHero}
        onHook={state.setPickHook}
        onPick={(text) => {
          setDraft(text);
          state.setPickOpen(false);
          state.taRef.current?.focus();
        }}
      />

      <ComposerAdvModal
        open={advOpen}
        busy={state.busy}
        advName={state.advName}
        advAspect={state.advAspect}
        onClose={() => setAdvOpen(false)}
        onName={state.setAdvName}
        onAspect={state.setAdvAspect}
        onCreate={() => void actions.submitAdvanced(state.advName, state.advAspect)}
      />
    </section>
  );
}