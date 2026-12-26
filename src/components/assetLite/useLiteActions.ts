import { api } from "../../lib/api";
import { pickVideoFile } from "../../lib/pickFile";
import { planGenerate, summarizeFillResult } from "../../lib/assetState";
import { fillPromptsFor } from "./fillPrompts";
import { KIND_LABEL, VIDEO_TAGS, crewNote, errText, type LiteKind, type LiteRow } from "./shared";

interface ActionDeps {
  kind: LiteKind;
  projectId: string;
  project: any;
  episode: any;
  rows: LiteRow[];
  filter: string;
  busy: boolean;
  setBusy: (b: boolean) => void;
  setNote: (s: string) => void;
  setProg: (s: string) => void;
  load: () => Promise<void>;
  syncOpenDraft: (filled: Record<string, string>) => void;
  setOpenId: (id: string) => void;
}

/** 角色与场景页的批量动作：补提示词、出图、视频归类、导入与新建。 */
export function useLiteActions(deps: ActionDeps) {
  const {
    kind,
    projectId,
    project,
    episode,
    rows,
    filter,
    busy,
    setBusy,
    setNote,
    setProg,
    load,
    syncOpenDraft,
    setOpenId,
  } = deps;

  async function analyze() {
    const need = rows.filter((r) => !r.anchorReady);
    if (busy || need.length === 0) return;
    setBusy(true);
    setNote("");
    const r = await fillPromptsFor({ kind, project, episode, targets: need, setProg });
    setBusy(false);
    setProg("");
    setNote(summarizeFillResult(r));
    await load();
    // 补完把已打开的抽屉同步成新值（否则界面上还是旧空值，看起来像没填充）
    syncOpenDraft(r.filled);
  }

  async function genMissing() {
    const needImg = rows.filter((r) => r.noImg);
    if (busy || needImg.length === 0) return;
    const plan = planGenerate(
      rows.map((r) => ({ id: r.id, anchorReady: r.anchorReady })),
      needImg.map((r) => r.id),
    );
    if (plan.mode === "none") return;
    setBusy(true);
    setNote("");
    if (plan.mode === "anchorThenGen") {
      const fill = await fillPromptsFor({
        kind,
        project,
        episode,
        targets: needImg.filter((r) => plan.anchorTargets.includes(r.id)),
        setProg,
      });
      if (fill.fail > 0) {
        // 任一条补提示词失败 → 不出图，如实报原因，并在条目上保留缺提示词状态
        setBusy(false);
        setProg("");
        setNote(`${summarizeFillResult(fill)}。已停止出图`);
        await load();
        syncOpenDraft(fill.filled);
        return;
      }
      setNote(summarizeFillResult(fill));
      syncOpenDraft(fill.filled);
    }
    await load();
    let ok = 0;
    let fail = 0;
    for (let i = 0; i < plan.targets.length; i += 1) {
      setProg(`出图 ${i + 1}/${plan.targets.length}`);
      try {
        await api.assetImageGenerate(kind, plan.targets[i]);
        ok += 1;
      } catch {
        fail += 1;
      }
    }
    setBusy(false);
    setProg("");
    setNote(fail === 0 ? `出图 ${ok} 张` : `出图 ${ok} 张，失败 ${fail} 张`);
    crewNote(`给${KIND_LABEL[kind]}出图 ${ok} 张`);
    await load();
  }

  async function autoTagVideos() {
    const rules: { key: string; words: string[] }[] = [
      { key: "camera", words: ["运镜", "推", "拉", "摇", "移", "跟", "升降", "环绕", "orbit", "pan", "dolly", "zoom", "track"] },
      { key: "action", words: ["动作", "打", "跑", "跳", "挥", "踢", "撞", "摔", "fight", "run", "jump", "punch"] },
      { key: "pose", words: ["神态", "表情", "眼神", "情绪", "pose", "face", "emotion"] },
    ];
    const pending = rows.filter((r) => !r.tags.trim());
    if (busy || pending.length === 0) return;
    setBusy(true);
    let ok = 0;
    for (const r of pending) {
      const low = r.name.toLowerCase();
      const hit = rules.find((x) => x.words.some((w) => low.includes(w.toLowerCase())));
      if (!hit) continue;
      try {
        await api.mediaUpdate(r.id, { tags: hit.key });
        ok += 1;
      } catch {
        /* 单条失败不打断整批 */
      }
    }
    setBusy(false);
    setNote(ok ? `归类 ${ok} 条` : "没有能从文件名判断的，手动在详情里选");
    await load();
  }

  async function importVideo() {
    if (busy) return;
    const path = await pickVideoFile("选择参考视频");
    if (!path) return;
    setBusy(true);
    setNote("");
    try {
      const m = await api.mediaImport("video", path);
      const tag = VIDEO_TAGS.some((t) => t.key === filter) ? filter : "";
      if (tag && m?.id) await api.mediaUpdate(String(m.id), { tags: tag });
      await load();
      setNote("已导入");
      crewNote(`导入了参考视频「${String(m?.name ?? "").slice(0, 24)}」`);
    } catch (e) {
      setNote(`导入失败：${errText(e)}`);
    } finally {
      setBusy(false);
    }
  }

  async function createNew() {
    const seq = rows.length + 1;
    const name = `${KIND_LABEL[kind]}${seq}`;
    try {
      const rec = await api.save(kind, { project_id: projectId, name });
      await load();
      if (rec?.id) setOpenId(String(rec.id));
      crewNote(`新建了${KIND_LABEL[kind]}「${name}」`);
    } catch (e) {
      setNote(`新建失败：${errText(e)}`);
    }
  }
  return { analyze, genMissing, autoTagVideos, importVideo, createNew };
}
