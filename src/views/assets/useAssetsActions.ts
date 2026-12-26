/** 美术组动作层：保存、生成、采用、新增、删除与批量补齐（从 AssetsView 抽出，逻辑零改动）。 */
import { api, type AssetPhoto, type Episode } from "../../lib/api";
import { focusShot } from "../../lib/focusShot";
import { confirmAction, toast, toastSticky } from "../../components/ui";
import { errText, gotoWorkspace, nounOf, settingOf, type AssetRow, type Draft, type Kind } from "./shared";
import type { AssetsState } from "./useAssetsState";
import type { AssetsDerived } from "./useAssetsDerived";

export function useAssetsActions(s: AssetsState, d: AssetsDerived) {
  const { projectId, project, episodeId, setEpisodeId, kind, setKind, locRows, propRows, err, cat, setPanelOpen, setSelectedId, draft, setDraft, setSheetBusy, setImgBusy, batchBusy, setBatchBusy, setBatchProg, setCreateOpen, newKind, setNewKind, newName, setNewName, newDesc, setNewDesc, newPrompt, setNewPrompt, setCreating, refresh, selected, noun, fail } = s;
  const { promptMissing, draftSetting } = d;

  /** 保存名称 / 设定（失焦触发；无变化不落库）。设定变更同时清外观指纹，让下游判过期 */
  async function saveMeta(patch?: Partial<Draft>) {
    if (!selected) return;
    const d = { ...draft, ...patch };
    const nameChanged = d.name !== (selected.name ?? "");
    const appChanged = d.appearance !== (selected.appearance ?? "");
    const extraChanged = d.extra !== settingOf(selected, kind);
    if (!nameChanged && !appChanged && !extraChanged) return;
    try {
      const body: Partial<AssetRow> = { id: selected.id, name: d.name, appearance: d.appearance };
      if (kind === "location") body.atmosphere = d.extra;
      else body.func_desc = d.extra;
      if (appChanged || extraChanged) body.appearance_hash = "";
      await api.upsert<AssetRow>(kind, body);
      setDraft({ name: d.name, appearance: d.appearance, extra: d.extra, sheet_prompt: draft.sheet_prompt });
      toast("已保存设定");
      refresh();
    } catch (e) {
      fail(e);
    }
  }

  /** 保存生成提示词（失焦触发） */
  async function savePrompt() {
    if (!selected) return;
    if (draft.sheet_prompt === (selected.sheet_prompt ?? "")) return;
    try {
      await api.upsert<AssetRow>(kind, { id: selected.id, sheet_prompt: draft.sheet_prompt });
      toast("已保存提示词");
      refresh();
    } catch (e) {
      fail(e);
    }
  }

  /** 用名称 + 设定生成一致性提示词（asset 阶段，只取 anchor） */
  async function genPrompt() {
    if (!selected) return;
    setSheetBusy(true);
    try {
      const res = await api.generate("asset", {
        asset_kind: kind,
        asset_name: draft.name.trim() || "未命名",
        asset_desc: draftSetting || "（没有描述，请按名称补全合理外观）",
        world: String(project?.world ?? ""),
      });
      const anchor = res.asset_sheet ? String(res.asset_sheet.anchor ?? "").trim() : "";
      if (!anchor) throw new Error("模型没有返回一致性提示词，请重试");
      await api.upsert<AssetRow>(kind, { id: selected.id, sheet_prompt: anchor });
      setDraft((d) => ({ ...d, sheet_prompt: anchor }));
      toast("已生成提示词，可手工微调后再出图");
      refresh();
    } catch (e) {
      fail(e);
    } finally {
      setSheetBusy(false);
    }
  }

  /** 出图主按钮：用当前草稿提示词出一张候选图（采用与否在候选行里决定） */
  async function genImage() {
    if (!selected) return;
    const prompt = draft.sheet_prompt.trim();
    if (!prompt) {
      toastSticky({ text: "先填写生成提示词再出图", tone: "err" });
      return;
    }
    setImgBusy(true);
    try {
      const res = await api.assetImageGenerate(kind, selected.id, prompt);
      if (!res.ok || !res.path) throw new Error("出图失败，请检查图像通道配置");
      toastSticky({ text: "出图完成，已在候选图行待采用", tone: "ok" });
      refresh();
    } catch (e) {
      fail(e);
    } finally {
      setImgBusy(false);
    }
  }

  /** 采用一张候选图（同条目只保留一张 adopted） */
  async function adoptPhoto(p: AssetPhoto) {
    if (!selected) return;
    try {
      await api.assetPhotoAdopt(kind, selected.id, { photoId: p.id, projectId: projectId || undefined });
      toast("已采用为当前图");
      refresh();
    } catch (e) {
      fail(e);
    }
  }

  /** 打开「新增资产」表单（类型可选场景 / 道具） */
  function openCreate(k: Kind = cat === "prop" ? "prop" : "location") {
    setNewKind(k);
    setNewName("");
    setNewDesc("");
    setNewPrompt("");
    setCreateOpen(true);
  }

  /** 提交「新增资产」表单：建条目（名称 / 特征 / 提示词一次写入），随后进详情弹层补图 */
  async function submitCreate() {
    if (!projectId) return;
    const name = newName.trim();
    if (!name) {
      toastSticky({ text: "先填资产名称", tone: "err" });
      return;
    }
    setCreating(true);
    try {
      const body: Partial<AssetRow> = {
        project_id: projectId,
        name,
        appearance: newDesc.trim(),
        sheet_prompt: newPrompt.trim(),
      };
      if (newKind === "location") body.atmosphere = "";
      else body.func_desc = "";
      const r = await api.upsert<AssetRow>(newKind, body);
      setKind(newKind);
      setSelectedId(r.id);
      setCreateOpen(false);
      toast(`已新增${nounOf(newKind)}：${name}`);
      refresh();
    } catch (e) {
      fail(e);
    } finally {
      setCreating(false);
    }
  }

  /** 新增条目并选中（按传入类别建，默认当前类别） */
  async function addItem(k: Kind = cat === "prop" ? "prop" : "location") {
    if (!projectId) return;
    const nounK = nounOf(k);
    const count = (k === "location" ? locRows : propRows).length;
    try {
      const r = await api.upsert<AssetRow>(k, {
        project_id: projectId,
        name: `${nounK} ${count + 1}`,
      });
      setKind(k);
      setSelectedId(r.id);
      setPanelOpen(true);
      toast(`已新增${nounK}`);
      refresh();
    } catch (e) {
      fail(e);
    }
  }

  /** 打开某张卡片的详情弹层 */
  function openCard(id: string, k: Kind) {
    setKind(k);
    setSelectedId(id);
    setPanelOpen(true);
  }

  /** 删除条目（右列管理区，带确认） */
  async function removeItem() {
    if (!selected) return;
    const label = String(selected.name ?? "").trim() || "未命名";
    const ok = await confirmAction({
      title: `删除${noun}「${label}」？`,
      desc: "删除后不可恢复。",
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.remove(kind, selected.id);
      setSelectedId("");
      setPanelOpen(false);
      toast(`已删除「${label}」`);
      refresh();
    } catch (e) {
      fail(e);
    }
  }

  /** 批量补齐缺提示词的条目（两类资产全量，非仅当前筛选结果） */
  async function batchFillPrompts() {
    if (batchBusy || !promptMissing.length) return;
    if (promptMissing.length > 6) {
      const ok = await confirmAction({
        title: `补齐 ${promptMissing.length} 个条目的提示词？`,
        desc: "逐条生成会花一些时间，期间可先做别的。",
        confirmText: "开始补齐",
      });
      if (!ok) return;
    }
    setBatchBusy(true);
    let done = 0;
    let okCount = 0;
    for (const it of promptMissing) {
      done += 1;
      setBatchProg(`${done}/${promptMissing.length}`);
      try {
        const desc = [String(it.r.appearance ?? "").trim(), settingOf(it.r, it.k)].filter(Boolean).join("；");
        const res = await api.generate("asset", {
          asset_kind: it.k,
          asset_name: String(it.r.name ?? "").trim() || "未命名",
          asset_desc: desc || "（没有描述，请按名称补全合理外观）",
          world: String(project?.world ?? ""),
          style: String(project?.style_prompt ?? ""),
        });
        const anchor = res.asset_sheet ? String(res.asset_sheet.anchor ?? "").trim() : "";
        if (anchor) {
          const views = res.asset_sheet?.views ?? [];
          await api.upsert<AssetRow>(it.k, {
            id: it.r.id,
            sheet_prompt: anchor,
            ...(Array.isArray(views) && views.length > 0 ? { views_json: JSON.stringify(views) } : {}),
          });
          okCount += 1;
        }
      } catch (e) {
        toastSticky({ text: `「${String(it.r.name ?? "").trim() || "未命名"}」生成失败：${errText(e)}`, tone: "err" });
      }
    }
    setBatchBusy(false);
    setBatchProg("");
    if (okCount > 0) toast(`已补齐 ${okCount} 条提示词`);
    refresh();
  }

  /** 跨集复用行点击 → 切到那一集的对应镜头（分镜部只读高亮） */
  function jumpToShot(ep: Episode, indexNo: number) {
    if (ep.id !== episodeId) setEpisodeId(ep.id);
    gotoWorkspace("storyboard");
    // 切集后镜头列表异步加载，定位请求会挂起待镜头到位再落位（不再靠 80ms 定时碰运气）
    focusShot({ episodeId: ep.id, indexNo });
  }
  return {
    saveMeta,
    savePrompt,
    genPrompt,
    genImage,
    adoptPhoto,
    openCreate,
    submitCreate,
    addItem,
    openCard,
    removeItem,
    batchFillPrompts,
    jumpToShot,
  };
}
