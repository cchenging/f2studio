import { X } from "lucide-react";
import { DrawerCover } from "./DrawerCover";
import { DrawerEdit } from "./DrawerEdit";
import { DrawerViewBar } from "./DrawerViewBar";
import type { LiteKind, LiteRow } from "../shared";

interface LiteDrawerProps {
  openRow: LiteRow;
  kind: LiteKind;
  canGen: boolean;
  rowState: (r: LiteRow) => any;
  saveErr: string;
  savedAt: string;
  closeDrawer: () => void;
  viewBusy: any;
  viewGroups: any;
  baseLabel: any;
  addView: any;
  adoptPhoto: any;
  uploadStill: any;
  busy: any;
  draft: any;
  setDraft: any;
  confirmDel: any;
  setConfirmDel: any;
  descLabel: string;
  genOne: any;
  removeItem: any;
  removeVideo: any;
  setVideoTag: any;
}

/** 抽屉外壳：遮罩 + 右侧栏 + 标题行，正文三段交给 Drawer* 组件。 */
export function LiteDrawer({
  openRow,
  kind,
  canGen,
  rowState,
  saveErr,
  savedAt,
  closeDrawer,
  viewBusy,
  viewGroups,
  baseLabel,
  addView,
  adoptPhoto,
  uploadStill,
  busy,
  draft,
  setDraft,
  confirmDel,
  setConfirmDel,
  descLabel,
  genOne,
  removeItem,
  removeVideo,
  setVideoTag,
}: LiteDrawerProps) {
  return (
    <>
      <div className="fixed inset-0 z-30 bg-ink-950/40" onClick={closeDrawer} />
      <aside className="f2-drawer-in fixed bottom-0 right-0 top-9 z-40 flex w-[480px] max-w-[94vw] flex-col overflow-hidden rounded-tl-[16px] bg-ink-900 shadow-2xl ring-1 ring-white/8">
            <div className="flex h-12 shrink-0 items-center gap-2 px-6">
              <span className="min-w-0 flex-1 truncate text-title font-medium text-ink-100">{openRow.name}</span>
              {saveErr ? (
                <span className="shrink-0 text-micro text-red-300" title={saveErr}>
                  保存失败
                </span>
              ) : savedAt ? (
                <span className="shrink-0 text-micro tabular-nums text-ink-500">已保存 {savedAt}</span>
              ) : null}
              <button
                type="button"
                title="关闭"
                onClick={closeDrawer}
                className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-ctl text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
              >
                <X size={14} />
              </button>
            </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">
          <DrawerCover openRow={openRow} kind={kind} canGen={canGen} rowState={rowState} />
          <DrawerViewBar
            canGen={canGen}
            viewBusy={viewBusy}
            viewGroups={viewGroups}
            baseLabel={baseLabel}
            addView={addView}
            adoptPhoto={adoptPhoto}
            uploadStill={uploadStill}
          />
          <DrawerEdit
            openRow={openRow}
            kind={kind}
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
        </div>
      </aside>
    </>
  );
}
