/** 零散提示：未绑定角色、脚本过期、孤儿镜头、图片错误、配音提示。 */
import { Loader2, UserPlus, Wand2 } from "lucide-react";
import { Button } from "../../ui";

export function NoticeStrip({
  shots,
  splitBusy,
  unboundCount,
  stale,
  staleShots,
  batch,
  buildPreview,
  orphans,
  setOrphans,
  imgErr,
  ttsNote,
  openRebind,
}: {
  shots: any;
  splitBusy: any;
  unboundCount: any;
  stale: any;
  staleShots: any;
  batch: any;
  buildPreview: any;
  orphans: any;
  setOrphans: any;
  imgErr: any;
  ttsNote: any;
  openRebind: any;
}) {
  return (
    <>
  {unboundCount > 0 ? (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-ink-700 bg-ink-900/60 px-3 py-2 text-note leading-5 text-ink-300">
      <span className="min-w-0 flex-1">
        本集有 {unboundCount}/{shots.length} 个镜头没有角色关联，门禁对它们无从判定。
        可以按「镜头描述 + 台词」里的角色名把这些关联补回来：默认只补空绑定（已有的一律不动），先给清单、你确认后才写库。
      </span>
      <Button
        size="sm"
        className="shrink-0"
        onClick={openRebind}
        title="按镜头描述/台词中的角色名匹配，回填 shot.character_ids"
      >
        <UserPlus size={12} /> 按角色名回填关联
      </Button>
    </div>
  ) : null}

  {stale ? (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-900/70 bg-amber-950/30 px-3 py-2 text-note leading-5 text-amber-300">
      <span className="min-w-0 flex-1">
        本集正文已变更，分镜可能已过期（{staleShots.length}/{shots.length} 个镜头基于旧正文）。
        重新拆镜默认保留已有出图/配音，只有对不上的旧产物会被列出来。
      </span>
      <Button size="sm" disabled={splitBusy || !!batch} title="按当前已保存的正文重新拆本集镜（走保留产物的重建流程）" onClick={() => void buildPreview()}>
        {splitBusy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} 重新拆本集镜
      </Button>
    </div>
  ) : null}

  {orphans.length > 0 ? (
    <div className="rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-note leading-5 text-ink-400">
      <div className="flex items-center gap-2">
        <span className="font-medium text-ink-300">未挂载产物 {orphans.length} 个</span>
        <span className="text-ink-600">重建后没能对齐到新镜头，文件仍在磁盘、未删除</span>
        <button className="ml-auto text-ink-500 underline" onClick={() => setOrphans([])}>
          清除列表
        </button>
      </div>
      <ul className="mt-1 max-h-28 overflow-auto">
        {orphans.slice(0, 20).map((o: any, k: any) => (
          <li key={k} className="truncate font-mono text-micro">
            第{o.index_no}集旧镜头 · {o.kind} · {o.path}
          </li>
        ))}
      </ul>
    </div>
  ) : null}

  {imgErr ? (
    <div className="rounded-tag border border-ink-700 bg-ink-850/40 px-3 py-2 text-note leading-5 text-ink-100">{imgErr}</div>
  ) : null}

  {ttsNote ? (
    <div className="rounded-md border border-ink-700 bg-ink-850/60 px-3 py-2 text-note leading-5 text-ink-300">{ttsNote}</div>
  ) : null}
    </>
  );
}
