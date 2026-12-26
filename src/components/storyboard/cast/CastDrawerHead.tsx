import { Loader2 } from "lucide-react";

/** 抽屉正文头部：口径说明、错误 / 成功提示、加载态、空态。 */
export function CastDrawerHead({
  castErr,
  castNote,
  castBusy,
  castRows,
}: {
  castErr: any;
  castNote: any;
  castBusy: any;
  castRows: any;
}) {
  return (
    <>
    <p className="text-micro leading-5 text-ink-500">
      参考图是**角色级、项目级**的：这里每个角色只出现一次，改一次全项目生效。判定依据是
      「casting_ref 或照片表 adopted=1」，不看 ref_images（候选图不代表选过）。
    </p>

    {castErr ? (
      <div className="rounded border border-red-900/60 bg-red-950/20 px-2 py-1.5 text-micro leading-5 text-red-300">
        {castErr}
      </div>
    ) : null}
    {castNote ? (
      <div className="rounded border border-emerald-900/60 bg-emerald-950/20 px-2 py-1.5 text-micro leading-5 text-emerald-300">
        {castNote}
      </div>
    ) : null}

    {castBusy && !castRows ? (
      <div className="flex items-center gap-2 px-1 py-6 text-note text-ink-400">
        <Loader2 size={14} className="animate-spin" /> 正在汇总本集角色…
      </div>
    ) : null}

    {castRows && castRows.length === 0 ? (
      <div className="rounded border border-dashed border-ink-800 px-2 py-4 text-micro text-ink-500">
        本集镜头还没有绑定任何角色：先在镜头卡上选角色（或上方「按角色名回填」），再回来设参考图。
      </div>
    ) : null}
    </>
  );
}
