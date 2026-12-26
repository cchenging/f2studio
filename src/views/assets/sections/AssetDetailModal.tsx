/** 美术组详情弹层：条目设定 / 提示词 / 采用图 / 就绪状态 / 跨集复用（从 AssetsView 抽出，逻辑零改动）。 */
import { Button, Card, Field, Input, Modal, SectionTitle, Textarea, Thumb } from "../../../components/ui";
import { assetUrl } from "../../../lib/api";
import { ACTIONS } from "../../../lib/actions";
import { fmtTime, PROMPT_MAX, PROMPT_MIN } from "../shared";
import type { AssetsPage } from "../useAssetsPage";

export function AssetDetailModal({ p }: { p: AssetsPage }) {
  const { kind, panelOpen, setPanelOpen, draft, setDraft, photos, usage, sheetBusy, imgBusy, batchBusy, openZoom, rows, selected, noun, promptLen, promptInRange, adoptedPath, photoItems, parts, saveMeta, savePrompt, genPrompt, genImage, adoptPhoto, removeItem, jumpToShot, adoptedPhotoId } = p;

  return (
  <Modal
    open={panelOpen && Boolean(selected)}
    title={`${String(selected?.name ?? "").trim() || "未命名"} · ${kind === "location" ? "场景" : "道具"}`}
    onClose={() => setPanelOpen(false)}
    size="lg"
    footer={
      <>
        <Button variant="ghost" size="sm" onClick={() => setPanelOpen(false)}>
          关闭
        </Button>
        {/* 制作动作（出图/生成提示词）统一在角色与场景页做，这里只负责查看与维护 */}
        <Button
          variant="outline"
          size="sm"
          title="资产库只做台账与维护；出图、生成提示词请在角色与场景页进行"
          onClick={() => {
            setPanelOpen(false);
            window.dispatchEvent(new CustomEvent("f2-goto", { detail: "casting" }));
          }}
        >
          去角色与场景出图
        </Button>
      </>
    }
  >
    {!selected ? (
      <p className="py-6 text-center text-micro text-ink-500">条目已不存在</p>
    ) : (
      <>
        <Card className="space-y-3 p-3">
          <SectionTitle band extra={<span className="text-micro text-ink-500">{noun} · 设定</span>}>
            条目设定
          </SectionTitle>
          <Field label="名称" hint="改名会同步到分镜提示词的提示词引用">
            <Input
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              onBlur={() => void saveMeta()}
              placeholder={kind === "location" ? "如：废弃地铁站台" : "如：爷爷的旧怀表"}
              className="text-body"
            />
          </Field>
          <Field
            label={kind === "location" ? "空间陈设" : "外观"}
            hint="写具体可见的东西：布局、材质、新旧、标志性物件"
          >
            <Textarea
              rows={2}
              value={draft.appearance}
              onChange={(e) => setDraft((d) => ({ ...d, appearance: e.target.value }))}
              onBlur={() => void saveMeta()}
              placeholder={
                kind === "location" ? "站台尽头裂开的地砖，锈迹斑斑的闸机…" : "黄铜表壳磨得发亮，表盘有一道裂纹…"
              }
              className="text-body"
            />
          </Field>
          <Field
            label={kind === "location" ? "氛围基调" : "功能用途"}
            hint={kind === "location" ? "光线、冷暖、声音感——镜头出图时靠它定调" : "在剧情里起什么作用，贯穿哪条线"}
          >
            <Textarea
              rows={2}
              value={draft.extra}
              onChange={(e) => setDraft((d) => ({ ...d, extra: e.target.value }))}
              onBlur={() => void saveMeta()}
              placeholder={kind === "location" ? "冷白顶灯忽明忽暗，回声很空" : "跨界护体，主角每次穿越都带着它"}
              className="text-body"
            />
          </Field>
        </Card>

        <Card className="space-y-2.5 p-3">
          <SectionTitle extra={<span className="text-micro text-ink-500">一致性提示词 · 跨镜复用以这句为准</span>}>
            生成提示词
          </SectionTitle>
          <Textarea
            rows={4}
            value={draft.sheet_prompt}
            onChange={(e) => setDraft((d) => ({ ...d, sheet_prompt: e.target.value }))}
            onBlur={() => void savePrompt()}
            placeholder="把不可变的外观压成一句话（40–70 字提示词），再补视角与质感；出图与分镜引用都以这句为准"
            className="text-body leading-relaxed"
          />
          <div className="flex items-center gap-2">
            <span className={`text-micro ${promptInRange ? "text-emerald-300" : "text-ink-500"}`}>
              {promptLen} 字 · 建议 {PROMPT_MIN}–{PROMPT_MAX}
            </span>
            <Button variant="ghost" size="sm" disabled={sheetBusy || batchBusy} onClick={() => void genPrompt()}>
              {sheetBusy ? "生成中…" : "用名称+设定生成"}
            </Button>
          </div>
        </Card>

        <Card className="space-y-2.5 p-3">
          <SectionTitle
            extra={
              photos.length ? (
                <span className="text-micro text-ink-500">
                  {photos.length} 张候选 · {adoptedPath ? "已采用 1 张" : "未采用"}
                </span>
              ) : null
            }
          >
            采用图
          </SectionTitle>
          {adoptedPath ? (
            <Thumb
              src={assetUrl(adoptedPath)}
              width={440}
              height={264}
              rounded="rounded-card"
              onExpand={() => openZoom(photoItems, assetUrl(adoptedPath))}
              className="mx-auto"
            />
          ) : (
            <div className="flex h-32 items-center justify-center rounded-card text-micro text-ink-500 bg-ink-850">
              还没有采用图：点「出图」生成候选，再在下方候选行里点「采用」
            </div>
          )}
          <div className="flex gap-2 overflow-x-auto pb-1">
            {photos.map((p) => {
              const isAdopted = p.adopted === 1 || String(p.id) === adoptedPhotoId;
              return (
                <div key={p.id} className="flex shrink-0 flex-col items-center gap-1">
                  <Thumb
                    src={assetUrl(p.path)}
                    width={132}
                    height={82}
                    rounded="rounded"
                    onExpand={() => openZoom(photoItems, assetUrl(p.path))}
                  />
                  {isAdopted ? (
                    <span className="text-micro text-emerald-300">已采用</span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-micro"
                      onClick={() => void adoptPhoto(p)}
                    >
                      采用
                    </Button>
                  )}
                </div>
              );
            })}
            {!photos.length ? <span className="py-4 text-micro text-ink-500">还没有候选图</span> : null}
          </div>
        </Card>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Card className="p-3">
            <SectionTitle>就绪状态</SectionTitle>
            {!parts ? (
              <p className="mt-2 text-micro text-ink-500">暂无数据。</p>
            ) : (
              <>
                <ul className="mt-2 space-y-1.5">
                  {(
                    [
                      { label: "名称", ok: parts.name },
                      { label: "设定", ok: parts.setting },
                      { label: "提示词", ok: parts.prompt },
                      { label: "已采用图", ok: parts.img },
                    ] as const
                  ).map((it) => (
                    <li key={it.label} className="flex items-center gap-2">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${it.ok ? "bg-emerald-400" : "bg-ink-600"}`}
                      />
                      <span className={`text-body ${it.ok ? "text-ink-200" : "text-ink-500"}`}>{it.label}</span>
                      {!it.ok ? <span className="ml-auto text-micro text-ink-600">缺</span> : null}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-micro text-ink-500">四项齐备才算就绪。</p>
              </>
            )}
          </Card>

          <Card className="p-3">
            <SectionTitle>跨集复用</SectionTitle>
            {kind === "prop" || usage === null ? (
              <p className="mt-2 text-micro text-ink-500">
                {selected ? `最近更新于 ${fmtTime(selected.updated_at)}。道具暂无逐镜引用统计。` : "—"}
              </p>
            ) : usage.length ? (
              <ul className="mt-2 space-y-1.5">
                {usage.map(({ ep, shots }) => (
                  <li key={ep.id} className="flex items-center gap-2">
                    <span className="text-body text-ink-200">第 {ep.index_no} 集</span>
                    <span className="text-micro text-ink-500">{shots.length} 镜</span>
                    <span className="ml-auto flex gap-1">
                      {shots.slice(0, 4).map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => jumpToShot(ep, n)}
                          title={`跳到第 ${n} 镜`}
                          className="rounded px-1 text-micro text-ink-400 transition-colors hover:text-ink-100 bg-ink-850"
                        >
                          {n}
                        </button>
                      ))}
                      {shots.length > 4 ? <span className="text-micro text-ink-600">+{shots.length - 4}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-micro text-ink-500">
                暂无镜头引用{selected ? `；最近更新于 ${fmtTime(selected.updated_at)}` : ""}。
              </p>
            )}
          </Card>
        </div>

        <Card className="flex flex-wrap items-center gap-2 p-3">
          <span className="text-micro text-ink-500">
            创建于 {fmtTime(selected.created_at)} · 更新于 {fmtTime(selected.updated_at)}
          </span>
          <Button variant="outline" size="sm" className="ml-auto" onClick={() => void removeItem()}>
            删除这个{noun}
          </Button>
        </Card>
      </>
    )}
  </Modal>
  );
}
