/** 美术组产物网格：首卡「新增资产」+ 场景 / 道具卡流 + 两类空态（从 AssetsView 抽出，逻辑零改动）。 */
import { Button, EmptyState, type LightboxItem } from "../../../components/ui";
import type { AssetRow, Kind } from "../shared";
import { AssetCard } from "./AssetCard";

export function AssetsGrid({
  cards,
  allCards,
  loading,
  coverItems,
  onOpen,
  onZoom,
  onCreate,
  onClearFilter,
}: {
  cards: { r: AssetRow; k: Kind }[];
  allCards: { r: AssetRow; k: Kind }[];
  loading: boolean;
  coverItems: LightboxItem[];
  onOpen: (id: string, kind: Kind) => void;
  onZoom: (items: LightboxItem[], target?: string) => void;
  onCreate: () => void;
  onClearFilter: () => void;
}) {
  if (!loading && !cards.length && !allCards.length) {
    return (
      <EmptyState
        title="还没有产物"
        desc="资产库只负责查询：该项目的场景 / 道具参考图产物为空。"
        action={
          <Button variant="primary" size="sm" className="mt-2" onClick={onCreate}>
            新增资产
          </Button>
        }
      />
    );
  }

  if (cards.length || allCards.length) {
    return (
      <>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,190px),1fr))] gap-3">
          {/* 首卡固定「新增资产」：点阵底 + 44px 方块（aid works-lib-add-card） */}
          <button
            type="button"
            onClick={onCreate}
            title="新增场景 / 道具参考图条目"
            className="f2-focus group flex flex-col overflow-hidden rounded-card bg-white/[0.03] text-left transition-colors duration-300 hover:-translate-y-[3px] hover:bg-white/[0.07]"
          >
            <span
              className="relative flex aspect-[16/10] max-h-[148px] w-full shrink-0 items-center justify-center"
              style={{
                backgroundImage: "radial-gradient(rgba(255,255,255,0.10) 1px, transparent 1.2px)",
                backgroundSize: "14px 14px",
              }}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-card bg-ember-500 text-title leading-none text-ink-950 ">
                +
              </span>
            </span>
            <span className="flex h-[68px] flex-col justify-center gap-1 px-3">
              <span className="truncate text-title font-semibold leading-[1.35] text-ink-100">新增资产</span>
              <span className="truncate text-micro text-ink-500">建场景 / 道具条目并补参考图</span>
            </span>
          </button>

          {cards.map(({ r, k }) => (
            <AssetCard
              key={`${k}:${r.id}`}
              r={r}
              k={k}
              coverItems={coverItems}
              onOpen={onOpen}
              onZoom={onZoom}
            />
          ))}
        </div>

        {cards.length === 0 && allCards.length > 0 ? (
          <div className="mt-3">
            <EmptyState
              title="没有符合条件的产物"
              desc="换个关键词或切回「全部」。"
              action={
                <Button variant="outline" size="sm" className="mt-2" onClick={onClearFilter}>
                  清除筛选
                </Button>
              }
            />
          </div>
        ) : null}
      </>
    );
  }

  return null;
}