/**
 * 角色与场景页弹窗编排：补视角、手动勾选出场角色、图片查看（P3 拆分自 views/CastingView.tsx）
 *
 * 纯展示：开关与数据全由 props 下发。
 */
import { ACTIONS, actionLabel } from "../../../lib/actions";
import { Button, Input, Lightbox, Modal, Textarea, Thumb } from "../../../components/ui";
import { Dot } from "../../../components/casting/parts";
import { Loader2, Wand2 } from "lucide-react";
import { SLOT_KEYS, adoptedOf } from "../shared";
import { SubmitForecast } from "../../../components/SubmitForecast";
import { assetUrl } from "../../../lib/api";
import type { CastingPage } from "../useCastingPage";

type CastModalsProps = Pick<CastingPage, 
  | "addView"
  | "clearPick"
  | "current"
  | "episode"
  | "genOne"
  | "genPlan"
  | "pickIds"
  | "pickOpen"
  | "planBusy"
  | "removeView"
  | "renameView"
  | "rows"
  | "savePick"
  | "setPickOpen"
  | "setViewsModal"
  | "setZoom"
  | "togglePick"
  | "updateView"
  | "viewBusy"
  | "views"
  | "viewsModal"
  | "weakHit"
  | "zoom">;

export function CastModals(p: CastModalsProps) {
  const { addView, clearPick, current, episode, genOne, genPlan, pickIds, pickOpen, planBusy, removeView,
    renameView, rows, savePick, setPickOpen, setViewsModal, setZoom, togglePick, updateView, viewBusy,
    views, viewsModal, weakHit, zoom,
  } = p;
  return (
    <>
      {/* 补视角弹窗 */}
      <Modal
        size="lg"
        open={viewsModal && !!current}
        title={`补视角 · ${String(current?.name ?? "")}`}
        onClose={() => setViewsModal(false)}
        footer={
          <Button variant="ghost" onClick={() => setViewsModal(false)}>
            关闭
          </Button>
        }
      >
        <div className="space-y-2">
          <SubmitForecast kind="text" tasks={planBusy ? null : 1} unit="次" note="补齐提示词会用一次文本生成，把空视角的提示词补上" />
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="outline" disabled={planBusy || !current} onClick={() => current && void genPlan(current)}>
              {planBusy ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />}
              {planBusy ? "补齐中…" : "补齐提示词"}
            </Button>
            <span className="text-micro text-ink-500">正面 / 3⁄4 侧 / 背面三槽之外的面部特写、服饰细节在这里补</span>
          </div>
          {views.map((v) => {
            const inSlot = (SLOT_KEYS as readonly string[]).includes(v.key);
            return (
              <div key={v.key} className="space-y-1 rounded p-2 bg-ink-850">
                <div className="flex items-center gap-2">
                  <Dot tone={v.image ? "ok" : String(v.prompt ?? "").trim() ? "run" : "miss"} />
                  {inSlot ? (
                    <span className="text-body text-ink-100">
                      {v.label ?? v.key}
                      <span className="ml-1 text-micro text-ink-600">（固定视角）</span>
                    </span>
                  ) : (
                    <Input
                      className="h-6 w-[150px] text-micro"
                      value={String(v.label ?? "")}
                      placeholder="视角名，如「半身近景」"
                      onChange={(e) => renameView(v.key, e.target.value)}
                    />
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="ml-auto"
                    disabled={viewBusy === v.key || !current}
                    onClick={() => current && void genOne(current, v)}
                  >
                    {viewBusy === v.key ? <Loader2 size={12} className="animate-spin" /> : null}
                    {viewBusy === v.key ? "出图中…" : v.image ? actionLabel("genImage", "regen") : ACTIONS.genImage.label}
                  </Button>
                  {inSlot ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      title="删掉这个自定义视角"
                      className="text-red-400/80 hover:text-red-300"
                      onClick={() => removeView(v.key)}
                    >
                      ×
                    </Button>
                  )}
                </div>
                <Textarea
                  rows={2}
                  className="text-micro leading-5"
                  value={String(v.prompt ?? "")}
                  placeholder={inSlot ? "三槽出图用固定提示词，这里可留空" : "例如：面部特写，正面平视，中性表情，纯色背景"}
                  onChange={(e) => updateView(v.key, e.target.value)}
                />
                {v.image ? <div className="break-all text-micro text-emerald-400/90">已有图：{String(v.image)}</div> : null}
              </div>
            );
          })}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button size="sm" variant="outline" onClick={addView}>
              + 新增视角
            </Button>
            <span className="text-micro text-ink-600">
              数量不限：想出几张就加几个；每个视角单独写提示词，出完在参考图区挑一张当基准
            </span>
          </div>
        </div>
      </Modal>

      {/* 手动勾选出场角色 */}
      <Modal
        size="lg"
        open={pickOpen}
        title={`手动勾选本集出场角色 · 第 ${Number(episode?.index_no ?? 0)} 集`}
        onClose={() => setPickOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={clearPick}>
              清除覆盖
            </Button>
            <Button variant="primary" onClick={savePick}>
              保存勾选（{pickIds.length}）
            </Button>
          </>
        }
      >
        <div className="space-y-1">
          {rows.length === 0 ? (
            <p className="text-micro text-ink-500">这个项目还没有角色。</p>
          ) : (
            rows.map((c) => {
              const on = pickIds.includes(String(c.id));
              return (
                <label key={String(c.id)} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 transition hover:bg-ink-850">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => togglePick(String(c.id))}
                    className="h-4 w-4 accent-emerald-500"
                  />
                  <Thumb src={adoptedOf(c) ? assetUrl(adoptedOf(c)) : undefined} width={32} height={32} className="shrink-0" mockLabel="无图" objectPosition="center 15%" />
                  <span className="text-body text-ink-100">{String(c.name ?? "")}</span>
                  <span className="min-w-0 flex-1 truncate text-micro text-ink-500">{String(c.role ?? "").trim()}</span>
                  {weakHit(c) ? <span className="shrink-0 text-micro text-emerald-300">正文命中</span> : null}
                </label>
              );
            })
          )}
          <p className="pt-1 text-micro text-ink-600">
            勾选结果只保存在浏览器 localStorage（按 项目+集），不上传后端；清除后回到正文弱匹配。
          </p>
        </div>
      </Modal>

      <Lightbox
        items={zoom?.items}
        index={zoom?.index ?? 0}
        onIndexChange={(next) => setZoom((z) => (z ? { ...z, index: next } : z))}
        onClose={() => setZoom(null)}
      />
    </>
  );
}
