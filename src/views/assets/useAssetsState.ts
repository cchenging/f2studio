/** 美术组状态层：state 声明、选中行与通用错误提示（从 AssetsView 抽出，逻辑零改动）。 */
import { useMemo, useState } from "react";
import { useApp } from "../../store";
import { toastSticky } from "../../components/ui";
import type { LightboxItem } from "../../components/ui";
import type { Episode } from "../../lib/api";
import type { AssetPhoto } from "../../lib/api";
import { EMPTY_DRAFT, errText, nounOf, type AssetRow, type CatKey, type CharRow, type Draft, type Kind } from "./shared";

export function useAssetsState() {
  const { projectId, project, episodes, episodeId, setEpisodeId, notice, clearNotice } = useApp();
  const [kind, setKind] = useState<Kind>("location");
  const [locRows, setLocRows] = useState<AssetRow[]>([]);
  const [propRows, setPropRows] = useState<AssetRow[]>([]);
  const [charRows, setCharRows] = useState<CharRow[]>([]);
  /** 配乐（media_asset kind=bgm）：全局库的第四个分类（PRD 页面 7） */
  const [bgmRows, setBgmRows] = useState<{ id: string; name?: string | null; path?: string | null; note?: string | null }[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const [keyword, setKeyword] = useState("");
  /** 类别筛选 chips：只列现有数据真实支持的类别（场景 / 道具），外加就绪与缺项 */
  /** 默认只看「已就绪」：PRD 页面 7 要求全局素材库只展示成品，未出图/缺项草稿不在这里平铺（可手动切「缺项」去补） */
  const [cat, setCat] = useState<CatKey>("ready");
  /** 详情弹层：卡片网格是主视图，编辑走弹层，不占常驻列 */
  const [panelOpen, setPanelOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);

  const [photos, setPhotos] = useState<AssetPhoto[]>([]);
  const [usage, setUsage] = useState<{ ep: Episode; shots: number[] }[] | null>(null);

  const [sheetBusy, setSheetBusy] = useState(false);
  const [imgBusy, setImgBusy] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchProg, setBatchProg] = useState("");
  /** 大图预览：一次带上一组图，支持左右点按 / ← → / 拖动连续翻看 */
  const [zoom, setZoom] = useState<{ items: LightboxItem[]; index: number } | null>(null);
  const openZoom = (items: LightboxItem[], target?: string) => {
    const list = items.filter((it) => String(it?.src ?? "").trim());
    if (!list.length) return;
    const at = target ? list.findIndex((it) => it.src === target) : 0;
    setZoom({ items: list, index: at >= 0 ? at : 0 });
  };
  /** 数据改动的统一自增信号：列表 / 候选图都靠它重拉 */
  const [tick, setTick] = useState(0);

  /** 新增资产表单（对齐 aid 资产库的「新增资产」弹窗：类型 / 名称 / 特征 / 提示词） */
  const [createOpen, setCreateOpen] = useState(false);
  const [newKind, setNewKind] = useState<Kind>("location");
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
  const [creating, setCreating] = useState(false);

  const refresh = () => setTick((x) => x + 1);

  const rows = kind === "location" ? locRows : propRows;
  const selected = useMemo(() => rows.find((r) => r.id === selectedId) ?? null, [rows, selectedId]);
  const noun = nounOf(kind);

  function fail(e: unknown) {
    const msg = errText(e);
    setErr(msg);
    toastSticky({ text: msg, tone: "err" });
  }
  return {
    kind,
    setKind,
    locRows,
    setLocRows,
    propRows,
    setPropRows,
    charRows,
    setCharRows,
    bgmRows,
    setBgmRows,
    loading,
    setLoading,
    err,
    setErr,
    keyword,
    setKeyword,
    cat,
    setCat,
    panelOpen,
    setPanelOpen,
    selectedId,
    setSelectedId,
    draft,
    setDraft,
    photos,
    setPhotos,
    usage,
    setUsage,
    sheetBusy,
    setSheetBusy,
    imgBusy,
    setImgBusy,
    batchBusy,
    setBatchBusy,
    batchProg,
    setBatchProg,
    zoom,
    setZoom,
    openZoom,
    tick,
    setTick,
    createOpen,
    setCreateOpen,
    newKind,
    setNewKind,
    newName,
    setNewName,
    newDesc,
    setNewDesc,
    newPrompt,
    setNewPrompt,
    creating,
    setCreating,
    refresh,
    rows,
    selected,
    noun,
    fail,
    projectId,
    project,
    episodes,
    episodeId,
    setEpisodeId,
    notice,
    clearNotice,
  };
}

export type AssetsState = ReturnType<typeof useAssetsState>;
