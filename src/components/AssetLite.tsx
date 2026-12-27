import { useApp } from "../store";
import { AssetToolbar } from "./AssetToolbar";
import { ACTIONS } from "../lib/actions";

import { needsAnchor } from "../lib/assetState";
import { TITLE, type LiteKind } from "./assetLite/shared";
import { useLiteList } from "./assetLite/useLiteList";
import { useLiteDrawer } from "./assetLite/useLiteDrawer";
import { useLiteActions } from "./assetLite/useLiteActions";
import { LiteCard } from "./assetLite/sections/LiteCard";
import { LiteDrawer } from "./assetLite/sections/LiteDrawer";

/**
 * 角色与场景页的三个非角色子页：场景与多视角 / 道具与商品 / 参考视频库。
 *
 * 数据口径（设计 §5）：
 * - location / prop 一律走 `asset_list`（后端会挂 adopted_path / prompt_ready /
 *   photo_count / missing）。此前用 `db_list` 读原始表，那两张表没有 adopted_path 列，
 *   于是有图也渲染成空卡 —— 这是「有图不回显」的根因。
 * - 就绪判定由前端自算：`adopted_path` 非空即就绪（设计决定 2）。
 * - video 走 `media_asset`（kind=video），导入即用，不做出图；三类归类记在 tags。
 */
export function AssetLite({ kind, projectId }: { kind: LiteKind; projectId: string }) {
  const { error, project, episode } = useApp();

  const {
    rows, setRows, loading, err,
    keyword, setKeyword, filter, setFilter,
    busy, setBusy, prog, setProg, note, setNote,
    now, avgSec, runOf, canGen, meta, load,
    noImgCount, rowState, anchorRows, anchorMissingN, genMode, filters, filtered,
  } = useLiteList({ kind, projectId });

  const {
    openId, setOpenId, draft, setDraft, savedAt, saveErr,
    viewBusy, confirmDel, setConfirmDel, openRow, descLabel,
    openOne, closeDrawer, viewGroups, baseLabel,
    addView, adoptPhoto, uploadStill, genOne, removeVideo,
    removeItem, setVideoTag, syncOpenDraft,
  } = useLiteDrawer({ kind, projectId, project, episode, rows, setRows, load, busy, setBusy, setNote, setProg });

  const { analyze, genMissing, autoTagVideos, importVideo, createNew } = useLiteActions({
    kind,
    projectId,
    project,
    episode,
    rows,
    filter,
    busy,
    setBusy,
    setNote,
    setProg,
    load,
    syncOpenDraft,
    setOpenId,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AssetToolbar
        keyword={keyword}
        onKeyword={setKeyword}
        keywordPlaceholder={kind === "video" ? "搜视频名" : "搜名称或描述"}
        filters={filters}
        filter={filter}
        onFilter={setFilter}
        filterTitle="仅看缺项"
        styleNote={
          project?.style_prompt
            ? {
                text: String(project.style_prompt).slice(0, 12),
                onClick: () => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "settings" })),
              }
            : null
        }
        analyze={{
          label: ACTIONS.fillPrompt.label,
          busyLabel: "分析中",
          busy,
          disabled: busy || (kind === "video" ? rows.every((r) => !!r.tags.trim()) : !needsAnchor(anchorRows)),
          title: kind === "video" ? "按文件名把未归类的视频分到三类" : "给还没有提示词的条目补上提示词",
          onClick: () => void (kind === "video" ? autoTagVideos() : analyze()),
        }}
        gen={{
          label: genMode === "anchorThenGen" ? `先${ACTIONS.fillPrompt.label}再${ACTIONS.genImage.label}` : ACTIONS.genImage.label,
          count: canGen ? noImgCount : 0,
          tone: "outline",
          busy: canGen && busy,
          busyLabel: `出图中 ${prog}`,
          disabled: !canGen || busy || noImgCount === 0,
          title:
            genMode === "anchorThenGen"
              ? `有 ${anchorMissingN} 条缺提示词：先补提示词，全部成功后再逐条出图`
              : canGen
                ? "提示词齐了：直接给没图的条目出图"
                : "参考视频只入库，不出图",
          onClick: () => void genMissing(),
        }}
        primary={
          kind === "video"
            ? { label: "导入视频", busy, disabled: busy, onClick: () => void importVideo() }
            : { label: "新建", onClick: () => void createNew() }
        }
        next={{
          label: "下一步：分镜制作",
          title: "素材齐了就去排镜头",
          onClick: () => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "storyboard" })),
        }}
      />

      {note ? <p className="px-6 pt-2 text-micro text-ink-400">{note}</p> : null}
      {err || error ? (
        <p className="mx-6 mt-2 rounded-ctl bg-red-950/30 px-2 py-1 text-micro text-red-300">{err || error}</p>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-4">
        {loading ? (
          <p className="py-12 text-center text-micro text-ink-600">读取中…</p>
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-micro leading-5 text-ink-600">{meta.empty}</p>
        ) : filtered.length === 0 ? (
          <p className="py-12 text-center text-micro text-ink-600">没有符合条件的条目</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {filtered.map((r) => (
              <LiteCard
                key={r.id}
                r={r}
                kind={kind}
                canGen={canGen}
                rowState={rowState}
                openId={openId}
                openOne={openOne}
                runOf={runOf}
                avgSec={avgSec}
                now={now}
              />
            ))}
          </div>
        )}
      </div>

      {openRow ? (
        <LiteDrawer
          openRow={openRow}
          kind={kind}
          canGen={canGen}
          rowState={rowState}
          saveErr={saveErr}
          savedAt={savedAt}
          closeDrawer={closeDrawer}
          viewBusy={viewBusy}
          viewGroups={viewGroups}
          baseLabel={baseLabel}
          addView={addView}
          adoptPhoto={adoptPhoto}
          uploadStill={uploadStill}
          busy={busy}
          draft={draft}
          setDraft={setDraft}
          confirmDel={confirmDel}
          setConfirmDel={setConfirmDel}
          descLabel={descLabel}
          genOne={genOne}
          removeItem={removeItem}
          removeVideo={removeVideo}
          setVideoTag={setVideoTag}
        />
      ) : null}
    </div>
  );
}
