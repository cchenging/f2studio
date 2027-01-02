import { useCallback, useEffect, useRef, useState } from "react";
import { api, isTauri, type BackupResult, type ModelInfo, type ProviderConfig, type ProviderKind, type StorageInfo } from "../../lib/api";
import { confirmAction, notify, toastSticky } from "../../components/ui";
import { fmtSize } from "../../lib/utils";
import { invalidateChannels } from "../../lib/channels";
import { applyProxyPref, loadProxyPref, saveProxyPref, type ProxyPref } from "../../lib/netProxy";
import { checkedModelsOf, matchVendorKey, mergeModelChoices, modelOptionsOf, sameModelName } from "../../lib/providerModels";
import {
  KINDS,
  ProbeState,
  blank,
  VENDORS,
  type Vendor,
  dirOf,
  healthOf,
  isLocalUrl,
  parseTestAt,
  testWhenText,
  STALE_DAYS,
  DAY_MS,
} from "./shared";

export interface SmartProxyStatus {
  ok: boolean;
  enabled: boolean;
  smart: boolean;
  url_configured: boolean;
  learned: { domain: string; mode: "直连" | "代理" }[];
}

/**
 * 2026-12-30 补抓机制：本次应用会话已尝试抓过 logo 的厂商（成功或失败都记）。
 * 放在模块级而不是 hook 内：设置页每次打开都会重新挂载 useSettings，放 hook 里会每开一次设置就重试一轮，
 * 失败的厂商（如 API 域名不提供 favicon）会被反复联网。模块级 Set 在整次应用运行期间只试一次。
 */
const logoTried = new Set<string>();
/** 每个 key 上次尝试抓取时用的 Base URL：自定义厂商改了 Base URL（新目标）时允许再抓一次，同一 Base 失败不反复试 */
const logoTriedBase = new Map<string, string>();
/** 本会话已成功抓到的 logo 路径：设置页重挂载时直接回填，不用再问后端（后端也有本地命中秒回兜底） */
const logoPaths = new Map<string, string>();

/** 模型配置：列表加载、增删改、厂商卡片墙勾选、logo 抓取与智能代理 */
export function useSettingsProviders() {
  const [kind, setKind] = useState<ProviderKind>("text");
  const [rows, setRows] = useState<ProviderConfig[]>([]);
  /** 列表读取失败时保留原数据并把错误显示出来，而不是静默清空成"没有配置" */
  const [loadError, setLoadError] = useState<string>("");
  /** 保存成功后的落地提示：明确告诉用户存进了哪个标签页 */
  const [savedTip, setSavedTip] = useState<string>("");
  const [editing, setEditing] = useState<Partial<ProviderConfig> | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<string>("");
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string; latency_ms: number }>>({});

  // 弹窗内的探测状态（保留兼容，主界面已改为卡片状态点）
  const [probing, setProbing] = useState<"" | "test" | "models">("");
  const [probeMsg, setProbeMsg] = useState<ProbeState | null>(null);
  const [modelList, setModelList] = useState<ModelInfo[]>([]);

  // 厂商卡片墙
  const [logos, setLogos] = useState<Record<string, string>>({});
  /** 正在抓 logo 的 key（表单状态位显示转圈；抓完无论成败都清掉） */
  const [logoBusy, setLogoBusy] = useState<Record<string, boolean>>({});
  const [modelFetching, setModelFetching] = useState<string>("");
  const [fetchedModels, setFetchedModels] = useState<Record<string, ModelInfo[]>>({});
  const [modelMsg, setModelMsg] = useState<Record<string, string>>({});
  const autoFetched = useRef<Set<string>>(new Set());

  // 高级设置：智能直连
  const [proxy, setProxy] = useState<ProxyPref>(() => loadProxyPref());
  const [proxySaved, setProxySaved] = useState(false);
  const [proxyWarn, setProxyWarn] = useState("");
  const [proxyStatus, setProxyStatus] = useState<SmartProxyStatus | null>(null);

  const refreshProxyStatus = useCallback(async () => {
    try {
      setProxyStatus(await api.smartProxyStatus());
    } catch {
      /* 浏览器预览模式没有后端，忽略 */
    }
  }, []);

  useEffect(() => {
    void applyProxyPref(proxy);
    void refreshProxyStatus();
    // 只在挂载时把已存偏好推一次，避免每次渲染都发命令
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commitProxy = async (next: ProxyPref) => {
    setProxy(next);
    const r = saveProxyPref(next);
    setProxySaved(r.ok);
    setProxyWarn(r.ok ? "" : r.warn ?? "保存失败");
    const ok = await applyProxyPref(next);
    if (!ok && r.ok) setProxyWarn("代理设置已存本机，但后端未确认（浏览器预览模式正常）");
    await refreshProxyStatus();
  };

  const load = useCallback(async () => {
    try {
      const list = await api.providers();
      setRows(list);
      setLoadError("");
      // 2026-12-30 补抓机制：老配置（功能上线前就配好的厂商）打开设置页不会走保存，这里统一补抓一次。
      // 后端若已有本地文件会直接秒回（不联网）；本会话已试过的厂商记在 logoTried，失败不反复试。
      for (const p of list) {
        if (String(p.base_url ?? "").trim()) void fetchLogoFor(p);
      }
      // 2026-12-30：未配置但带 logo_host 预设的厂商也补抓一次（文件 key 用厂商 key，如 openai.ico）；
      // 已配置的厂商走上面的行 id key，不重复抓厂商 key。
      for (const v of VENDORS) {
        if (!v.logo_host || !v.base) continue;
        const configured = list.some(
          (p) => matchVendorKey(VENDORS, String(p.name ?? ""), String(p.base_url ?? "")) === v.key,
        );
        if (!configured) void fetchLogoForVendor(v);
      }
    } catch (e) {
      setLoadError(String(e));
    }
  }, []);

  /** 某类模型的候选：内置预设 + 库里已有模型；传 p 时只显示该厂商勾选的模型 */
  function modelChoicesOf(pk: string, p?: ProviderConfig | null) {
    const k = (KINDS.find((x) => x.key === pk)?.key ?? "text") as ProviderKind;
    const builtin: string[] = [];
    for (const v of VENDORS) {
      for (const m of v.models[k] ?? []) builtin.push(m);
    }
    const fromRows: string[] = [];
    for (const r of rows) {
      if (String(r.kind ?? "") === pk && String(r.model ?? "").trim()) fromRows.push(String(r.model));
    }
    const all = mergeModelChoices(builtin, fromRows);
    return p ? modelOptionsOf(p, k, all) : all;
  }

  /** 卡片上直接改模型：不弹窗，失焦即存；只接受该通道已勾选的模型 */
  async function quickSetModel(p: ProviderConfig, model: string) {
    const next = model.trim();
    if (next === String(p.model ?? "").trim()) return;
    const checked = checkedModelsOf(p);
    if (!next || !checked.some((m) => sameModelName(m, next))) {
      toastSticky({ tone: "warn", text: `模型「${next}」还没勾选；请点「详情」先勾选，再设为当前模型` });
      return;
    }
    setSavedTip("");
    try {
      await api.saveProvider({ ...p, model: next });
      invalidateChannels();
      await load();
      setSavedTip(`「${String(p.name ?? "")}」的默认模型已改为 ${next || "（空）"}`);
    } catch (e) {
      toastSticky({ tone: "err", text: `模型保存失败：${String(e)}` });
    }
  }

  const list = rows.filter((r) => r.kind === kind);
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

  function switchKind(next: ProviderKind) {
    if (!editing || editing.id) return;
    setEditing({ ...blank(next), id: undefined });
    setApiKey("");
    setProbeMsg(null);
    setModelList([]);
    setProbing("");
  }

  /** 兼容旧弹窗保存 */
  async function save() {
    if (!editing) return;
    const name = String(editing.name ?? "").trim();
    const base = String(editing.base_url ?? "").trim();
    if (!name || !base) {
      await notify("服务名称与 Base URL 必填");
      return;
    }
    const targetKind = editKind;
    setBusy(true);
    try {
      const saved = await api.saveProvider({
        ...editing,
        kind: targetKind,
        api_key_masked: apiKey ? undefined : editing.api_key_masked,
        ...(apiKey ? ({ api_key: apiKey } as unknown as Partial<ProviderConfig>) : {}),
      });
      const savedKind = (saved?.kind as ProviderKind | undefined) ?? targetKind;
      const savedName = String(saved?.name ?? name);
      const savedModel = String(saved?.model ?? "");
      setApiKey("");
      setEditing(null);
      setKind(savedKind);
      invalidateChannels();
      await load();
      setSavedTip(`已保存「${savedName}」${savedModel ? ` · 默认模型 ${savedModel}` : ""}`);
    } catch (e) {
      toastSticky({ tone: "err", text: `保存失败：${String(e)}（弹窗里的内容未落库，改完再点保存）` });
    } finally {
      setBusy(false);
    }
  }

  /** 卡片详情显式保存：toast 写明存了哪个厂商；首次带 Key 保存后自动测一次 */
  async function saveVendor(
    p: ProviderConfig,
    patch: Partial<ProviderConfig>,
    plainKey?: string,
    autoTest = false,
    silent = false,
  ) {
    setBusy(true);
    try {
      const saved = await api.saveProvider({
        ...p,
        ...patch,
        api_key_masked: plainKey ? undefined : p.api_key_masked,
        ...(plainKey ? ({ api_key: plainKey } as unknown as Partial<ProviderConfig>) : {}),
      });
      invalidateChannels();
      await load();
      const name = String(saved?.name ?? p.name);
      if (!silent) toastSticky({ tone: "ok", text: `已保存「${name}」的配置` });
      if (autoTest && saved?.id) {
        await test({ ...p, ...saved } as ProviderConfig);
      }
      // Base URL 有变化或首次配置成功 → 静默抓一次官方 logo（失败不弹错）
      const newBase = String(patch.base_url ?? p.base_url ?? "").trim();
      if (newBase) void fetchLogoFor(p, newBase);
      return saved;
    } catch (e) {
      toastSticky({ tone: "err", text: `保存「${p.name}」失败：${String(e)}` });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function test(p: ProviderConfig) {
    setTesting(p.id);
    try {
      const r = await api.testProvider(p.id);
      setResults((m) => ({ ...m, [p.id]: r }));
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
      title: "删除配置？",
      desc: `「${p.name}」删除后，已选它的操作会失去模型来源，不可恢复。`,
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    await api.deleteProvider(p.id);
    invalidateChannels();
    await load();
  }

  /** 拉 /models（免费接口）；auto=true 表示粘完 Key 自动那一次 */
  async function fetchModelsFor(p: ProviderConfig, plainKey?: string, auto = false) {
    const base = String(p.base_url ?? "").trim();
    if (!base) {
      setModelMsg((m) => ({ ...m, [p.id]: "先填 Base URL" }));
      return;
    }
    setModelFetching(p.id);
    setModelMsg((m) => ({ ...m, [p.id]: "" }));
    try {
      const r = await api.fetchModels({
        id: p.id,
        base_url: base,
        api_key: plainKey || undefined,
        timeout_sec: Number(p.timeout_sec ?? 30),
      });
      if (r.ok) {
        const models = r.models ?? [];
        setFetchedModels((m) => ({ ...m, [p.id]: models }));
        setModelMsg((m) => ({
          ...m,
          [p.id]: models.length > 0
            ? `取到 ${models.length} 个模型，勾选常用的即可`
            : "该厂商可能没开模型列表接口，可手动填模型名",
        }));
        if (auto) autoFetched.current.add(p.id);
        await load(); // 读回 models_fetched_at 时间戳缓存
      } else {
        setModelMsg((m) => ({
          ...m,
          [p.id]: r.message || "模型列表拉取失败，可手动填模型名",
        }));
      }
    } catch (e) {
      setModelMsg((m) => ({ ...m, [p.id]: String(e) }));
    } finally {
      setModelFetching("");
    }
  }

  /** 粘完 API Key 自动拉一次（每厂商每会话仅一次，之后手点「刷新模型列表」） */
  function autoFetchAfterKey(p: ProviderConfig, plainKey: string) {
    if (!plainKey.trim() || !String(p.base_url ?? "").trim()) return;
    if (autoFetched.current.has(p.id)) return;
    autoFetched.current.add(p.id);
    void fetchModelsFor(p, plainKey, true);
  }

  /** 勾选常用模型 + 标默认（写 models_json 与 model 字段）；当前默认必须在勾选里 */
  async function saveCheckedModels(p: ProviderConfig, checked: string[], defaultModel?: string) {
    const next = mergeModelChoices(checked);
    const wanted = String(defaultModel ?? p.model ?? "").trim();
    const inList = next.find((m) => sameModelName(m, wanted));
    const fallback = inList ?? next[0] ?? "";
    const patch: Partial<ProviderConfig> = {
      models_json: JSON.stringify(next),
      model: fallback,
    };
    const saved = await saveVendor(p, patch, undefined, false, true);
    if (saved) setSavedTip(`「${String(saved.name ?? p.name)}」的模型勾选已保存，当前模型：${fallback || "未勾选"}`);
  }

  /** 静默抓官方 logo 的通用实现；失败不弹错不阻塞。每 key 每会话只试一次（logoTried 防护，失败不反复试）；
   * force=true 用于表单「重试」按钮：绕过本会话 logoTried 去重再试一次（手动重试不算自动补抓）。 */
  async function fetchLogo(key: string, baseUrl: string, logoHost?: string, force = false) {
    const base = baseUrl.trim();
    if (!base || !isTauri()) return false;
    const known = logoPaths.get(key);
    if (known && !force) {
      setLogos((m) => (m[key] === known ? m : { ...m, [key]: known }));
      return true;
    }
    const triedThisBase = logoTried.has(key) && logoTriedBase.get(key) === base;
    if (!force && triedThisBase) return false;
    logoTried.add(key);
    logoTriedBase.set(key, base);
    setLogoBusy((m) => ({ ...m, [key]: true }));
    try {
      const r = await api.logoFetch(key, base, logoHost);
      if (r.ok && r.path) {
        logoPaths.set(key, r.path);
        setLogos((m) => ({ ...m, [key]: r.path }));
        return true;
      }
      // 未抓到：清掉该 key 的旧路径记录，表单状态位回落首字块
      if (force) {
        logoPaths.delete(key);
        setLogos((m) => {
          const next = { ...m };
          delete next[key];
          return next;
        });
      }
      return false;
    } catch {
      /* 静默回落首字块 */
      return false;
    } finally {
      setLogoBusy((m) => {
        const next = { ...m };
        delete next[key];
        return next;
      });
    }
  }

  /** 已配置厂商：key 用 DB 行 id，预设命中时优先传 logo_host，未命中传空走后端派生兜底 */
  async function fetchLogoFor(p: ProviderConfig, baseUrl = String(p.base_url ?? "")) {
    const key = String(p.id || p.name || "custom");
    const vk = matchVendorKey(VENDORS, String(p.name ?? ""), baseUrl);
    const logoHost = VENDORS.find((v) => v.key === vk)?.logo_host;
    await fetchLogo(key, baseUrl, logoHost);
  }

  /** 未配置的预设厂商：key 用厂商 key（如 openai），用预设 base 与 logo_host 抓取 */
  async function fetchLogoForVendor(v: Vendor) {
    await fetchLogo(v.key, v.base, v.logo_host);
  }

  /** 自定义/中转厂商：Base URL 填好（失焦/保存/手动重试）时按现有候选链派生抓取；key 用行 id 或 custom */
  async function fetchLogoForCustom(p: Partial<ProviderConfig> | null, baseUrl: string, force = false) {
    const key = String(p?.id || "custom");
    await fetchLogo(key, baseUrl, undefined, force);
  }

  async function resetLogoFor(p: ProviderConfig) {
    const key = String(p.id || p.name || "custom");
    // 重置后本会话不再自动补抓，否则下次 load() 会把刚重置掉的图标又抓回来
    logoTried.add(key);
    logoPaths.delete(key);
    try {
      await api.logoReset(key);
      setLogos((m) => {
        const next = { ...m };
        delete next[key];
        return next;
      });
    } catch {
      /* 忽略 */
    }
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
    logos, logoBusy, modelFetching, setModelFetching, fetchedModels, modelMsg,
    proxy, proxySaved, proxyWarn, proxyStatus, commitProxy, refreshProxyStatus,
    load, list, kindLabel, editKind, modelChoicesOf, quickSetModel, openEdit, switchKind,
    save, saveVendor, test, remove, fetchModelsFor, autoFetchAfterKey, saveCheckedModels,
    fetchLogoFor, fetchLogoForCustom, resetLogoFor, probeInModal, fetchModels,
  };
}

export type SettingsProviders = ReturnType<typeof useSettingsProviders>;
