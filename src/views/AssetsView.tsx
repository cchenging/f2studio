/**
 * 美术组（工作区 key: art）—— 场景 / 道具工作台。
 *
 * 部门制改造（视觉稿 docs/F2Studio_UIUX重设计_视觉稿_20261212.html「美术组」章节）：
 * - 只管场景与道具；角色 / 定妆 / 音色全部搬去角色与场景（CastingView）。
 * - 三栏工作台：左列清单（搜索 + 过滤 + 条目卡）、中部主编辑区（首屏即操作区）、右列规格栏。
 * - 就绪口径 = 名称 / 设定 / 生成提示词 / 已采用图 四项齐备；提示词走 sheet_prompt 字段。
 * - 旧的角色 tab、三视图槽位、定妆卡、genCasting/setCasting/genRef 等代码已全部移除。
 *
 * P3 拆分：本文件只做装配 —— 逻辑在 ../views/assets 的 shared / use* 层，
 * 纯渲染在 ./assets/sections（页头工具条 / 提示条 / 配乐 / 人物 / 产物网格 / 大图预览）。
 */
import { Button, EmptyState } from "../components/ui";

import { gotoWorkspace } from "./assets/shared";
import { AssetsToolbar } from "./assets/sections/AssetsToolbar";
import { AssetsNotices } from "./assets/sections/AssetsNotices";
import { AssetsBgmGrid } from "./assets/sections/AssetsBgmGrid";
import { AssetsCharacterGrid } from "./assets/sections/AssetsCharacterGrid";
import { AssetsGrid } from "./assets/sections/AssetsGrid";
import { AssetsLightbox } from "./assets/sections/AssetsLightbox";
import { AssetCreateModal } from "./assets/sections/AssetCreateModal";
import { AssetDetailModal } from "./assets/sections/AssetDetailModal";
import { AssetUsageCard } from "./assets/sections/AssetUsageCard";
import { useAssetsPage } from "./assets/useAssetsPage";
import { buildAssetHealthItems } from "../lib/health/report";

export function AssetsView() {
  const p = useAssetsPage();
  const {
    projectId, notice, clearNotice, err, setErr, keyword, setKeyword, cat, setCat,
    openZoom, zoom, setZoom, charRows, bgmRows, loading, batchBusy, batchProg,
    cards, allCards, cardCoverItems, charCards, promptMissing, catChips,
    openCreate, openCard, batchFillPrompts,
  } = p;

  /* ---------------- 空态 ---------------- */

  if (!projectId) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <EmptyState
          title="还没有选择项目"
          desc="资产库按项目查询产物。先在首页选定项目，这里就会列出该项目的全部资产。"
          action={
            <Button variant="outline" size="sm" className="mt-2" onClick={() => gotoWorkspace("projects")}>
              回首页选项目
            </Button>
          }
        />
      </div>
    );
  }

/* ---------------- 渲染 ---------------- */


  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <AssetsToolbar
        cat={cat}
        setCat={setCat}
        catChips={catChips}
        promptMissingCount={promptMissing.length}
        batchBusy={batchBusy}
        batchProg={batchProg}
        keyword={keyword}
        setKeyword={setKeyword}
        onBatchFillPrompts={() => void batchFillPrompts()}
      />

      <AssetsNotices
        notice={notice}
        err={err}
        items={buildAssetHealthItems([
          ...allCards.map((c) => c.r),
          ...charRows,
        ])}
        onClearNotice={clearNotice}
        onClearErr={() => setErr("")}
      />

      {/* 主区：产物网格（aid works-lib-grid：minmax 280 起、gap 12、行高随内容撑开） */}
      <div className="mt-4 min-h-0 flex-1 overflow-y-auto pb-1 pr-1">
        {/* NF-05：角色 / 道具引用台账（已用 / 未用 · 集数 · 镜数） */}
        <div className="mb-3">
          <AssetUsageCard projectId={projectId} />
        </div>

        {loading && !allCards.length && !charRows.length ? (
          <p className="py-10 text-center text-body text-ink-500">加载中…</p>
        ) : null}

        {cat === "bgm" ? <AssetsBgmGrid rows={bgmRows} /> : null}

        {cat === "character" ? (
          <AssetsCharacterGrid
            charCards={charCards}
            charRows={charRows}
            onZoom={openZoom}
            onClearFilter={() => {
              setCat("all");
              setKeyword("");
            }}
          />
        ) : null}

        {cat === "character" ? null : (
          <AssetsGrid
            cards={cards}
            allCards={allCards}
            loading={loading}
            coverItems={cardCoverItems}
            onOpen={openCard}
            onZoom={openZoom}
            onCreate={() => openCreate()}
            onClearFilter={() => {
              setCat("all");
              setKeyword("");
            }}
          />
        )}
      </div>

      <AssetDetailModal p={p} />

      <AssetCreateModal p={p} />

      <AssetsLightbox zoom={zoom} setZoom={setZoom} />
    </div>
  );
}
