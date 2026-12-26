import { useCallback, useEffect, useState } from "react";
import { api, isTauri, type BackupResult, type ModelInfo, type ProviderConfig, type ProviderKind, type StorageInfo } from "../../lib/api";
import { confirmAction, notify, toastSticky } from "../../components/ui";
import { fmtSize } from "../../lib/utils";
import {
  KINDS,
  ProbeState,
  blank,
  TIERS,
  WORKSTATIONS,
  VENDORS,
  dirOf,
  healthOf,
  isLocalUrl,
  parseTestAt,
  testWhenText,
  STALE_DAYS,
  DAY_MS,
} from "./shared";

/** 模型通道：列表加载、增删改、连接测试、模型拉取与参考图能力探测 */
export function useSettingsProviders() {
  const [kind, setKind] = useState<ProviderKind>("text");
  const [rows, setRows] = useState<ProviderConfig[]>([]);
  /** 列表读取失败时保留原数据并把错误显示出来，而不是静默清空成"没有通道" */
  const [loadError, setLoadError] = useState<string>("");
  /** 保存成功后的落地提示：明确告诉用户存进了哪个标签页 */
  const [savedTip, setSavedTip] = useState<string>("");
  const [editing, setEditing] = useState<Partial<ProviderConfig> | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<string>("");
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string; latency_ms: number }>>({});


  // 弹窗内的探测状态
  const [probing, setProbing] = useState<"" | "test" | "models">("");
  const [probeMsg, setProbeMsg] = useState<ProbeState | null>(null);
  const [modelList, setModelList] = useState<ModelInfo[]>([]);

  const load = useCallback(async () => {
    try {
      const list = await api.providers();
      setRows(list);
      setLoadError("");
    } catch (e) {
      // 以前这里直接 setRows([])：读取失败会伪装成"一条通道都没有"，
      // 四个标签页同时显示空状态，用户会误判成"配置丢了/视频配不上"。
      setLoadError(String(e));
    }
  }, []);

  /** 某类通道的模型候选：取内置预设里出现过的模型名，去重后给 datalist 用（仍可手填） */
  function modelChoicesOf(pk: string) {
    const k = (KINDS.find((x) => x.key === pk)?.key ?? "text") as ProviderKind;
    const set = new Set<string>();
    for (const v of VENDORS) {
      for (const m of v.models[k] ?? []) set.add(m);
    }
    for (const r of rows) {
      if (String(r.kind ?? "") === pk && String(r.model ?? "").trim()) set.add(String(r.model));
    }
    return [...set];
  }

  /** 通道卡上直接改模型：不弹窗，失焦即存 */
  async function quickSetModel(p: ProviderConfig, model: string) {
    const next = model.trim();
    if (next === String(p.model ?? "").trim()) return;
    setSavedTip("");
    try {
      await api.saveProvider({ ...p, model: next });
      await load();
      setSavedTip(`「${String(p.name ?? "")}」的模型已改为 ${next || "（空）"}`);
    } catch (e) {
      toastSticky({ tone: "err", text: `模型保存失败：${String(e)}` });
    }
  }

  const list = rows.filter((r) => r.kind === kind);

  /** 弹窗内正在编辑的类型：编辑已有通道时跟记录自身的 kind 走，新建时跟标签页走 */
  const editKind: ProviderKind = (editing?.kind as ProviderKind | undefined) ?? kind;
  const kindLabel = (k: ProviderKind) => KINDS.find((x) => x.key === k)?.label ?? k;

  function openEdit(partial: Partial<ProviderConfig>) {
    setSavedTip("");
    setEditing({ ...partial, kind: (partial.kind as ProviderKind | undefined) ?? kind });
    setApiKey("");
    setProbeMsg(null);
    setModelList([]);
    setProbing("");
  }

  /**
   * 新建时在弹窗内切换类型。
   * 必须连带清空名称/地址/模型：文本的模型名留在视频通道上，保存后必然连不通。
   */
  function switchKind(next: ProviderKind) {
    if (!editing || editing.id) return;
    setEditing({ ...blank(next), id: undefined });
    setApiKey("");
    setProbeMsg(null);
    setModelList([]);
    setProbing("");
  }

  async function save() {
    if (!editing) return;
    const name = String(editing.name ?? "").trim();
    const base = String(editing.base_url ?? "").trim();
    if (!name || !base) {
      await notify("通道名称与 Base URL 必填");
      return;
    }
    // 关键修复：提交的是「弹窗里的类型」，不是「当前标签页的 kind」。
    // 以前无条件写 kind（标签页 state），用户在文本标签下建视频通道会被静默存成 text。
    const targetKind = editKind;
    setBusy(true);
    try {
      const saved = await api.saveProvider({
        ...editing,
        kind: targetKind,
        api_key_masked: apiKey ? undefined : editing.api_key_masked,
        // 明文 key 只在此处一次性递交后端加密，前端不保存
        ...(apiKey ? ({ api_key: apiKey } as unknown as Partial<ProviderConfig>) : {}),
      });
      const savedKind = (saved?.kind as ProviderKind | undefined) ?? targetKind;
      const savedName = String(saved?.name ?? name);
      const savedModel = String(saved?.model ?? "");
      setApiKey("");
      setEditing(null);
      // 保存后自动跳到实际落库的标签页，避免"存了却在当前标签看不见"
      setKind(savedKind);
      await load();
      setSavedTip(`已保存到「${kindLabel(savedKind)}」通道：${savedName}${savedModel ? ` · 模型 ${savedModel}` : ""}`);
    } catch (e) {
      toastSticky({ tone: "err", text: `通道保存失败：${String(e)}（弹窗里的内容未落库，改完再点保存）` });
    } finally {
      setBusy(false);
    }
  }

  async function test(p: ProviderConfig) {
    setTesting(p.id);
    try {
      const r = await api.testProvider(p.id);
      setResults((m) => ({ ...m, [p.id]: r }));
      // 后端已把本次结果写回 provider_config（last_test_*），这里同步进 rows：
      // 徽章立即按「本次结果」变，重新打开设置页时又能从持久化结果读回同样的结论。
      if (r.last_test_at !== undefined || r.last_test_ok !== undefined || r.last_test_msg !== undefined) {
        setRows((m) =>
          m.map((row) =>
            row.id === p.id
              ? {
                  ...row,
                  last_test_at: r.last_test_at ?? row.last_test_at,
                  last_test_ok: r.last_test_ok ?? row.last_test_ok,
                  last_test_msg: r.last_test_msg ?? row.last_test_msg,
                }
              : row,
          ),
        );
      }
    } catch (e) {
      setResults((m) => ({ ...m, [p.id]: { ok: false, message: String(e), latency_ms: 0 } }));
    } finally {
      setTesting("");
    }
  }

  async function remove(p: ProviderConfig) {
    const ok = await confirmAction({
      title: "删除通道？",
      desc: `「${p.name}」删除后，已选它的操作会失去模型来源，不可恢复。`,
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    await api.deleteProvider(p.id);
    await load();
  }

  /** 弹窗内：测试连接（未保存也能测） */
  async function probeInModal() {
    if (!editing) return;
    const base = String(editing.base_url ?? "").trim();
    if (!base) {
      setProbeMsg({ ok: false, text: "先填 Base URL" });
      return;
    }
    setProbing("test");
    setProbeMsg(null);
    try {
      const r = await api.probeProvider({
        id: editing.id,
        base_url: base,
        api_key: apiKey || undefined,
        timeout_sec: Number(editing.timeout_sec ?? 30),
      });
      setProbeMsg({ ok: r.ok, text: `${r.message}（${r.latency_ms}ms）` });
      if (r.ok && r.models && r.models.length > 0) setModelList(r.models);
    } catch (e) {
      setProbeMsg({ ok: false, text: String(e) });
    } finally {
      setProbing("");
    }
  }

  /** 弹窗内：获取模型列表 */
  async function fetchModels() {
    if (!editing) return;
    const base = String(editing.base_url ?? "").trim();
    if (!base) {
      setProbeMsg({ ok: false, text: "先填 Base URL" });
      return;
    }
    setProbing("models");
    setProbeMsg(null);
    try {
      const r = await api.fetchModels({
        id: editing.id,
        base_url: base,
        api_key: apiKey || undefined,
        timeout_sec: Number(editing.timeout_sec ?? 30),
      });
      if (r.ok) {
        const models = r.models ?? [];
        setModelList(models);
        setProbeMsg({ ok: true, text: `${r.message} · 点下面任意模型即可回填默认模型` });
        if (models.length === 1) setEditing((s) => ({ ...(s ?? {}), model: models[0].id }));
      } else {
        setModelList([]);
        setProbeMsg({ ok: false, text: r.message });
      }
    } catch (e) {
      setModelList([]);
      setProbeMsg({ ok: false, text: String(e) });
    } finally {
      setProbing("");
    }
  }

  return {
    kind, setKind, rows, setRows, loadError, setLoadError, savedTip, setSavedTip,
    editing, setEditing, apiKey, setApiKey, busy, setBusy, testing, setTesting, results, setResults,
    probing, setProbing, probeMsg, setProbeMsg, modelList, setModelList,
    load, list, kindLabel, editKind, modelChoicesOf, quickSetModel, openEdit, switchKind,
    save, test, remove, probeInModal, fetchModels,
  };
}

export type SettingsProviders = ReturnType<typeof useSettingsProviders>;
