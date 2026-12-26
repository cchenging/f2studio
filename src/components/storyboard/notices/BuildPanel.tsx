/** 本集批量重组统计与重组错误：口径与后端 stats 一一对应，只在跑过一次后出现。 */
export function BuildPanel({
  epBuild,
  epBuildErr,
  setEpBuild,
  stale,
}: {
  epBuild: any;
  epBuildErr: any;
  setEpBuild: any;
  stale: any;
}) {
  return (
    <>
  {/* P7-2 本集批量重组的统计（只在跑过一次后出现；口径与后端 stats 一一对应） */}
  {epBuild ? (
    <div className="rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-micro leading-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-400">
        <span className="rounded border border-ink-700 px-1.5 py-0.5 text-micro text-ink-300">
          本集重组 · {epBuild.target === "video" ? "生视频" : "出图"} ·{" "}
          {epBuild.only === "all" ? "全部重装" : epBuild.only === "stale" ? "只重装过期的" : "只补空的"}
        </span>
        <span className="text-emerald-400/90">写入 {epBuild.stats.written} 镜</span>
        <span className="text-amber-400/90">跳过手改 {epBuild.stats.skipped_manual} 镜</span>
        <span className="text-ink-500">跳过已删 {epBuild.stats.skipped_deleted} 镜</span>
        <span className="text-ink-500">
          未命中范围 {Math.max(0, epBuild.stats.skipped - epBuild.stats.skipped_manual)} 镜
        </span>
        <span>
          字数 {epBuild.stats.len_min}~{epBuild.stats.len_max}（目标 {epBuild.stats.band.min}-
          {epBuild.stats.band.max}）· 达标 {Math.round(epBuild.stats.in_range_ratio * 100)}%
        </span>
        {epBuild.stats.failed > 0 ? <span className="text-red-400">失败 {epBuild.stats.failed} 镜</span> : null}
        <button
          className="ml-auto text-ink-500 underline decoration-dotted hover:text-ink-300"
          onClick={() => setEpBuild(null)}
          title="关掉这条统计（不影响已写入内容）"
        >
          收起
        </button>
      </div>
      {epBuild.rows.filter((r: any) => !r.ok || (r.issues?.length ?? 0) > 0).length > 0 ? (
        <ul className="mt-1 space-y-0.5 text-amber-400/90">
          {epBuild.rows
            .filter((r: any) => !r.ok || (r.issues?.length ?? 0) > 0)
            .slice(0, 5)
            .map((r: any) => (
              <li key={r.shot_id}>
                第 {Number(r.index_no ?? 0)} 镜：{(r.issues ?? []).join("；") || "体检未通过"}
              </li>
            ))}
        </ul>
      ) : null}
    </div>
  ) : null}

  {epBuildErr ? (
    <div className="rounded-md border border-red-900/60 bg-red-950/20 px-3 py-2 text-micro leading-5 text-red-300">
      {epBuildErr}
    </div>
  ) : null}
    </>
  );
}
