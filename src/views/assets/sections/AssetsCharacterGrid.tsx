/** 美术组人物参考图分类：角色表只读卡片网格 + 空态（从 AssetsView 抽出，逻辑零改动）。 */
import { ArrowUpRight } from "lucide-react";
import { assetUrl } from "../../../lib/api";
import { Button, EmptyState, type LightboxItem } from "../../../components/ui";
import type { CharRow } from "../shared";

export function AssetsCharacterGrid({
  charCards,
  charRows,
  onZoom,
  onClearFilter,
}: {
  charCards: CharRow[];
  charRows: CharRow[];
  onZoom: (items: LightboxItem[], target?: string) => void;
  onClearFilter: () => void;
}) {
  if (!charCards.length) {
    return (
      <EmptyState
        title={charRows.length ? "没有符合条件的人物" : "还没有人物参考图"}
        desc={charRows.length ? "换个关键词或切回「全部」。" : "该项目还没有人物参考图产物。"}
        action={
          <Button variant="outline" size="sm" className="mt-2" onClick={onClearFilter}>
            清除筛选
          </Button>
        }
      />
    );
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,190px),1fr))] gap-3">
      {charCards.map((r) => {
        const nm = String(r.name ?? "").trim() || "未命名";
        const cover = String(r.adopted_path ?? "").trim() || String(r.casting_ref ?? "").trim();
        return (
          <button
            key={r.id}
            type="button"
            onClick={() => {
              if (!cover) return;
              const list: LightboxItem[] = charCards
                .map((c) => ({
                  path: String(c.adopted_path ?? "").trim() || String(c.casting_ref ?? "").trim(),
                  name: String(c.name ?? "").trim() || "未命名",
                }))
                .filter((x) => x.path)
                .map((x) => ({ src: assetUrl(x.path), caption: `${x.name} · 人物参考图` }));
              onZoom(list.length ? list : [{ src: assetUrl(cover), caption: `${nm} · 人物参考图` }], assetUrl(cover));
            }}
            title={`${nm} · 人物参考图`}
            className="f2-focus group flex flex-col overflow-hidden rounded-card bg-white/[0.03] text-left transition-colors duration-300 hover:-translate-y-[3px] hover:bg-white/[0.07]"
          >
            <span className="relative block aspect-[16/10] max-h-[148px] w-full shrink-0 overflow-hidden bg-ink-900">
              {cover ? (
                <img
                  src={assetUrl(cover)}
                  alt={nm}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex h-full w-full items-center justify-center text-body text-ink-600">
                  未采用参考图
                </span>
              )}
              <span className="absolute left-2.5 top-2 rounded-full bg-black/55 px-2 py-[3px] text-micro leading-tight text-ink-200">
                人物参考图
              </span>
              <span className="absolute right-2.5 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-ink-950/85 text-ink-200 opacity-0 transition-opacity group-hover:opacity-100">
                <ArrowUpRight size={15} />
              </span>
            </span>
            <span className="flex h-[68px] flex-col justify-center gap-1 px-3">
              <span className="truncate text-title font-semibold leading-[1.35] text-ink-100">{nm}</span>
              <span className="flex items-center gap-2 text-micro">
                <span className="shrink-0 text-ink-500">类型: 人物</span>
                <span className="ml-auto flex shrink-0 items-center gap-1">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${cover ? "bg-emerald-400" : "bg-ink-600"}`} />
                  <span className={cover ? "text-ink-400" : "text-ink-500"}>{cover ? "已采用参考图" : "未采用参考图"}</span>
                </span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}