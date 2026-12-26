/**
 * 剧集管理抽屉 · 资产速览：角色 / 道具 / 场景四列卡片（只读，编辑去对应页）。
 */
import { assetUrl } from "../../../../lib/api";
import { Badge, Button, EmptyState } from "../../../../components/ui";
import type { MgrAssetRow } from "../../../../lib/writing/shared";

export function EpMgrAssetGrid({
  noun,
  assets,
  loading,
  onGotoAssets,
}: {
  noun: string | undefined;
  assets: MgrAssetRow[];
  loading: boolean;
  onGotoAssets: () => void;
}) {
  if (loading) {
    return <div className="rounded-card bg-ink-850 px-3 py-6 text-center text-micro text-ink-400">加载{noun}中…</div>;
  }
  if (assets.length === 0) {
    return (
      <EmptyState
        title={`还没有${noun}`}
        desc={`${noun}在「项目设定」或${noun === "角色" ? "角色与场景" : "美术"}页维护，这里只做速览。`}
        action={
          <Button size="sm" onClick={onGotoAssets}>
            去{noun === "角色" ? "角色与场景" : "美术"}页
          </Button>
        }
      />
    );
  }

  return (
    <div className="grid max-h-[60vh] grid-cols-2 gap-2 overflow-auto sm:grid-cols-3 lg:grid-cols-4">
      {assets.map((a) => {
        const name = String(a.name ?? "").trim() || "未命名";
        const cover = String(a.adopted_path ?? "").trim();
        return (
          <div key={String(a.id)} className="overflow-hidden rounded-md bg-ink-850">
            <div className="flex h-[92px] items-center justify-center bg-ink-900">
              {cover ? (
                <img src={assetUrl(cover)} alt={name} loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <span className="text-micro text-ink-600">无参考图</span>
              )}
            </div>
            <div className="space-y-1 px-2 py-1">
              <div className="flex items-center gap-1">
                <span className="truncate text-micro font-medium text-ink-200">{name}</span>
                <Badge tone={a.ready ? "ok" : "neutral"} className="ml-auto shrink-0">
                  {a.ready ? "就绪" : "待补"}
                </Badge>
              </div>
              <p className="text-micro text-ink-500">{a.photo_count ? `${a.photo_count} 张参考` : "还没有参考图"}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}