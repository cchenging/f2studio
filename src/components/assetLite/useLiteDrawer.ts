import { hasOverlayOpen } from "../../lib/overlay";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type AssetPhoto, type AssetView } from "../../lib/api";
import { summarizeFillResult } from "../../lib/assetState";
import { pickImageFile } from "../../lib/pickFile";
import { toast } from "../ui";
import { fillPromptsFor } from "./fillPrompts";
import { KIND_LABEL, VIEW_SLOTS, crewNote, errText, focusOn, type LiteKind, type LiteRow } from "./shared";

interface DrawerDeps {
  kind: LiteKind;
  projectId: string;
  project: any;
  episode: any;
  rows: LiteRow[];
  setRows: (fn: (prev: LiteRow[]) => LiteRow[]) => void;
  load: () => Promise<void>;
  busy: boolean;
  setBusy: (b: boolean) => void;
  setNote: (s: string) => void;
  setProg: (s: string) => void;
}

/** 资产详情抽屉：打开/关闭、视角图、基准切换、单条出图与视频归类。 */
export function useLiteDrawer(deps: DrawerDeps) {
  const { kind, projectId, project, episode, rows, setRows, load, busy, setBusy, setNote, setProg } = deps;
  const [openId, setOpenId] = useState("");
  const [draft, setDraft] = useState({ desc: "", prompt: "" });
  const [savedAt, setSavedAt] = useState("");
  const [saveErr, setSaveErr] = useState("");
  const [photos, setPhotos] = useState<AssetPhoto[]>([]);
  const [viewBusy, setViewBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  const openRow = rows.find((r) => r.id === openId) ?? null;
  const descLabel = kind === "location" ? "氛围" : "功能与剧情作用";
  const descField = kind === "location" ? "atmosphere" : "func_desc";

  function openOne(r: LiteRow) {
    setOpenId(r.id);
    setDraft({ desc: r.desc, prompt: r.prompt });
    setSavedAt("");
    setSaveErr("");
    setConfirmDel(false);
    focusOn(kind, r.name);
  }

  function closeDrawer() {
    setOpenId("");
    focusOn(kind, null);
  }

  /** 把刚写入的提示词同步到已打开的抽屉（含状态位随之更新） */
  function syncOpenDraft(filled: Record<string, string>) {
    if (!openId) return;
    const next = filled[openId];
    if (!next) return;
    setDraft((d) => ({ ...d, prompt: next }));
  }

  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !hasOverlayOpen()) closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, kind]);

  const reloadPhotos = useCallback(
    async (assetId: string) => {
      if (!assetId || kind === "video") {
        setPhotos([]);
        return;
      }
      try {
        const list = await api.assetPhotos(kind, assetId);
        setPhotos(list ?? []);
      } catch {
        setPhotos([]);
      }
    },
    [kind],
  );

  useEffect(() => {
    void reloadPhotos(openId);
  }, [openId, reloadPhotos]);

  /* 600ms 无感保存：改完不用按保存 */
  useEffect(() => {
    if (!openId) return;
    const row = rows.find((r) => r.id === openId);
    if (!row) return;
    if (draft.desc === row.desc && draft.prompt === row.prompt) return;
    const t = window.setTimeout(() => {
      const patch: Record<string, unknown> = { id: openId };
      if (kind === "video") {
        patch.note = draft.desc;
      } else {
        patch.sheet_prompt = draft.prompt;
        patch[descField] = draft.desc;
      }
      const saving = kind === "video" ? api.mediaUpdate(openId, { note: draft.desc }) : api.upsert(kind, patch);
      void saving
        .then(() => {
          setRows((prev) =>
            prev.map((x) =>
              x.id === openId
                ? {
                    ...x,
                    desc: draft.desc,
                    prompt: draft.prompt,
                    sub: draft.desc.slice(0, 40),
                    promptReady: kind === "video" ? x.promptReady : !!draft.prompt.trim(),
                    noPrompt: kind === "video" ? x.noPrompt : !draft.prompt.trim(),
                  }
                : x,
            ),
          );
          setSaveErr("");
          setSavedAt(new Date().toLocaleTimeString("zh-CN", { hour12: false }).slice(0, 5));
          crewNote(`改了${KIND_LABEL[kind]}「${row.name}」的${kind === "video" ? "备注" : "描述"}`);
        })
        .catch((e) => setSaveErr(errText(e, 80)));
    }, 600);
    return () => window.clearTimeout(t);
  }, [draft, openId, rows, kind, descField]);

  const viewGroups = useMemo(() => {
    if (kind === "video") return [];
    const slots = VIEW_SLOTS[kind];
    const byKey = new Map<string, AssetPhoto[]>();
    for (const p of photos) {
      const k = String(p.view_key ?? "").trim() || "other";
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k)!.push(p);
    }
    return slots.map((s) => ({ ...s, items: byKey.get(s.key) ?? [] }));
  }, [photos, kind]);

  const baseLabel = useMemo(() => {
    const hit = photos.find((p) => Number(p.adopted ?? 0) === 1);
    if (!hit) return "";
    const key = String(hit.view_key ?? "").trim();
    const slot = kind === "video" ? null : VIEW_SLOTS[kind].find((s) => s.key === key);
    return slot?.label ?? String(hit.name ?? "已选图");
  }, [photos, kind]);

  async function addView() {
    if (!openRow || kind === "video" || viewBusy) return;
    const next = viewGroups.find((g) => g.items.length === 0) ?? viewGroups[0];
    if (!next) return;
    setViewBusy(true);
    try {
      await api.assetSheetGenerate(kind, openRow.id, [{ key: next.key, label: next.label } as AssetView]);
      await reloadPhotos(openRow.id);
      await load();
      toast(`补了「${next.label}」`);
      crewNote(`给${KIND_LABEL[kind]}「${openRow.name}」补了${next.label}视角`);
    } catch (e) {
      toast({ text: `补视角失败：${errText(e)}`, tone: "err" });
    } finally {
      setViewBusy(false);
    }
  }

  /** 换基准：点缩略图即把它设为参考图基准 */
  async function adoptPhoto(photoId: string) {
    if (!openRow || kind === "video") return;
    try {
      await api.assetPhotoAdopt(kind, openRow.id, { photoId, projectId });
      await reloadPhotos(openRow.id);
      await load();
      toast("已换参考图基准");
    } catch (e) {
      toast({ text: `换基准失败：${errText(e)}`, tone: "err" });
    }
  }

  /** 上传实拍图：直接当参考图基准入表 */
  async function uploadStill() {
    if (!openRow || kind === "video") return;
    const path = await pickImageFile("选择实拍图");
    if (!path) return;
    try {
      await api.assetPhotoAdopt(kind, openRow.id, { path, projectId });
      await reloadPhotos(openRow.id);
      await load();
      toast("已上传并设为基准");
      crewNote(`上传了${KIND_LABEL[kind]}「${openRow.name}」的实拍图`);
    } catch (e) {
      toast({ text: `上传失败：${errText(e)}`, tone: "err" });
    }
  }

  async function genOne(id: string) {
    setNote("");
    // 缺提示词先补提示词（与工具条「先补提示词再出图」同一条路径）；补失败就不出图
    const target = rows.find((r) => r.id === id);
    if (target && !target.anchorReady) {
      setBusy(true);
      const fill = await fillPromptsFor({ kind, project, episode, targets: [target], setProg });
      setBusy(false);
      await load();
      syncOpenDraft(fill.filled);
      if (fill.fail > 0) {
        setNote(`${summarizeFillResult(fill)}。已停止出图`);
        return;
      }
    }
    try {
      await api.assetImageGenerate(kind, id);
      await load();
      await reloadPhotos(id);
      setNote("已出图");
      crewNote(`重出了${KIND_LABEL[kind]}的参考图`);
    } catch (e) {
      setNote(`出图失败：${errText(e, 80)}`);
    }
  }

  async function removeVideo() {
    if (!openRow || kind !== "video") return;
    if (!confirmDel) {
      setConfirmDel(true);
      return;
    }
    try {
      await api.mediaDelete(openRow.id);
      closeDrawer();
      await load();
      toast("已删除");
    } catch (e) {
      toast({ text: `删除失败：${errText(e)}`, tone: "err" });
    }
  }

  /**
   * 删除资产条目（场景 / 道具）：软删，只写 deleted_at。
   * 不删磁盘图、不动已引用它的镜头——镜头里的 scene_id / prop_ids 保留原 id，
   * 用户重新建同名资产或重绑时自然覆盖。
   */
  async function removeItem() {
    if (!openRow || kind === "video") return;
    if (!confirmDel) {
      setConfirmDel(true);
      return;
    }
    const table = kind === "location" ? "location" : kind === "prop" ? "prop" : "";
    if (!table) return;
    try {
      await api.upsert(table, {
        id: openRow.id,
        deleted_at: new Date().toISOString(),
      } as never);
      closeDrawer();
      await load();
      toast("已删除");
    } catch (e) {
      toast({ text: `删除失败：${errText(e)}`, tone: "err" });
    }
  }

  async function setVideoTag(key: string) {
    if (!openRow || kind !== "video") return;
    const cur = openRow.tags.split(/[,，\s]+/).filter(Boolean);
    const next = cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key];
    try {
      await api.mediaUpdate(openRow.id, { tags: next.join(",") });
      setRows((prev) => prev.map((x) => (x.id === openRow.id ? { ...x, tags: next.join(","), unhandled: false } : x)));
    } catch (e) {
      toast({ text: `归类失败：${errText(e)}`, tone: "err" });
    }
  }
  return {
    openId, setOpenId, draft, setDraft, savedAt, saveErr, photos, viewBusy, confirmDel, setConfirmDel,
    openRow, descLabel, openOne, closeDrawer, reloadPhotos, viewGroups, baseLabel,
    addView, adoptPhoto, uploadStill, genOne, removeItem, removeVideo, setVideoTag, syncOpenDraft,
  };
}
