/** 美术组页头 + 工具条：标题、分类 chips、批量补齐提示词、搜索框（从 AssetsView 抽出，逻辑零改动）。 */
import { Search } from "lucide-react";
import { Button, Input } from "../../../components/ui";
import type { CatKey } from "../shared";

export function AssetsToolbar({
  cat,
  setCat,
  catChips,
  promptMissingCount,
  batchBusy,
  batchProg,
  keyword,
  setKeyword,
  onBatchFillPrompts,
}: {
  cat: CatKey;
  setCat: (k: CatKey) => void;
  catChips: { key: CatKey; label: string; count: number }[];
  promptMissingCount: number;
  batchBusy: boolean;
  batchProg: string;
  keyword: string;
  setKeyword: (v: string) => void;
  onBatchFillPrompts: () => void;
}) {
  return (
    <>
      {/* 页头：aid works-lib-header（margin 8 0 18，标题 22px / 600 / letter-spacing .02em） */}
      <header className="mt-2 mb-[18px] shrink-0">
        <h1 className="text-display font-semibold tracking-[0.02em] text-ink-100">资产库</h1>
      </header>

      {/* 工具条（aid works-lib-toolbar：gap 16，左 tabs，右搜索 260×36） */}
      <div className="mb-[18px] flex shrink-0 flex-wrap items-center gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {catChips.map((c) => {
            const active = cat === c.key;
            return (
              <button
                key={c.key}
                type="button"
                onClick={() => setCat(c.key)}
                className={`f2-focus h-[34px] shrink-0 rounded-tag px-3 text-body transition-colors ${
                  active ? "bg-white/10 text-ink-100" : "text-ink-400 hover:bg-white/[0.06] hover:text-ink-200"
                }`}
              >
                {c.label}
                <span className={`ml-1.5 text-micro ${active ? "text-ink-300" : "text-ink-500"}`}>{c.count}</span>
              </button>
            );
          })}
        </div>

        {promptMissingCount > 0 ? (
          <Button variant="ghost" size="sm" className="shrink-0" disabled={batchBusy} onClick={onBatchFillPrompts}>
            {batchBusy ? `补齐提示词中（${batchProg}）` : `批量补齐提示词（${promptMissingCount}）`}
          </Button>
        ) : null}

        <div className="relative h-9 w-[260px] shrink-0">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索资产"
            className="h-9 w-full rounded-card border-0 bg-white/[0.06] pl-9 pr-3 text-body placeholder:text-ink-500 focus-visible:bg-white/[0.09]"
          />
        </div>
      </div>
    </>
  );
}