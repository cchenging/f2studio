/**
 * 剧集管理抽屉 · tab 条：四 tab 切换 + 右侧「新增一集 / 去编辑 xx」。
 */
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "../../../../components/ui";
import { cn } from "../../../../lib/utils";
import { EP_MGR_TABS, type EpMgrTab } from "../../../../lib/writing/shared";

export function EpMgrTabs({
  tab,
  busy,
  projectId,
  assetNoun,
  onTab,
  onAdd,
  onGotoAssets,
}: {
  tab: EpMgrTab;
  busy: string;
  projectId: string;
  assetNoun: string | undefined;
  onTab: (t: EpMgrTab) => void;
  onAdd: () => void;
  onGotoAssets: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-white/5 pb-2">
      {EP_MGR_TABS.map((t) => {
        const active = tab === t.key;
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => onTab(t.key)}
            aria-current={active ? "true" : undefined}
            className={cn(
              "f2-focus rounded-md px-3 py-1 text-body font-medium transition-colors",
              active ? "bg-ember-500/15 text-ember-300" : "text-ink-400 hover:bg-ink-850/60 hover:text-ink-200",
            )}
          >
            {t.label}
          </button>
        );
      })}
      {tab === "episodes" ? (
        <Button
          size="sm"
          variant="primary"
          className="ml-auto"
          disabled={busy === "add" || !projectId}
          title="按现有最大集号 +1 新建一集（标题默认「第N集」）"
          onClick={onAdd}
        >
          {busy === "add" ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
          新增一集
        </Button>
      ) : (
        <Button
          size="sm"
          className="ml-auto"
          title={`去${assetNoun === "角色" ? "角色与场景" : "美术"}页编辑${assetNoun}`}
          onClick={onGotoAssets}
        >
          去编辑{assetNoun}
        </Button>
      )}
    </div>
  );
}