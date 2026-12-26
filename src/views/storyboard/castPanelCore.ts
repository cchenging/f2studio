import { useState } from "react";
import { api } from "../../lib/api";
import type { AssetPhoto, Character, Shot, ShotRefPreview } from "../../lib/api";
import { toast } from "../../components/ui";
import { parseCharacterIds } from "../../lib/characterBinding";
import type { CastAggRow, UseCastPanelDeps } from "./useCastPanelTypes";

/** 定妆抽屉的骨架：聚合加载、展开、打开与关闭 */
export function useCastPanelCore(deps: UseCastPanelDeps) {
  const { episode, chars, shots, setGate, missingName } = deps;

  /** 抽屉是否打开（T2-1：不再绑定单镜，改为按角色聚合整集） */
  const [castOpen, setCastOpen] = useState(false);
  /** 聚合行（一个角色一行）与当前展开的角色 id */
  const [castRows, setCastRows] = useState<CastAggRow[] | null>(null);
  const [castFocus, setCastFocus] = useState("");
  /** 角色照片墙（懒加载：展开某一行才拉） */
  const [castPhotos, setCastPhotos] = useState<Record<string, AssetPhoto[]>>({});
  const [castBusy, setCastBusy] = useState(false);
  const [castErr, setCastErr] = useState("");
  const [castNote, setCastNote] = useState("");
  /** 正在跑的动作：sheet:<charId> / adopt:<charId> / image:<charId> / anchor:<charId> */
  const [castAct, setCastAct] = useState("");
  /** 每个角色当前选中的照片路径（点缩略图选，再点「设为参考图」） */
  const [castPick, setCastPick] = useState<Record<string, string>>({});
  /** 每个角色正在编辑的提示词文本 */
  const [castAnchor, setCastAnchor] = useState<Record<string, string>>({});
  /** 参考集预览（与出图同口径） */
  const [refPrev, setRefPrev] = useState<ShotRefPreview | null>(null);
  /** 门禁清单里就地编辑提示词 */
  const [gateAnchorEdit, setGateAnchorEdit] = useState<{ id: string; name: string; text: string } | null>(null);

async function loadCastAgg(focusId = "") {
  if (!episode) return;
  setCastBusy(true);
  setCastErr("");
  setRefPrev(null);
  setCastFocus(focusId);
  try {
    const g = await api.episodeAssetReadiness(String(episode.id));
    setGate(g);
    const full = new Map<string, Character>();
    for (const c of chars) full.set(String(c.id), c);

    const rows = new Map<string, CastAggRow>();
    for (const c of g.characters ?? []) {
      const f = full.get(String(c.id));
      const sheet = String(f?.sheet_prompt ?? "").trim();
      const appearance = String(f?.appearance ?? "").trim();
      rows.set(String(c.id), {
        id: String(c.id),
        name: String(c.name ?? f?.name ?? "").trim() || String(c.id),
        role: String(f?.role ?? "").trim(),
        anchor: sheet || appearance,
        ready: c.ready === true,
        prompt_ready: c.prompt_ready !== false,
        casting_adopted: c.casting_adopted === true,
        photo_count: Number(c.photo_count ?? 0),
        adopted_path: String(c.adopted_path ?? ""),
        missing: (c.missing ?? []).map((m) => missingName(m)),
        shotNos: [],
      });
    }
    // 引用镜号：一镜多用同一角色只算一次
    for (const sh of shots) {
      for (const id of parseCharacterIds(sh.character_ids)) {
        const row = rows.get(String(id));
        if (!row) continue;
        const no = Number(sh.index_no);
        if (!row.shotNos.includes(no)) row.shotNos.push(no);
      }
    }
    const list = [...rows.values()].map((r) => ({ ...r, shotNos: [...r.shotNos].sort((a, b) => a - b) }));
    // 未就绪排前面，便于先处理问题角色
    list.sort((a, b) => Number(a.ready) - Number(b.ready) || a.name.localeCompare(b.name));
    setCastRows(list);
    const anchors: Record<string, string> = {};
    for (const r of list) anchors[r.id] = r.anchor;
    setCastAnchor(anchors);
    if (focusId) void expandCastRow(focusId, list);
  } catch (e) {
    setCastRows(null);
    setCastErr(`读取本集角色参考图状态失败：${String(e)}`);
  } finally {
    setCastBusy(false);
  }
}

/** 展开某角色：懒加载照片墙 + 取「代表镜头」的参考集预览 */
async function expandCastRow(charId: string, rowsArg?: CastAggRow[]) {
  const list = rowsArg ?? castRows ?? [];
  const row = list.find((r) => String(r.id) === charId);
  if (!row) return;
  setCastFocus(charId);
  if (!castPhotos[charId]) {
    try {
      const photos = await api.assetPhotos("character", charId);
      setCastPhotos((m) => ({ ...m, [charId]: photos }));
    } catch {
      /* 照片墙拉不到不影响参考图状态判定 */
    }
  }
  const repShot = shots.find((sh) => Number(sh.index_no) === row.shotNos[0]);
  if (repShot) {
    try {
      setRefPrev(await api.shotReferencePreview(String(repShot.id)));
    } catch {
      setRefPrev(null);
    }
  } else {
    setRefPrev(null);
  }
}

/** 从镜头卡 / 草案徽章进来：聚合抽屉，聚焦到该镜的第一个角色 */
function openCast(s: Shot, note = "") {
  const ids = parseCharacterIds(s.character_ids);
  setCastOpen(true);
  setCastNote(note);
  setCastPick({});
  setCastPhotos({});
  void loadCastAgg(ids[0] ?? "");
}

/** 从门禁清单进来：直接聚焦某个角色 */
function openCastForCharacter(charId: string) {
  setCastOpen(true);
  setCastPick({});
  setCastPhotos({});
  setCastNote(`从门禁清单进来：正在处理「${chars.find((c) => String(c.id) === charId)?.name ?? charId}」`);
  void loadCastAgg(charId);
}

function closeCast() {
  setCastOpen(false);
  setCastRows(null);
  setRefPrev(null);
  setCastErr("");
  setCastNote("");
  setCastAct("");
  setCastFocus("");
}

/** 角色还没有可用的视角提示词时，先走资产页同一条 llm 场景（asset）生成计划并落库 */

  return {
    castOpen, setCastOpen, castRows, setCastRows, castFocus, setCastFocus,
    castBusy, setCastBusy, castErr, setCastErr, castNote, setCastNote,
    loadCastAgg, expandCastRow, openCast, openCastForCharacter, closeCast,
  };
}

export type CastPanelCore = ReturnType<typeof useCastPanelCore>;
