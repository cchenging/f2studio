import { Modal } from "../ui";
import { CastDrawerFooter } from "./cast/CastDrawerFooter";
import { CastDrawerHead } from "./cast/CastDrawerHead";
import { CastRowCard } from "./cast/CastRowCard";

/**
 * 定妆抽屉（从 StoryboardView 外提）：角色级、项目级参考图状态与照片墙。
 * 状态与数据加载仍由 StoryboardView 持有，这里只渲染 + 回调。
 *
 * 2026-12-22 P3 拆分：底部、头部提示、角色行、照片墙、参考集预览进 cast/ 目录。
 */
export interface CastDrawerModalProps {
  /* 开关与数据 */
  castOpen: any;
  castRows: any;
  castAct: any;
  castBusy: any;
  castFocus: any;
  castErr: any;
  castPick: any;
  castNote: any;
  castAnchor: any;
  castPhotos: any;
  refPrev: any;
  /* 回调 */
  closeCast: any;
  loadCastAgg: any;
  castAdopt: any;
  castAnchorAI: any;
  castAnchorSave: any;
  castExtraImage: any;
  castSheet: any;
  expandCastRow: any;
  setCastAnchor: any;
  setCastNote: any;
  setCastPick: any;
  setZoom: any;
}

export function CastDrawerModal(props: CastDrawerModalProps) {
  const {
    castOpen,
    castRows,
    castAct,
    castBusy,
    castFocus,
    castErr,
    castPick,
    castNote,
    castAnchor,
    castPhotos,
    refPrev,
    closeCast,
    loadCastAgg,
    castAdopt,
    castAnchorAI,
    castAnchorSave,
    castExtraImage,
    castSheet,
    expandCastRow,
    setCastAnchor,
    setCastNote,
    setCastPick,
    setZoom,
  } = props;

  return (
  <Modal
    open={castOpen}
    size="lg"
    title={`定妆抽屉 · 本集 ${castRows?.length ?? 0} 个角色${
      castRows ? (castRows.some((r: any) => !r.ready) ? ` · ${castRows.filter((r: any) => !r.ready).length} 个未就绪` : " · 全部就绪") : ""
    }`}
    onClose={() => {
      if (!castAct) closeCast();
    }}
    footer={
      <CastDrawerFooter
        castAct={castAct}
        castBusy={castBusy}
        castFocus={castFocus}
        closeCast={closeCast}
        loadCastAgg={loadCastAgg}
      />
    }
  >
    <CastDrawerHead castErr={castErr} castNote={castNote} castBusy={castBusy} castRows={castRows} />

    {(castRows ?? []).map((c: any) => {
      const expanded = castFocus === c.id;
      const acting = castAct.endsWith(`:${c.id}`);
      const photos = castPhotos[c.id] ?? [];
      const picked = castPick[c.id] || "";
      return (
        <CastRowCard
          key={c.id}
          c={c}
          expanded={expanded}
          acting={acting}
          photos={photos}
          picked={picked}
          castAct={castAct}
          castAnchor={castAnchor}
          refPrev={refPrev}
          expandCastRow={expandCastRow}
          setCastAnchor={setCastAnchor}
          castSheet={castSheet}
          castExtraImage={castExtraImage}
          castAdopt={castAdopt}
          castAnchorAI={castAnchorAI}
          castAnchorSave={castAnchorSave}
          setCastPick={setCastPick}
          setCastNote={setCastNote}
          setZoom={setZoom}
        />
      );
    })}
  </Modal>
  );
}
