/**
 * Tab A「立项与设定」：AI 起题 → 分集规划（含建集）。
 *
 * 从 src/views/WritingView.tsx 外提（P3 拆分，只搬不改）；内容原样搬运自已删除的 PrepView.tsx，
 * 页面逻辑已拆到 `src/views/writing/prep/` 下（state / data / derived / actions / page + sections），
 * 本文件只做装配。
 */
import type { Step } from "../../../lib/writing/shared";
import { usePrepPage } from "../prep/usePrepPage";
import { PrepBasicInfo } from "../prep/sections/PrepBasicInfo";
import { PrepHeader } from "../prep/sections/PrepHeader";
import { PrepShell } from "../prep/sections/PrepShell";
import { PrepStyleLibrary } from "../prep/sections/PrepStyleLibrary";

export function PrepSection({ initialStep, onGotoScript }: { initialStep: Step | null; onGotoScript: () => void }) {
  const page = usePrepPage({ initialStep, onGotoScript });
  const { episodes, state, derived, actions } = page;

  return (
    <div className="space-y-4">
      {/* 顶部精简操作栏（PRD 页面 2）：左边说清这一步在干什么，右边固定两个流转按钮 */}
      <PrepHeader
        episodeCount={episodes.length}
        busy={state.busy}
        hasTopic={derived.hasTopic}
        onNext={() =>
          window.dispatchEvent(new CustomEvent("f2-goto", { detail: { ws: "writing", focus: "script" } }))
        }
        onAutoPipeline={() => void actions.autoPipeline()}
      />

      <div className="grid min-h-0 grid-cols-[324px_minmax(0,1fr)] items-start gap-4">
        {/* —— 左栏：项目配置固定表单（对齐 aid 项目配置页：324px 窄栏 + 40px 标题条） —— */}
        <PrepBasicInfo
          cfg={state.cfg}
          nameDraft={state.nameDraft}
          noProvider={derived.noProvider}
          onNameChange={state.setNameDraft}
          onSaveName={() => void actions.saveName()}
          onSaveCfg={(patch) => void actions.saveCfg(patch)}
        />

        {/* —— 右栏：我的风格库（对齐 aid：当前风格 + 精选风格库七列 + 更多） —— */}
        <PrepStyleLibrary
          cfg={state.cfg}
          currentStyle={derived.currentStyle}
          listedStyles={derived.listedStyles}
          styleCat={state.styleCat}
          styleMoreOpen={state.styleMoreOpen}
          onStyleCat={state.setStyleCat}
          onStyleMoreOpen={state.setStyleMoreOpen}
          onPickStyle={(s) => void actions.pickStyle(s)}
        />

        {/* —— 前期准备：AI 起题 / 分集规划（设定已迁角色与场景页，这里只剩一张指路卡） —— */}
        <PrepShell page={page} />
      </div>
    </div>
  );
}

/* ============================================================
 * Tab B「剧本正文」：整段搬运自原 ScriptView.tsx（仅改名 + 页内选集 + 跳转接线；原文件已删）
 * ============================================================ */