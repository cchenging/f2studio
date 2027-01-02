/**
 * 角色详情抽屉：向左加宽、左右分栏、全部平铺无折叠。
 * 左栏 56%＝图片展示（三视图 + 局部细节 4-6 格）+ 图片生成设置 + 角色设计提示词；
 * 右栏 44%＝9 行角色信息卡 + 配音·音色 + 平铺删除角色。
 */
import { CastSheetCard, ImageSettingsCard, PromptCard, CharacterCardBox } from "./CastDetailCards";
import { OnstageBadge } from "./CastCard";
import { VoiceCard } from "./VoiceCard";
import { LookCard } from "./LookCard";
import { lookFromCharacter, lookGate } from "../../../lib/look";
import { Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, assetUrl, type ProviderConfig } from "../../../lib/api";
import { Button, Modal, Thumb, type LightboxItem } from "../../../components/ui";
import { adoptedOf, viewProgress } from "../shared";
import { serializeCharacterCard } from "../characterCard";
import { MAX_REFERENCE_IMAGES, refLimitOf, type CharacterGenSettings } from "../imageSettings";
import type { DesignContextKey } from "../characterDesign";
import type { CastingPage } from "../useCastingPage";

type CastDrawerProps = Pick<CastingPage,
  | "anchor"
  | "castingBusy"
  | "castingProg"
  | "current"
  | "designBusy"
  | "designCustomReq"
  | "designInclude"
  | "genCasting"
  | "genPlan"
  | "genRef"
  | "genSettings"
  | "onstageIds"
  | "openDrawer"
  | "planBusy"
  | "refBusy"
  | "refLibrary"
  | "refPickerOpen"
  | "removeCharacter"
  | "removeRefPath"
  | "savedAnchor"
  | "saveCharacterCard"
  | "saveSheet"
  | "saveVoice"
  | "setCasting"
  | "setDesignCustomReq"
  | "setDesignInclude"
  | "setOpenId"
  | "setRefPickerOpen"
  | "setViewsModal"
  | "setVoiceEmotion"
  | "setVoiceName"
  | "setVoicePitch"
  | "setVoiceRate"
  | "setZoom"
  | "sheetBusy"
  | "slotItems"
  | "updateGenSettings"
  | "uploadRefImage"
  | "uploadStill"
  | "views"
  | "voiceBusy"
  | "voiceEmotion"
  | "voiceMsg"
  | "voiceName"
  | "voicePitch"
  | "voiceRate"
  | "previewVoice"
  | "addRefPath"
  | "generateDesignPrompt">;

export function CastDrawer(p: CastDrawerProps) {
  const {
    addRefPath, anchor, castingBusy, castingProg, current, designBusy, designCustomReq, designInclude,
    genCasting, genPlan, genRef, genSettings, generateDesignPrompt, onstageIds, openDrawer, planBusy, previewVoice,
    refBusy, refLibrary, refPickerOpen, removeCharacter, removeRefPath, savedAnchor, saveCharacterCard, saveSheet,
    saveVoice, setCasting, setDesignCustomReq, setDesignInclude, setOpenId, setRefPickerOpen, setViewsModal,
    setVoiceEmotion, setVoiceName, setVoicePitch, setVoiceRate, setZoom, sheetBusy, slotItems, updateGenSettings,
    uploadRefImage, uploadStill, views, voiceBusy, voiceEmotion, voiceMsg, voiceName, voicePitch, voiceRate,
  } = p;

  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  useEffect(() => {
    let alive = true;
    void api.providers().then((list) => { if (alive) setProviders(list ?? []); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!genSettings.providerId || providers.length === 0) return;
    const ok = providers.some((x) => x.id === genSettings.providerId && String(x.kind) === "image" && Number(x.enabled ?? 0) !== 0);
    if (!ok) updateGenSettings({ providerId: "", model: "" });
  }, [providers, genSettings.providerId]);

  /** 通道能力：参考图上限按 capabilities 自动降级并显示实际可用数 */
  const refLimit = useMemo(() => {
    const channels = providers
      .filter((x) => String(x.kind) === "image" && Number(x.enabled ?? 0) !== 0)
      .sort((a, b) => Number(a.priority ?? 0) - Number(b.priority ?? 0));
    const active = channels.find((x) => x.id === genSettings.providerId) ?? channels[0] ?? null;
    let cap: { image_ref?: string; image_ref_max?: number } | null = null;
    try {
      cap = active?.capabilities ? JSON.parse(active.capabilities) : null;
    } catch {
      cap = null;
    }
    return refLimitOf(cap);
  }, [providers, genSettings.providerId]);

  /** 抽屉里能放大的图：当前定妆图与各视角已出图，整组进 Lightbox 左右翻 */
  const zoomItems = useMemo<LightboxItem[]>(() => {
    const items: LightboxItem[] = [];
    const seen = new Set<string>();
    const name = String(current?.name ?? "");
    for (const it of slotItems) {
      const raw = String(it.path ?? "").trim();
      if (!raw) continue;
      const src = assetUrl(raw);
      if (!src || seen.has(src)) continue;
      seen.add(src);
      items.push({ src, caption: `${name} · ${it.label}` });
    }
    return items;
  }, [slotItems, current?.name]);

  const look = useMemo(
    () => lookFromCharacter(current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current?.id, (current as { look_json?: string | null } | null)?.look_json, current?.gender, current?.appearance],
  );
  const lookBlock = useMemo(() => lookGate(look).message, [look]);

  /** 单份社区角色信息卡（重开原样读回；身份锁行由左侧提示词承担） */
  const cardText = useMemo(
    () => serializeCharacterCard(current),
    [current?.name, current?.gender, current?.role, current?.identity, current?.appearance, current?.personality, current?.goal, (current as { look_json?: string | null } | null)?.look_json],
  );

  const openZoom = (src: string, caption: string) => {
    const at = zoomItems.findIndex((x) => x.src === src);
    if (at >= 0) setZoom({ items: zoomItems, index: at });
    else setZoom({ items: [{ src, caption }], index: 0 });
  };
  return (
    <>
      {current ? (
        <aside className="fixed bottom-0 right-0 top-9 z-40 flex w-[min(1080px,94vw)] max-w-[94vw] flex-col overflow-hidden rounded-tl-card bg-ink-900 shadow-2xl ring-1 ring-white/10">
          <div className="shrink-0 border-b border-white/5 bg-ink-900 px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-title font-semibold text-ink-100">{String(current.name ?? "")}</span>
              <OnstageBadge on={onstageIds.has(String(current.id))} />
              <button
                type="button"
                aria-label="关闭抽屉"
                title="关闭（Esc）"
                className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white/8 text-ink-200 hover:bg-white/16 hover:text-ink-50"
                onClick={() => void openDrawer("", "")}
              >
                <X size={15} />
              </button>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-micro text-ink-400">
              <span className={adoptedOf(current) ? "text-emerald-300" : "text-amber-300"}>
                {adoptedOf(current) ? "已采用参考图" : "未采用参考图"}
              </span>
              <span>·</span>
              <LookCard look={look} />
              <span>·</span>
              <span>{viewProgress(current).n}/{viewProgress(current).m} 视角</span>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
            {/* 左栏 56%：完整大图 + 图片生成设置 + 角色设计提示词 */}
            <div className="min-w-0 space-y-3 p-3 lg:w-[56%] lg:overflow-y-auto">
              <CastSheetCard
                name={String(current.name ?? "")}
                adopted={!!adoptedOf(current)}
                castingBusy={castingBusy}
                castingProg={castingProg}
                sheetBusy={sheetBusy}
                refBusy={refBusy}
                viewCount={views.length}
                slots={slotItems}
                lookBlock={lookBlock}
                onGenCasting={() => void genCasting(current)}
                onGenRef={() => void genRef(current)}
                onOpenViews={() => setViewsModal(true)}
                onUploadStill={() => void uploadStill()}
                onZoom={(src, caption) => openZoom(src, caption)}
                onAdopt={(path, key) => void setCasting(path, key)}
              />

              <ImageSettingsCard
                settings={genSettings}
                providers={providers}
                refLimit={refLimit}
                onUpdate={(patch) => updateGenSettings(patch)}
                onOpenRefPicker={() => setRefPickerOpen(true)}
                onUploadRef={() => void uploadRefImage()}
                onRemoveRef={(path) => removeRefPath(path)}
              />

              <PromptCard
                statusKey={`character:${current.id}:sheet_prompt`}
                text={anchor}
                savedText={savedAnchor}
                busy={sheetBusy}
                designBusy={designBusy}
                lookBlock={lookBlock}
                templateId={genSettings.templateId}
                customReq={designCustomReq}
                include={designInclude}
                negativePrompt={genSettings.negativePrompt}
                onSave={(text) => void saveSheet(text)}
                onGenerateDesign={() => void generateDesignPrompt()}
                onTemplateChange={(id) => updateGenSettings({ templateId: id })}
                onCustomReqChange={setDesignCustomReq}
                onIncludeChange={(key: DesignContextKey, on) => setDesignInclude({ ...designInclude, [key]: on })}
                onNegativeChange={(text) => updateGenSettings({ negativePrompt: text })}
              />
            </div>

            {/* 右栏 44%：角色信息 + 配音·音色 + 平铺删除管理 */}
            <div className="min-w-0 space-y-3 p-3 lg:w-[44%] lg:overflow-y-auto lg:border-l lg:border-ink-800">
              <CharacterCardBox
                statusKey={`character:${current.id}:bio`}
                text={cardText}
                busy={sheetBusy}
                onSave={(text) => void saveCharacterCard(text)}
              />

              <VoiceCard
                voiceName={voiceName}
                voiceRate={voiceRate}
                voiceEmotion={voiceEmotion}
                voicePitch={voicePitch}
                voiceBusy={voiceBusy}
                voiceMsg={voiceMsg}
                onName={setVoiceName}
                onRate={setVoiceRate}
                onEmotion={setVoiceEmotion}
                onPitch={setVoicePitch}
                onSave={() => void saveVoice()}
                onPreview={() => void previewVoice()}
              />

              <div className="flex items-center gap-2 rounded border border-ink-800 px-2 py-1.5">
                <span className="min-w-0 flex-1 text-micro text-ink-500">删除后不出现在角色列表与镜头绑定列表里</span>
                <button
                  type="button"
                  className="f2-focus shrink-0 rounded border border-ink-600 px-2 py-0.5 text-micro font-semibold text-ink-100 hover:border-ink-400 hover:bg-ink-800"
                  onClick={() => void removeCharacter(String(current.id), String(current.name ?? ""))}
                >
                  删除角色
                </button>
              </div>
            </div>
          </div>
        </aside>
      ) : null}

      <Modal
        size="md"
        open={refPickerOpen && !!current}
        title={`资产库选参考图 · 已选 ${genSettings.refPaths.length}/${MAX_REFERENCE_IMAGES}`}
        onClose={() => setRefPickerOpen(false)}
        footer={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void uploadRefImage()}>
              <Plus size={12} /> 本地上传
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRefPickerOpen(false)}>关闭</Button>
          </div>
        }
      >
        {refLibrary.length === 0 ? (
          <p className="text-micro text-ink-500">资产库里还没有图片，可先本地上传，或在角色页出三视图后再来选。</p>
        ) : (
          <div className="grid max-h-[360px] grid-cols-4 gap-2 overflow-y-auto">
            {refLibrary.map((it, i) => {
              const chosen = genSettings.refPaths.includes(it.path);
              return (
                <button
                  key={`${it.path}-${i}`}
                  type="button"
                  className={`space-y-1 rounded p-1 text-left ${chosen ? "ring-1 ring-emerald-400" : "hover:bg-ink-800"}`}
                  onClick={() => addRefPath(it.path)}
                >
                  <Thumb src={assetUrl(it.path)} width={80} height={80} mockLabel={it.label} />
                  <div className="truncate text-micro text-ink-400" title={it.label}>{it.label}</div>
                </button>
              );
            })}
          </div>
        )}
      </Modal>
    </>
  );
}
