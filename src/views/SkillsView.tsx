/**
 * 技能中心：页眉 + 分类直列筛选 + 4 列卡片网格 + 元信息弹层。
 */
import { EmptyState } from "../components/ui";
import { useSkillsPage } from "./skills/useSkillsPage";
import { SkillsHeader } from "./skills/sections/SkillsHeader";
import { SkillFilters } from "./skills/sections/SkillFilters";
import { SkillCard } from "./skills/sections/SkillCard";
import { SkillDetailModal } from "./skills/sections/SkillDetailModal";
import { SkillEditModal } from "./skills/sections/SkillEditModal";
import { SkillInstallModal } from "./skills/sections/SkillInstallModal";

export function SkillsView() {
  const { state, actions } = useSkillsPage();
  const { list, loading, err, filtered, filters, modal, active } = state;

  return (
    <div className="space-y-4">
      <SkillsHeader onInstall={actions.openInstall} />

      <SkillFilters filters={filters} onChange={actions.patchFilters} />

      {err ? (
        <div className="rounded-md bg-red-950/40 px-3 py-2 text-micro text-red-300">
          <span className="min-w-0 flex-1 break-words">{err}</span>
        </div>
      ) : null}

      {loading && !list ? (
        <div className="rounded-card bg-ink-850 px-6 py-12 text-center text-micro text-ink-500">读取中…</div>
      ) : filtered.length === 0 ? (
        <EmptyState title="没有匹配的技能" action={null} />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-f2-skill-grid>
          {filtered.map((s) => (
            <SkillCard
              key={s.id}
              skill={s}
              onToggle={(enabled) => actions.toggle(s.id, enabled)}
              onDetail={() => actions.openDetail(s.id)}
              onEdit={() => actions.openEdit(s.id)}
              onUninstall={() => actions.uninstall(s.id)}
            />
          ))}
        </div>
      )}

      <SkillDetailModal
        skill={modal === "detail" ? active : null}
        onToggle={(enabled) => active && actions.toggle(active.id, enabled)}
        onClose={actions.closeModal}
      />
      <SkillEditModal
        skill={modal === "edit" ? active : null}
        onSave={(patch) => active && actions.saveMeta(active.id, patch)}
        onClose={actions.closeModal}
      />
      {modal === "install" ? (
        <SkillInstallModal onInstall={actions.install} onClose={actions.closeModal} />
      ) : null}
    </div>
  );
}
