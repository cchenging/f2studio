import { Check, ChevronDown, Loader2, Plus, ShieldCheck, Sparkles, Wand2 } from "lucide-react";
import { Button, Textarea } from "../../ui";
import { cn } from "../../../lib/utils";
import { ACTIONS, actionLabel } from "../../../lib/actions";
import { CastPhotoWall } from "./CastPhotoWall";
import { RefPreview } from "./RefPreview";

/** 单个角色行：状态摘要可折叠，展开后是提示词编辑、动作按钮、照片墙与参考集预览。 */
export function CastRowCard({
  c,
  expanded,
  acting,
  photos,
  picked,
  castAct,
  castAnchor,
  refPrev,
  expandCastRow,
  setCastAnchor,
  castSheet,
  castExtraImage,
  castAdopt,
  castAnchorAI,
  castAnchorSave,
  setCastPick,
  setCastNote,
  setZoom,
}: {
  c: any;
  expanded: any;
  acting: any;
  photos: any;
  picked: any;
  castAct: any;
  castAnchor: any;
  refPrev: any;
  expandCastRow: any;
  setCastAnchor: any;
  castSheet: any;
  castExtraImage: any;
  castAdopt: any;
  castAnchorAI: any;
  castAnchorSave: any;
  setCastPick: any;
  setCastNote: any;
  setZoom: any;
}) {
  return (
        <div
          className={cn(
            "rounded border bg-ink-950/30 px-2 py-2",
            expanded ? "border-ember-500/50" : "border-ink-800",
          )}
        >
          <button
            type="button"
            className="flex w-full flex-wrap items-center gap-2 text-left text-note"
            onClick={() => void expandCastRow(c.id)}
            title="展开：照片墙 / 提示词编辑 / 参考集预览"
          >
            <span
              className={cn(
                "inline-block h-2 w-2 shrink-0 rounded-full",
                c.ready ? "bg-emerald-400" : "bg-amber-400",
              )}
              title={c.ready ? "已就绪：有提示词 + 已采用参考图" : "未就绪"}
            />
            <span className="text-ink-100">{c.name}</span>
            {c.role ? <span className="text-ink-500">{c.role}</span> : null}
            <span
              className={cn(
                "rounded border px-1.5 py-0.5 text-micro",
                c.casting_adopted ? "border-emerald-900/60 text-emerald-400/90" : "border-amber-900/70 text-amber-400",
              )}
            >
              {c.casting_adopted ? "已采用参考图" : "未采用参考图"}
            </span>
            <span className={c.prompt_ready ? "text-ink-500" : "text-red-400"}>
              {c.prompt_ready ? `提示词 ${c.anchor.length} 字` : "缺提示词"}
            </span>
            <span className="text-ink-500">
              照片 {c.photo_count}
              {c.adopted_path ? " · 参考图：1 张" : ""}
            </span>
            <span className="min-w-0 flex-1 truncate text-ink-600" title={c.shotNos.map((n: any) => `第${n}镜`).join("、")}>
              {c.shotNos.length > 0
                ? `本集 ${c.shotNos.length} 镜在用：第 ${c.shotNos.slice(0, 8).join("、")} 镜${c.shotNos.length > 8 ? " …" : ""}`
                : "本集镜头没用它（门禁里列出的角色）"}
            </span>
            <ChevronDown size={12} className={cn("shrink-0 text-ink-500", expanded && "rotate-180")} />
          </button>

          {expanded ? (
            <div className="mt-2 space-y-2 border-t border-ink-800 pt-2">
              {/* 提示词：可就地改，也可以让模型重写 */}
              <Textarea
                rows={2}
                value={castAnchor[c.id] ?? ""}
                placeholder="一致性提示词：一句话描述不可变外观，提示词原句会逐字进提示词"
                onChange={(e: any) => setCastAnchor((m: any) => ({ ...m, [c.id]: e.target.value }))}
              />
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-1.5 text-micro"
                  disabled={acting}
                  onClick={() => void castSheet(c)}
                  title="按视角计划出三视图（缺视角提示词会先生成计划），结果进照片墙"
                >
                  {castAct === `sheet:${c.id}` ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} 出三视图
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-1.5 text-micro"
                  disabled={acting}
                  onClick={() => void castExtraImage(c)}
                  title="单视角出图：补一张参考图进照片墙（不改当前已采用的参考图）"
                >
                  {castAct === `image:${c.id}` ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />} 补参考图
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-1.5 text-micro"
                  disabled={acting || !picked}
                  onClick={() => void castAdopt(c)}
                  title={picked ? `把选中的这张设为参考图（全项目生效）` : "先点一张缩略图选中，再点这里设为参考图"}
                >
                  {castAct === `adopt:${c.id}` ? <Loader2 size={12} className="animate-spin" /> : <ShieldCheck size={12} />} 设为参考图
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-1.5 text-micro"
                  disabled={acting}
                  onClick={() => void castAnchorAI(c)}
                  title="让模型按本片风格重写这条提示词（写回 character.sheet_prompt）"
                >
                  {castAct === `anchor:${c.id}` ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} {ACTIONS.fillPrompt.label}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-1.5 text-micro"
                  disabled={acting || !String(castAnchor[c.id] ?? "").trim()}
                  onClick={() => void castAnchorSave(c)}
                  title="保存手改后的提示词"
                >
                  <Check size={12} /> 保存提示词
                </Button>
                <span className="text-micro text-ink-600">
                  {picked ? `已选图：${picked.split(/[\\/]/).pop()}` : "点下方缩略图选一张 → 设为参考图"}
                </span>
              </div>
              <CastPhotoWall
                photos={photos}
                picked={picked}
                charId={c.id}
                charName={c.name}
                setCastPick={setCastPick}
                setCastNote={setCastNote}
                setZoom={setZoom}
              />

              {/* 参考集预览（用本集第一张用到该角色的镜头做代表） */}
              <RefPreview refPrev={refPrev} setZoom={setZoom} />
            </div>
          ) : null}
        </div>
  );
}
