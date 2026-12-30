import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, RotateCcw, Star } from "lucide-react";
import { Badge, Button, Card, EmptyState, Input, SectionTitle, toastSticky } from "../../../components/ui";
import { api, assetUrl, type ModelInfo, type ProviderConfig } from "../../../lib/api";
import { invalidateChannels } from "../../../lib/channels";
import {
  cardStateOf,
  fetchedAgoText,
  lastFailText,
  logoColor,
  logoInitial,
  matchVendorKey,
  parseModelsCache,
  parseModelsJson,
} from "../../../lib/providerModels";
import { cn } from "../../../lib/utils";
import { KINDS, VENDORS, isLocalUrl } from "../shared";
import { DangerAction } from "../DangerAction";
import { FoldNote } from "../FoldNote";
import { SaveState } from "../SaveState";
import type { SettingsApi } from "../useSettings";

/** 厂商卡片墙：三态状态点 + 就地展开表单（不弹窗、不跳页） + 模型勾选/默认 */
export function ProviderSection({ s }: { s: SettingsApi }) {
  const {
    kind, rows, loadError, savedTip, setSavedTip, modelFetching, fetchedModels, modelMsg,
    logos, logoBusy, load, modelChoicesOf, quickSetModel, saveCheckedModels, test, remove,
    fetchLogoFor, fetchLogoForCustom, resetLogoFor, busy, setBusy, setModelFetching,
  } = s;
  const kindMeta = KINDS.find((k) => k.key === kind)!;

  const [openKey, setOpenKey] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [baseInput, setBaseInput] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [defaultModel, setDefaultModel] = useState("");
  const [manualModel, setManualModel] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [proxyMode, setProxyMode] = useState<"auto" | "direct" | "proxy">("auto");
  const [localModels, setLocalModels] = useState<ModelInfo[]>([]);
  const [localMsg, setLocalMsg] = useState("");
  /** 已配置厂商卡：API Key 默认掩码显示，点「修改」才展开输入框 */
  const [editingKey, setEditingKey] = useState(false);
  /** 高级折叠（Base URL / 网络路线），默认收起 */
  const [advOpen, setAdvOpen] = useState(false);
  /** 粘完 Key 自动拉模型列表：每个厂商本次会话只自动一次 */
  const autoFetchedRef = useRef<Set<string>>(new Set());

  /** 按名称或 base_url 域名把库里的配置归到厂商卡片 */
  const vendorRows = useMemo(() => {
    const map = new Map<string, ProviderConfig[]>();
    for (const p of rows) {
      const key = matchVendorKey(VENDORS, String(p.name ?? ""), String(p.base_url ?? ""));
      const list = map.get(key) ?? [];
      list.push(p);
      map.set(key, list);
    }
    return map;
  }, [rows]);

  /** 当前分类可见的厂商：能力目录里有该能力，或该厂商在本类已有配置 */
  const visibleVendors = useMemo(
    () => VENDORS.filter((v) => (v.models[kind] ?? []).length > 0 || (vendorRows.get(v.key) ?? []).some((p) => p.kind === kind)),
    [kind, vendorRows],
  );

  /** 当前展开卡对应的配置行（同一厂商同一类可能有多条，取第一条） */
  const activeRow = (vendorRows.get(openKey) ?? []).find((p) => p.kind === kind) ?? null;
  const activeVendor = VENDORS.find((v) => v.key === openKey) ?? null;

  const resetDraft = (vkey: string, row: ProviderConfig | null) => {
    const v = VENDORS.find((x) => x.key === vkey);
    setOpenKey(vkey);
    setKeyInput("");
    setBaseInput(String(row?.base_url ?? v?.base ?? ""));
    setChecked(parseModelsJson(row?.models_json));
    setDefaultModel(String(row?.model ?? (v?.models[kind] ?? [])[0] ?? ""));
    setManualModel("");
    setEnabled(Number(row?.enabled ?? 1) !== 0);
    setProxyMode(row?.proxy_mode ?? "auto");
    setEditingKey(false);
    setAdvOpen(false);
    const cached = parseModelsCache(row?.models_cache_json);
    setLocalModels(fetchedModels[row?.id ?? ""] ?? cached);
    setLocalMsg("");
  };

  // 切换分类时收起详情，避免把文本的模型勾选带到视频卡上
  useEffect(() => {
    setOpenKey("");
  }, [kind]);

  const toggleOpen = (vkey: string, row: ProviderConfig | null) => {
    if (openKey === vkey) {
      setOpenKey("");
      return;
    }
    resetDraft(vkey, row);
  };

  /** 模型候选优先级：本次拉取 > 缓存 > 该厂商预设 + 已勾/默认；都没有时回落库里已有模型 */
  const baseChoices = useMemo(() => {
    const set = new Set<string>();
    for (const m of localModels) set.add(m.id);
    const v = VENDORS.find((x) => x.key === openKey);
    for (const m of v?.models[kind] ?? []) set.add(m);
    if (activeRow) {
      for (const m of parseModelsJson(activeRow.models_json)) set.add(m);
      if (String(activeRow.model ?? "").trim()) set.add(String(activeRow.model).trim());
    }
    // 自定义/没预设且没拉到列表：回落库里已有模型，保留手填兜底
    if (set.size === 0) for (const m of modelChoicesOf(kind, activeRow)) set.add(m);
    return [...set];
  }, [localModels, openKey, kind, activeRow, modelChoicesOf]);

  const shownChoices = useMemo(
    () => [...new Set([...baseChoices, ...checked, ...(manualModel.trim() ? [manualModel.trim()] : [])])],
    [baseChoices, checked, manualModel],
  );

  const toggleCheck = (id: string) => {
    setChecked((cur) => {
      const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
      if (next.length > 0 && !next.includes(defaultModel)) setDefaultModel(next[0]);
      if (next.length === 0) setDefaultModel("");
      return next;
    });
  };

  /** 拉模型列表（免费 /models 接口，只自动一次；之后手点「刷新模型列表」） */
  const doFetchModels = async (plainKey = "") => {
    const vkey = openKey;
    if (!vkey) return;
    const base = baseInput.trim();
    if (!base) {
      setLocalMsg("先填 Base URL");
      return;
    }
    setModelFetching(activeRow?.id ?? vkey);
    setLocalMsg("");
    try {
      const r = await api.fetchModels({
        id: activeRow?.id,
        base_url: base,
        api_key: plainKey || undefined,
        timeout_sec: Number(activeRow?.timeout_sec ?? 30),
      });
      if (r.ok) {
        const list = r.models ?? [];
        setLocalModels(list);
        setLocalMsg(list.length > 0
          ? `取到 ${list.length} 个模型，勾选常用的即可（也可手填）`
          : "该厂商可能没开模型列表接口，可手动填模型名");
        if (activeRow?.id) await load();
      } else {
        setLocalMsg(r.message || "模型列表拉取失败，可手动填模型名");
      }
    } catch (e) {
      setLocalMsg(String(e));
    } finally {
      setModelFetching("");
    }
  };

  /** 粘完 Key 自动拉一次（每厂商本次会话仅一次，之后手点刷新） */
  const onKeyPaste = (val: string) => {
    setKeyInput(val);
    if (!val.trim() || !baseInput.trim()) return;
    if (autoFetchedRef.current.has(openKey)) return;
    autoFetchedRef.current.add(openKey);
    void doFetchModels(val);
  };

  /** 显式保存：有配置行走 saveVendor，未配置走新建；保存 + 自动测一次 + 抓 logo */
  const onSave = async () => {
    const vkey = openKey;
    const v = VENDORS.find((x) => x.key === vkey);
    if (!vkey || !v) return;
    // 自定义/中转：点保存时即使校验未过也先按当前 Base URL 自动抓一次图标（静默，不阻塞保存）
    if (v.key === "custom" && baseInput.trim()) void fetchLogoForCustom(activeRow, baseInput.trim());
    if (!baseInput.trim()) {
      toastSticky({ tone: "err", text: "Base URL 必填（点开「高级」可改）" });
      return;
    }
    const isNew = !activeRow;
    // 未配置厂商：API Key 必填（本地服务地址除外，如 Ollama）
    if (isNew && !keyInput.trim() && !isLocalUrl(baseInput)) {
      toastSticky({ tone: "err", text: "API Key 必填" });
      return;
    }
    const finalChecked = [...checked, ...(manualModel.trim() ? [manualModel.trim()] : [])];
    const finalDefault = defaultModel.trim() || manualModel.trim() || finalChecked[0] || "";
    setBusy(true);
    try {
      const payload: Partial<ProviderConfig> = {
        ...(activeRow ?? {}),
        kind,
        name: activeRow?.name ?? v.name,
        base_url: baseInput.trim(),
        model: finalDefault,
        enabled: enabled ? 1 : 0,
        proxy_mode: proxyMode,
        models_json: JSON.stringify(finalChecked),
        ...(keyInput.trim() ? ({ api_key: keyInput.trim() } as unknown as Partial<ProviderConfig>) : {}),
      };
      const saved = await api.saveProvider(payload);
      setKeyInput("");
      setEditingKey(false);
      invalidateChannels();
      await load();
      const name = String(saved?.name ?? v.name);
      toastSticky({ tone: "ok", text: `已保存「${name}」的模型配置` });
      if (saved?.id) {
        // 保存后自动测一次，状态点据此转绿/黄（首次保存与换了 Key 都测）
        if (isNew || keyInput.trim()) await test(saved as ProviderConfig);
        void fetchLogoFor(saved as ProviderConfig, baseInput.trim());
      }
    } catch (e) {
      toastSticky({ tone: "err", text: `保存「${v.name}」失败：${String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  /** 卡片上直接改模型、失焦即存（现有 quickSetModel 快捷路径） */
  const quickSet = (p: ProviderConfig, val: string) => {
    const checkedList = parseModelsJson(p.models_json);
    if (checkedList.length > 0 && val && !checkedList.includes(val)) {
      void saveCheckedModels(p, [...checkedList, val], val);
      return;
    }
    void quickSetModel(p, val);
  };

  return (
    <>
      <SectionTitle band extra={
        <span className="flex items-center gap-2">
          <span className="text-micro text-ink-500">选厂商 → 填 Key → 勾选常用模型</span>
          <SaveState saved={!!savedTip} error={loadError} />
        </span>
      }>
        模型配置
      </SectionTitle>

      <div className="px-1">
        <FoldNote text={`${kindMeta.label}：${kindMeta.hint}。API Key 加密存在本机，界面只回显尾号。`} />
      </div>

      {loadError ? (
        <div className="rounded bg-red-500/10 px-2 py-1 text-micro text-red-300">
          配置列表读取失败：{loadError}
          <button className="ml-2 underline" onClick={() => void load()}>重试</button>
        </div>
      ) : null}
      {savedTip ? (
        <div className="flex items-center gap-2 rounded bg-emerald-500/10 px-2 py-1 text-micro text-emerald-300">
          {savedTip}
          <button className="ml-auto text-ink-400 underline" onClick={() => setSavedTip("")}>知道了</button>
        </div>
      ) : null}

      {visibleVendors.length === 0 ? (
        <EmptyState title={`还没有${kindMeta.label}厂商`} desc="在下方「高级设置」里可调整代理，或切换分类查看其它厂商。" />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleVendors.map((v) => {
            const p = (vendorRows.get(v.key) ?? []).find((r) => r.kind === kind) ?? null;
            const state = cardStateOf(p);
            const dot = state === "active" ? "bg-emerald-400" : state === "failed" ? "bg-amber-400" : "bg-ink-600";
            const dotLabel = state === "active" ? "启用中" : state === "failed" ? "连接失败" : "未配置";
            const badges = KINDS.filter((k) => (v.models[k.key] ?? []).length > 0 || (vendorRows.get(v.key) ?? []).some((r) => r.kind === k.key));
            // 已配置厂商按行 id 查；未配置预设按厂商 key 查（打开设置页也会为预设抓一次）
            const logo = logos[String(p?.id ?? "")] || logos[v.key];
            /** 展开表单里的图标状态位（自定义厂商）：行 id 或自定义 key 均查 */
            const formLogoKey = String(p?.id || v.key);
            const formLogo = logos[formLogoKey];
            const formLogoBusy = !!logoBusy[formLogoKey];
            const isOpen = openKey === v.key;
            const choices = p ? modelChoicesOf(kind, p) : [];
            const needKey = !isLocalUrl(baseInput);
            return (
              <div
                key={v.key}
                className={cn("min-w-0", isOpen && "col-span-full")}
                data-f2-vendor={v.key}
                data-f2-card-state={state}
              >
                <Card
                  className={cn(
                    "flex flex-col gap-2 p-3 transition-colors",
                    !isOpen && "h-full",
                    isOpen && "ring-1 ring-ember-500/40",
                  )}
                >
                  <div className="flex items-start gap-2.5">
                    <div
                      className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg text-body font-semibold text-white"
                      style={{ backgroundColor: logoColor(v.key) }}
                      title={logo ? "已载入官方图标" : "首字色块"}
                    >
                      {logo ? (
                        <img src={assetUrl(logo)} alt="" className="h-full w-full object-contain" />
                      ) : (
                        logoInitial(v.name)
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-body font-medium text-ink-100">{v.name}</span>
                        <span
                          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)}
                          title={state === "failed" ? lastFailText(p) : dotLabel}
                        />
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {badges.map((k) => (
                          <span key={k.key} className="rounded bg-ink-800 px-1 py-0 text-micro text-ink-400">{k.badge}</span>
                        ))}
                      </div>
                    </div>
                    {logo ? (
                      <button
                        type="button"
                        onClick={() => void resetLogoFor(p ?? ({ id: v.key, name: v.name } as ProviderConfig))}
                        title="重置为首字块"
                        className="f2-focus rounded px-1 text-micro text-ink-500 hover:text-ink-200"
                      >
                        重置图标
                      </button>
                    ) : null}
                  </div>

                  <div className="text-micro text-ink-400">
                    {state === "active" ? (
                      <span className="truncate" title={String(p?.model ?? "")}>当前模型：{p?.model || "未指定"}</span>
                    ) : state === "failed" ? (
                      <span className="text-amber-300/90" title={lastFailText(p)}>最近测试失败 · 悬停看原因</span>
                    ) : (
                      <span>还没配置，点「配置」开始</span>
                    )}
                  </div>

                  <div className="mt-auto flex items-center gap-2">
                    {p ? (
                      <input
                        list={`vm-${v.key}`}
                        defaultValue={String(p.model ?? "")}
                        key={`${p.id}-${String(p.model ?? "")}`}
                        placeholder="改模型，失焦即存"
                        title="直接改默认模型，失焦即存；只显示该厂商勾选的模型"
                        onBlur={(e) => quickSet(p, e.target.value)}
                        className="h-6 min-w-0 flex-1 rounded bg-ink-950/60 px-1.5 font-mono text-micro text-ink-200 outline-none focus:ring-1 focus:ring-ember-500/40"
                      />
                    ) : (
                      <span className="flex-1" />
                    )}
                    <datalist id={`vm-${v.key}`}>
                      {choices.map((m) => <option key={m} value={m} />)}
                    </datalist>
                    <Button size="sm" variant={state === "unconfigured" ? "primary" : "ghost"} onClick={() => toggleOpen(v.key, p)}>
                      {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      {state === "unconfigured" ? "配置" : "详情"}
                    </Button>
                  </div>
                </Card>

                {/* 卡片下就地展开表单：不弹窗、不跳页 */}
                {isOpen && activeVendor ? (
                  <Card className="mt-2 space-y-3 rounded-card p-3 ring-1 ring-ember-500/30" data-f2-vendor-detail={v.key}>
                    <div className="flex items-center justify-between">
                      <span className="text-body font-medium text-ink-100">配置「{activeVendor.name}」· {kindMeta.label}</span>
                      <Badge tone={state === "active" ? "ok" : state === "failed" ? "warn" : "neutral"}>{dotLabel}</Badge>
                    </div>

                    {/* 自定义/中转：图标状态位（自动获取；抓取中转圈 / 已抓到缩略图 / 未抓到首字块+重试） */}
                    {v.key === "custom" ? (
                      <div
                        className="flex items-center gap-2 rounded-md bg-ink-950/40 px-2 py-1.5"
                        data-f2-logo-state={formLogoBusy ? "loading" : formLogo ? "ok" : "fail"}
                      >
                        <div
                          className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg text-body font-semibold text-white"
                          style={{ backgroundColor: logoColor("custom") }}
                          title={formLogo ? "已载入官方图标" : "首字色块"}
                        >
                          {formLogoBusy ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : formLogo ? (
                            <img src={assetUrl(formLogo)} alt="" className="h-full w-full object-contain" />
                          ) : (
                            logoInitial(activeRow?.name ?? v.name)
                          )}
                        </div>
                        <span className="min-w-0 flex-1 text-micro text-ink-400">
                          {formLogoBusy ? "正在获取图标…" : formLogo ? "已获取图标" : "未获取到图标，已回落首字块"}
                        </span>
                        {!formLogoBusy && !formLogo ? (
                          <Button
                            size="sm"
                            variant="outline"
                            data-f2-logo-retry="1"
                            title="按当前 Base URL 再试一次（手动重试不受会话去重限制）"
                            onClick={() => void fetchLogoForCustom(activeRow, baseInput.trim(), true)}
                          >
                            <RotateCcw size={12} /> 重试
                          </Button>
                        ) : null}
                      </div>
                    ) : null}

                    {/* 已配置卡：状态行（当前模型 + 上次测试时间 / 结果） */}
                    {activeRow ? (
                      <div
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded bg-ink-950/50 px-2 py-1.5 text-micro text-ink-400"
                        data-f2-provider-status="1"
                      >
                        <span>
                          当前模型：<span className="font-mono text-ink-200">{activeRow.model || "未指定"}</span>
                        </span>
                        <span>
                          上次测试：
                          {activeRow.last_test_at
                            ? `${String(activeRow.last_test_at).replace("T", " ").slice(0, 16)} · ${Number(activeRow.last_test_ok) === 1 ? "通过" : "失败"}`
                            : "还没测过"}
                        </span>
                        {Number(activeRow.last_test_ok) === 0 && activeRow.last_test_msg ? (
                          <span className="text-amber-300" title={lastFailText(activeRow)}>{activeRow.last_test_msg}</span>
                        ) : null}
                      </div>
                    ) : null}

                    {/* API Key：未配置密码输入必填；已配置默认掩码显示，点「修改」才输入新值 */}
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-micro text-ink-400">
                          API Key{activeRow?.api_key_masked ? "（已保存）" : needKey ? "（必填）" : "（本地服务可不填）"}
                        </span>
                        {activeRow?.api_key_masked && !editingKey ? (
                          <button
                            type="button"
                            onClick={() => setEditingKey(true)}
                            className="f2-focus rounded px-1.5 text-micro text-ember-300 hover:bg-ember-500/10"
                            data-f2-key-edit="1"
                          >
                            修改
                          </button>
                        ) : null}
                      </div>
                      {activeRow?.api_key_masked && !editingKey ? (
                        <div className="flex h-9 items-center rounded-md bg-ink-800 px-2 font-mono text-note text-ink-300" data-f2-key-masked="1">
                          {activeRow.api_key_masked}
                        </div>
                      ) : (
                        <Input
                          type="password"
                          value={keyInput}
                          onChange={(e) => onKeyPaste(e.target.value)}
                          required={!activeRow && needKey}
                          placeholder={
                            activeRow?.api_key_masked
                              ? "输入新 Key 替换，留空保持原 Key"
                              : "粘贴 Key 后自动拉一次模型列表"
                          }
                        />
                      )}
                    </div>

                    {/* 高级折叠：Base URL（厂商自动带出，可改）+ 网络路线 */}
                    <div className="rounded-md border border-ink-800/70">
                      <button
                        type="button"
                        onClick={() => setAdvOpen((x) => !x)}
                        aria-expanded={advOpen}
                        className="f2-focus flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-micro text-ink-400 hover:bg-ink-850/60"
                        data-f2-provider-advanced="1"
                      >
                        {advOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>高级</span>
                        <span className="truncate text-ink-500">Base URL（厂商已自动带出，可改）· 网络路线</span>
                      </button>
                      {advOpen ? (
                        <div className="space-y-2 px-2 pb-2 pt-0.5">
                          <label className="block space-y-1" data-f2-base-url="1">
                            <span className="text-micro text-ink-400">Base URL</span>
                            <Input
                              value={baseInput}
                              onChange={(e) => setBaseInput(e.target.value)}
                              onBlur={() => {
                                // 自定义/中转：Base URL 填好失焦即自动抓图标（静默、不弹错、不阻塞）
                                if (v.key === "custom") void fetchLogoForCustom(activeRow, baseInput.trim());
                              }}
                              placeholder="https://api.example.com/v1"
                            />
                          </label>
                          <label className="flex items-center gap-1.5 text-micro text-ink-300">
                            网络路线
                            <select
                              value={proxyMode}
                              onChange={(e) => setProxyMode(e.target.value as "auto" | "direct" | "proxy")}
                              className="rounded bg-ink-950/60 px-1 py-0.5 text-micro text-ink-200 outline-none"
                            >
                              <option value="auto">自动（智能直连）</option>
                              <option value="direct">强制直连</option>
                              <option value="proxy">强制代理</option>
                            </select>
                          </label>
                        </div>
                      ) : null}
                    </div>

                    {/* 模型：勾选列表（显示已勾，可增删，默认标记） */}
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-micro font-medium text-ink-300">勾选常用模型</span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!!modelFetching}
                          title="手动重新拉取 /models（免费接口）"
                          onClick={() => void doFetchModels(keyInput)}
                        >
                          {modelFetching ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                          刷新模型列表
                        </Button>
                        <span className="text-micro text-ink-500">
                          {fetchedAgoText(activeRow?.models_fetched_at)}
                        </span>
                      </div>
                      {localMsg || modelMsg[activeRow?.id ?? ""] ? (
                        <div className="rounded bg-ink-850 px-2 py-1 text-micro text-ink-400">
                          {localMsg || modelMsg[activeRow?.id ?? ""]}
                        </div>
                      ) : null}
                      {shownChoices.length > 0 ? (
                        <div className="f2-thin-scroll max-h-[168px] space-y-1 overflow-y-auto rounded-md bg-ink-950/60 p-2">
                          {shownChoices.map((m) => {
                            const on = checked.includes(m);
                            const isDefault = defaultModel === m;
                            return (
                              <div key={m} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-ink-850/60">
                                <input
                                  type="checkbox"
                                  checked={on}
                                  onChange={() => toggleCheck(m)}
                                  className="accent-ember-500"
                                  aria-label={`勾选模型 ${m}`}
                                />
                                <span className="min-w-0 flex-1 truncate font-mono text-micro text-ink-200" title={m}>{m}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!on) setChecked((cur) => [...cur, m]);
                                    setDefaultModel(m);
                                  }}
                                  title={isDefault ? "当前默认模型" : "设为默认模型"}
                                  className={cn(
                                    "f2-focus inline-flex items-center gap-0.5 rounded px-1 text-micro",
                                    isDefault ? "bg-ember-500/20 text-ember-300" : "text-ink-500 hover:text-ink-200",
                                  )}
                                >
                                  <Star size={11} fill={isDefault ? "currentColor" : "none"} /> 默认
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                      <Input
                        value={manualModel}
                        onChange={(e) => setManualModel(e.target.value)}
                        placeholder="厂商没开模型列表接口？在这里手填模型名"
                      />
                    </div>

                    {/* 启用开关（默认开） */}
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        onClick={() => setEnabled((x) => !x)}
                        className={cn(
                          "f2-focus inline-flex items-center gap-1.5 text-micro",
                          enabled ? "text-ink-200" : "text-ink-500",
                        )}
                        data-f2-enable-switch="1"
                      >
                        <span className={cn("relative h-4 w-7 rounded-full transition-colors", enabled ? "bg-emerald-500" : "bg-ink-700")}>
                          <span
                            className={cn(
                              "absolute top-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-transform",
                              enabled ? "translate-x-3.5" : "translate-x-0.5",
                            )}
                          />
                        </span>
                        启用
                      </button>
                    </div>

                    {/* 保存 / 删除（删除需二次确认） */}
                    <div className="flex flex-wrap items-center gap-2 border-t border-ink-800 pt-2">
                      <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void onSave()}>
                        {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} 保存
                      </Button>
                      {activeRow ? (
                        <DangerAction
                          label="删除"
                          confirmWord="确认删除"
                          impact={`删除「${activeRow.name}」：会移除它的地址、Key 与模型配置，不可恢复。`}
                          onConfirm={() => void remove(activeRow)}
                        />
                      ) : null}
                      <span className="ml-auto text-micro text-ink-500">保存后自动检测一次</span>
                    </div>
                  </Card>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
