/**
 * 角色详情抽屉（P3 拆分自 views/CastingView.tsx）
 *
 * 纯展示：封面 / 定妆三视图 / 锚点 / 小传 / 影响面 / 候选图对比 / 音色，全部走 props。
 */
import { AnchorCard, BioCard, CastSheetCard, CoverCard } from "./CastDetailCards";
import { Card } from "../../../components/ui";
import { ImpactCard } from "./ImpactCard";
import { OnstageBadge } from "./CastCard";
import { PhotoCompare } from "./PhotoCompare";
import { LookCard } from "./LookCard";
import { LOOK_REQUIRED_TOTAL, lookFilled, lookFromCharacter, lookGate } from "../../../lib/look";
import { VoiceCard } from "./VoiceCard";
import { ApplyAllCard } from "./ApplyAllCard";
import { X } from "lucide-react";
import { useMemo } from "react";
import { assetUrl } from "../../../lib/api";
import type { LightboxItem } from "../../../components/ui";
import { adoptedOf, viewProgress } from "../shared";
import { assetState } from "../../../lib/assetState";
import type { CastingPage } from "../useCastingPage";

type CastDrawerProps = Pick<CastingPage, 
  | "anchor"
  | "bio"
  | "castingBusy"
  | "castingProg"
  | "current"
  | "delBusy"
  | "fallbackRefs"
  | "fits"
  | "fromShotPhotos"
  | "genCasting"
  | "genRef"
  | "impact"
  | "impactBusy"
  | "impactErr"
  | "loadImpact"
  | "onstageIds"
  | "photoGroups"
  | "previewVoice"
  | "projectId"
  | "refBusy"
  | "regenBusy"
  | "regenImpact"
  | "regenProg"
  | "reimportAppearance"
  | "removePhoto"
  | "removeCharacter"
  | "saveLook"
  | "saveBio"
  | "saveSheet"
  | "saveVoice"
  | "selCaption"
  | "selIsBase"
  | "selPath"
  | "selPhoto"
  | "selPhotoObj"
  | "setAnchor"
  | "setBio"
  | "setCasting"
  | "setOpenId"
  | "setSelPhoto"
  | "setShowFromShot"
  | "setViewsModal"
  | "setVoiceEmotion"
  | "setVoiceName"
  | "setVoicePitch"
  | "setVoiceRate"
  | "setZoom"
  | "sheetBusy"
  | "showFromShot"
  | "slotItems"
  | "uploadStill"
  | "viewLabel"
  | "views"
  | "voiceBusy"
  | "voiceEmotion"
  | "voiceMsg"
  | "voiceName"
  | "voicePitch"
  | "voiceRate">;

export function CastDrawer(p: CastDrawerProps) {
  const { anchor, bio, castingBusy, castingProg, current, delBusy, fallbackRefs, fits, fromShotPhotos,
    genCasting, genRef, impact, impactBusy, impactErr, loadImpact, onstageIds, photoGroups, previewVoice, projectId,
    refBusy, regenBusy, regenImpact, regenProg, reimportAppearance, removeCharacter, removePhoto, saveBio, saveLook, saveSheet,
    saveVoice, selCaption, selIsBase, selPath, selPhoto, selPhotoObj, setAnchor, setBio, setCasting,
    setOpenId, setSelPhoto, setShowFromShot, setViewsModal, setVoiceEmotion, setVoiceName, setVoicePitch, setVoiceRate,
    setZoom, sheetBusy, showFromShot, slotItems, uploadStill, viewLabel, views, voiceBusy, voiceEmotion,
    voiceMsg, voiceName, voicePitch, voiceRate,
  } = p;

  /**
   * 抽屉里所有能看的图：各视角候选 + 分镜回流 + 兜底参考图，按视角顺序排好。
   * 之前点开一张就弹单张，看完要关掉再点下一张——现在整组一起进 Lightbox，左右翻即可。
   */
  const zoomItems = useMemo<LightboxItem[]>(() => {
    const items: LightboxItem[] = [];
    const seen = new Set<string>();
    const name = String(current?.name ?? "");
    const push = (path?: string | null, caption?: string) => {
      const raw = String(path ?? "").trim();
      if (!raw) return;
      const src = assetUrl(raw);
      if (!src || seen.has(src)) return;
      seen.add(src);
      items.push({ src, caption });
    };
    for (const [k, list] of photoGroups) {
      for (const ph of list) push(ph.path, `${name} · ${viewLabel(k)}`);
    }
    for (const ph of fromShotPhotos) push(ph.path, `${name} · 分镜回流`);
    for (const r of fallbackRefs) push(r, `${name} · 参考图`);
    return items;
  }, [photoGroups, fromShotPhotos, fallbackRefs, current?.name, viewLabel]);

  /** G-17 结构化造型：优先 look_json；性别空读 character.gender 兜底；老数据全空时 appearance 带进 extras */
  const look = useMemo(
    () => lookFromCharacter(current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current?.id, (current as { look_json?: string | null } | null)?.look_json, current?.gender, current?.appearance],
  );
  const lookBlock = useMemo(() => lookGate(look).message, [look]);
  const lookFilledN = useMemo(() => lookFilled(look), [look]);

  /** G-08 跨集下发草稿：造型锚点 / 小传 / 音色都以当前抽屉编辑态为准（未保存的也能一次下发） */
  const applyPatch = useMemo(
    () => ({
      name: String(bio?.name ?? current?.name ?? "").trim(),
      role: String(bio?.role ?? "").trim(),
      gender: String(bio?.gender ?? "").trim(),
      identity: String(bio?.identity ?? "").trim(),
      personality: String(bio?.personality ?? "").trim(),
      goal: String(bio?.goal ?? "").trim(),
      sheet_prompt: anchor.trim(),
      appearance: anchor.trim(),
      voice: voiceName.trim(),
    }),
    [bio, current?.name, anchor, voiceName],
  );

  /** 点哪张就定位到哪张，其余同组图可左右翻着看 */
  const openZoom = (src: string, caption: string) => {
    const at = zoomItems.findIndex((x) => x.src === src);
    if (at >= 0) setZoom({ items: zoomItems, index: at });
    else setZoom({ items: [{ src, caption }], index: 0 });
  };
  return (
    <>
      {/* 详情抽屉：点卡片从右滑入；顶部让出 36px 标题栏，头部常驻，滚动时不丢关闭按钮 */}
      {current ? (
        <aside className="fixed bottom-0 right-0 top-9 z-40 flex w-[480px] max-w-[92vw] flex-col overflow-hidden rounded-tl-card bg-ink-900 shadow-2xl ring-1 ring-white/10">
          <div className="flex shrink-0 items-center gap-2 border-b border-white/5 bg-ink-900 px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-title font-semibold text-ink-100">{String(current.name ?? "")}</span>
            <OnstageBadge on={onstageIds.has(String(current.id))} />
            <button
              type="button"
              aria-label="关闭抽屉"
              title="关闭（Esc）"
              className="f2-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white/8 text-ink-200 hover:bg-white/16 hover:text-ink-50"
              onClick={() => setOpenId("")}
            >
              <X size={15} />
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
            <CoverCard
              name={String(current.name ?? "")}
              role={String(current.role ?? "")}
              adoptedPath={adoptedOf(current) ?? ""}
              viewN={viewProgress(current).n}
              viewM={viewProgress(current).m}
              anchorReady={assetState({ sheet_prompt: current.sheet_prompt, appearance: current.appearance }).anchorReady}
              lookFilled={lookFilledN}
              lookTotal={LOOK_REQUIRED_TOTAL}
            />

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
              onAdopt={(path, photoId) => void setCasting(path, photoId)}
            />

            <ApplyAllCard
              projectId={projectId}
              characterId={String(current.id ?? "")}
              characterName={String(bio?.name ?? current.name ?? "")}
              patch={applyPatch}
            />

            <LookCard look={look} onSave={(next) => void saveLook(next)} />

            <AnchorCard
              anchor={anchor}
              adopted={!!adoptedOf(current)}
              castingBusy={castingBusy}
              sheetBusy={sheetBusy}
              lookBlock={lookBlock}
              onAnchor={setAnchor}
              onReimport={reimportAppearance}
              onSave={() => void saveSheet()}
              onGenCasting={() => void genCasting(current)}
            />

            <BioCard
              statusKey={current?.id ? `character:${current.id}:bio` : undefined}
              bio={bio}
              onBio={setBio}
              onSave={() => void saveBio()}
            />

            <ImpactCard
              impact={impact}
              impactBusy={impactBusy}
              impactErr={impactErr}
              regenBusy={regenBusy}
              regenProg={regenProg}
              onRecalc={() => void loadImpact(current.id)}
              onRegen={() => void regenImpact()}
            />

            {/* 候选图并排对比条 */}
            <Card className="space-y-2 p-3">
              <PhotoCompare
                currentName={String(current.name ?? "")}
                photoGroups={photoGroups}
                fallbackRefs={fallbackRefs}
                fromShotPhotos={fromShotPhotos}
                showFromShot={showFromShot}
                onToggleFromShot={() => setShowFromShot((v) => !v)}
                selPhoto={selPhoto}
                onSelectPhoto={setSelPhoto}
                selPath={selPath}
                selCaption={selCaption}
                selIsBase={selIsBase}
                selPhotoId={selPhotoObj ? String(selPhotoObj.id) : undefined}
                adoptedPath={adoptedOf(current)}
                fits={fits}
                delBusy={delBusy}
                viewLabel={viewLabel}
                onRemovePhoto={(p, label) => void removePhoto(p, label)}
                onAdopt={(path, pid) => void setCasting(path, pid)}
                onAdoptRecommended={(ph) => void setCasting(String(ph.path ?? ""), String(ph.id))}
                onZoom={(src, caption) => openZoom(src, caption)}
              />
            </Card>

            {/* 音色 */}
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

            {/* 危险操作放最底：删除角色（软删，不动磁盘参考图） */}
            <div className="flex items-center gap-2 rounded border border-ink-800 px-2 py-1.5">
              <span className="min-w-0 flex-1 text-micro text-ink-500">
                不再需要这个角色？删除后不会出现在列表与绑定候选中。
              </span>
              <button
                type="button"
                className="f2-focus shrink-0 rounded border border-ink-600 px-2 py-0.5 text-micro font-semibold text-ink-100 hover:border-ink-400 hover:bg-ink-800"
                onClick={() => void removeCharacter(String(current.id), String(current.name ?? ""))}
              >
                删除角色
              </button>
            </div>

            </div>
        </aside>
      ) : null}

    </>
  );
}
