/**
 * 技能包页（原 SkillsView）：页眉 + 总说明 + 角色映射 + 阶段列表 + 全文预览。
 *
 * 页面逻辑已拆到 `src/views/skills/`（state / data / actions / page + sections），本文件只做装配。
 * 口径不变：当前阶段由真实项目字段推导，页面上写明推导依据；技能包只读，改 md 需重启。
 */
import { isTauri } from "../lib/api";
import { EmptyState } from "../components/ui";
import { useSkillsPage } from "./skills/useSkillsPage";
import { SkillsHeader } from "./skills/sections/SkillsHeader";
import { SkillsGuideCard } from "./skills/sections/SkillsGuideCard";
import { RolesSkillMap } from "./skills/sections/RolesSkillMap";
import { SkillList } from "./skills/sections/SkillList";
import { SkillPreviewCard } from "./skills/sections/SkillPreviewCard";

export function SkillsView() {
  const { state, data, actions } = useSkillsPage();
  const { list, loading, err, stage, setStage, preview, previewLoading, copied, pathCopied, derived, loadedCount, active } =
    state;

  return (
    <div className="space-y-4">
      <SkillsHeader
        count={list?.count ?? 0}
        loadedCount={loadedCount}
        browser={!isTauri()}
        loading={loading}
        canOpenDir={actions.canOpenDir}
        onReload={() => void data.loadList()}
        onOpenDir={actions.openDir}
      />

      <SkillsGuideCard
        derivedStage={derived.stage}
        derivedWhy={derived.why}
        flowIndex={state.flowIndex}
        dir={list?.dir ?? ""}
        pathCopied={pathCopied}
        onCopyDir={() => void actions.copyDir()}
      />

      <RolesSkillMap onPick={setStage} />

      {err ? (
        <div className="rounded-md bg-red-950/40 px-3 py-2 text-micro text-red-300">
          <span className="min-w-0 flex-1 break-words">{err}</span>
          <span className="text-ink-500">可用页眉的「重新读取」/「打开目录」重试。</span>
        </div>
      ) : null}

      {loading && !list ? (
        <div className="rounded-card px-6 py-12 text-center text-micro text-ink-500 bg-ink-850">
          正在读取技能包…
        </div>
      ) : !list || list.items.length === 0 ? (
        <EmptyState
          title="没有读到技能包"
          desc={`检查技能包目录是否存在：${list?.dir || "src-tauri/resources/skills"}。桌面版打包后应位于资源目录的 skills 子目录下。可用页眉的「重新读取」/「打开目录」重试。`}
          action={null}
        />
      ) : (
        <div className="flex gap-4">
          <SkillList items={list.items} stage={stage} derivedStage={derived.stage} onStage={setStage} />
          <SkillPreviewCard
            dir={list.dir ?? ""}
            stageKey={active?.stage ?? ""}
            title={active?.title ?? ""}
            file={active?.file ?? ""}
            chars={preview?.chars ?? 0}
            text={preview?.text ?? ""}
            loading={previewLoading}
            injected={active?.stage === derived.stage}
            copied={copied}
            onCopyText={() => void actions.copyText()}
            onCopyPath={actions.copyStagePath}
          />
        </div>
      )}
    </div>
  );
}