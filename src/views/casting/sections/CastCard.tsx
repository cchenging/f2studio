// 角色卡墙：卡片 / 列表行 / 状态徽章。纯展示，跳转由父层通过 onOpen 下发。
// P3 拆分自 views/CastingView.tsx，只移动不改逻辑。
import type { MouseEvent } from "react";
import { assetUrl } from "../../../lib/api";
import { cn } from "../../../lib/utils";
import { Thumb } from "../../../components/ui";
import { Dot } from "../../../components/casting/parts";
import { LOOK_REQUIRED_TOTAL, lookFilled, lookFromCharacter } from "../../../lib/look";
import { adoptedOf, fmtTime, missingOf, readyBadge, viewProgress, type CastRow } from "../shared";

type OpenDrawer = (id: string, focus: "" | "anchor" | "casting") => void;

/** 卡片/列表共用的就绪徽章：点了直达抽屉对应小节 */
export function ReadyBadge({ r, onJump }: { r: CastRow; onJump?: (e: MouseEvent<HTMLButtonElement>) => void }) {
  const b = readyBadge(r);
  const cls = cn(
    "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-micro",
    b.tone === "ok" ? "text-emerald-300 bg-emerald-950/70" : "font-semibold text-ink-100",
  );
  if (!onJump) {
    return (
      <span className={cls}>
        <Dot tone={b.tone === "ok" ? "ok" : "miss"} />
        {b.text}
      </span>
    );
  }
  return (
    <button type="button" title="打开抽屉并定位到对应小节" className={cn(cls, "f2-focus")} onClick={onJump}>
      <Dot tone={b.tone === "ok" ? "ok" : "miss"} />
      {b.text}
    </button>
  );
}

export function OnstageBadge({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-micro text-ink-200 bg-ink-850">
      <Dot tone="run" />
      本集出场
    </span>
  );
}

type CardProps = { r: CastRow; onstage: boolean; onOpen: OpenDrawer };

export function CastCard({ r, onstage, onOpen }: CardProps) {
  const adopted = adoptedOf(r);
  const vp = viewProgress(r);
  const t = fmtTime(r.updated_at);
  const lookN = lookFilled(lookFromCharacter(r));
  const open = () => onOpen(String(r.id), "");
  return (
    <div
      role="button"
      tabIndex={0}
      className="group relative w-full cursor-pointer overflow-hidden rounded-card bg-ink-900/60 p-4 text-left transition duration-300 hover:-translate-y-[3px] hover:bg-ink-850/80"
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === "Enter") open();
      }}
    >
      {/* 封面 4:5：有参考图就铺满；没有就是虚线空槽 + 视角刻度点，不用灰块糊弄 */}
      <div className="relative aspect-[4/5] overflow-hidden rounded-card bg-ink-950">
        <Thumb
          src={adopted ? assetUrl(adopted) : undefined}
          fill
          rounded="rounded-card"
          className={cn("border-0", !adopted && "opacity-0")}
          mockLabel=""
        />
        {/* 空槽：虚线框 + 一句话，缺图不糊成灰块 */}
        {!adopted ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center rounded-card border border-dashed border-white/12">
            <span className="text-micro text-ink-600">还没有参考图</span>
          </div>
        ) : null}
        {/* 视角刻度点：前 n 个实心 = 已出图视角数，总数为槽位数 */}
        <div className="absolute bottom-2 left-2 flex items-center gap-1">
          {Array.from({ length: vp.m }).map((_, i) => (
            <span key={i} className={cn("h-1 w-1 rounded-full", i < vp.n ? "bg-ink-200" : "bg-white/[0.14]")} />
          ))}
        </div>
        {/* 状态：右上角「文字 + 状态点」，可点直达抽屉对应小节 */}
        <div className="absolute right-2 top-2">
          <ReadyBadge
            r={r}
            onJump={(e) => {
              e.stopPropagation();
              const b = readyBadge(r);
              onOpen(String(r.id), b.tone === "ok" ? "casting" : missingOf(r).includes("prompt") ? "anchor" : "casting");
            }}
          />
        </div>
        <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex h-[34px] translate-y-[calc(100%+8px)] items-center gap-0.5 rounded-tag bg-ink-950/80 p-[3px] opacity-0 backdrop-blur-md transition duration-300 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100">
          <button
            type="button"
            className="f2-focus h-7 flex-1 rounded-tag text-micro text-ink-200 hover:bg-ink-800 hover:text-ink-100"
            onClick={(e) => {
              e.stopPropagation();
              open();
            }}
          >
            详情
          </button>
          <button
            type="button"
            className="f2-focus h-7 flex-1 rounded-tag text-micro text-ink-200 hover:bg-ink-800 hover:text-ink-100"
            onClick={(e) => {
              e.stopPropagation();
              onOpen(String(r.id), "casting");
            }}
          >
            三视图
          </button>
        </div>
      </div>
      {/* 底注：名称 + 出场 / 定位 / 视角进度 / 提示词时间 */}
      <div className="mt-3 flex items-center gap-1.5">
        <span className="min-w-0 truncate text-body font-semibold text-ink-100">{String(r.name ?? "")}</span>
        <OnstageBadge on={onstage} />
      </div>
      <div className="mt-1 flex items-center gap-1.5 text-micro text-ink-500">
        <span className="min-w-0 truncate">{String(r.role ?? "").trim() || "未填定位"}</span>
        <span
          className={cn(
            "ml-auto shrink-0 rounded px-1 tabular-nums",
            lookN >= LOOK_REQUIRED_TOTAL
              ? "bg-emerald-950/60 text-emerald-300"
              : "bg-amber-500/10 text-amber-300",
          )}
          title={
            lookN >= LOOK_REQUIRED_TOTAL
              ? "造型资料 6 项已填完整，后续重出参考图时更稳定"
              : `造型资料已填 ${lookN}/${LOOK_REQUIRED_TOTAL}，还差 ${LOOK_REQUIRED_TOTAL - lookN} 项（补充项；不影响已采用参考图用于分镜）`
          }
        >
          造型资料 {lookN}/{LOOK_REQUIRED_TOTAL}
        </span>
        <span className="shrink-0 text-ink-600">
          {vp.n}/{vp.m} 视角
        </span>
        {t ? <span className="hidden shrink-0 text-ink-700 xl:inline">{t}</span> : null}
      </div>
    </div>
  );
}

export function CastListRow({ r, onstage, onOpen }: CardProps) {
  const adopted = adoptedOf(r);
  const vp = viewProgress(r);
  const t = fmtTime(r.updated_at);
  const lookN = lookFilled(lookFromCharacter(r));
  return (
    <div
      role="button"
      tabIndex={0}
      className="flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1.5 transition hover:bg-ink-850/60 bg-ink-850"
      onClick={() => onOpen(String(r.id), "")}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen(String(r.id), "");
      }}
    >
      <Thumb src={adopted ? assetUrl(adopted) : undefined} width={36} height={36} className="shrink-0" mockLabel="无图" objectPosition="center 15%" />
      <span className="w-[120px] shrink-0 truncate text-body font-semibold text-ink-100">{String(r.name ?? "")}</span>
      <span className="shrink-0 rounded bg-white/8 px-1 text-micro text-ink-400">
        {r.gender === "male" ? "男" : r.gender === "female" ? "女" : r.gender === "other" ? "其他" : "性别未定"}
      </span>
      <span className="min-w-0 flex-1 truncate text-micro text-ink-500">{String(r.role ?? "").trim() || "未填定位"}</span>
      <span
        className={cn(
          "shrink-0 rounded px-1 text-micro tabular-nums",
          lookN >= LOOK_REQUIRED_TOTAL ? "bg-emerald-950/60 text-emerald-300" : "bg-amber-500/10 text-amber-300",
        )}
        title={
          lookN >= LOOK_REQUIRED_TOTAL
            ? "造型资料 6 项已填完整"
            : `造型资料已填 ${lookN}/${LOOK_REQUIRED_TOTAL}（补充项，不影响已采用参考图用于分镜）`
        }
      >
        造型资料 {lookN}/{LOOK_REQUIRED_TOTAL}
      </span>
      <ReadyBadge
        r={r}
        onJump={() => {
          const b = readyBadge(r);
          onOpen(String(r.id), b.tone === "ok" ? "casting" : missingOf(r).includes("prompt") ? "anchor" : "casting");
        }}
      />
      <OnstageBadge on={onstage} />
      <span className="hidden shrink-0 text-micro text-ink-500 sm:inline">
        出图 {vp.n}/{vp.m} 视角
      </span>
      {t ? <span className="hidden shrink-0 text-micro text-ink-600 md:inline">提示词 {t}</span> : null}
    </div>
  );
}
