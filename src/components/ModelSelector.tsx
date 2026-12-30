/**
 * 流程条右侧的紧凑「模型选择器」（2026-12-30 模型配置页改造 · 第 5 项；同日模型粒度切换整改）。
 *
 * - 按钮显示当前生效的「通道 · 模型」（带 logo 小图标，没有 logo 时用彩底首字）；
 *   用的是通道默认模型时，模型名旁带「默认」角标；选了非默认模型只显示模型名。
 * - 点开小面板：按类型（文 / 图 / 视频 / 语音，默认当前页类型）列出所有启用通道；
 *   每个通道下第一项「默认模型」（= 通道行 model 字段），其后是该通道已勾选模型（models_json）逐个可点；
 * - 点选即切换，选择按「项目 + 类型」记在 localStorage（lib/modelSelector，providerId::model）；
 * - 生成入口经 API 客户端统一注入 provider_id + model_override，SubmitForecast 预告读同一份选择，切换后同步变化。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import { api, assetUrl, type ProviderConfig, type ProviderKind } from "../lib/api";
import { fetchChannels } from "../lib/channels";
import {
  MODEL_KINDS,
  activeSelectionOf,
  enabledChannels,
  getSelection,
  pageKindOf,
  setSelection,
  useSelectionTick,
} from "../lib/modelSelector";
import { logoColor, logoInitial, matchVendorKey, parseModelsJson } from "../lib/providerModels";
import { VENDORS } from "../views/settings/shared";
import { cn } from "../lib/utils";

/** 本地已缓存 logo 的查询缓存（只读查询，不触发联网抓取） */
const logoCache = new Map<string, string>();
const logoInflight = new Map<string, Promise<string>>();

function queryLogo(key: string): Promise<string> {
  if (logoCache.has(key)) return Promise.resolve(logoCache.get(key) ?? "");
  const old = logoInflight.get(key);
  if (old) return old;
  const p = api
    .logoGet(key)
    .then((r) => {
      const path = r.ok && r.path ? r.path : "";
      logoCache.set(key, path);
      return path;
    })
    .catch(() => "")
    .finally(() => {
      logoInflight.delete(key);
    });
  logoInflight.set(key, p);
  return p;
}

async function queryLogoAny(keys: string[]): Promise<string> {
  for (const k of keys) {
    if (!k) continue;
    const hit = await queryLogo(k);
    if (hit) return hit;
  }
  return "";
}

function useChannelLogo(provider: ProviderConfig | null): string {
  const keys = useMemo(() => {
    if (!provider) return [] as string[];
    const vk = matchVendorKey(VENDORS, String(provider.name ?? ""), String(provider.base_url ?? ""));
    return [String(provider.id ?? ""), vk].filter(Boolean);
  }, [provider]);
  const keyStr = keys.join("|");
  const [path, setPath] = useState(() => {
    for (const k of keys) {
      const hit = logoCache.get(k);
      if (hit) return hit;
    }
    return "";
  });
  useEffect(() => {
    if (keys.length === 0) {
      setPath("");
      return;
    }
    let alive = true;
    void queryLogoAny(keys).then((v) => {
      if (alive) setPath(v);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyStr]);
  return path;
}

/** 小图标：有 logo 时透明底只显示 logo 本身；没有 logo 才彩底 + 首字 */
function ChannelIcon({ provider, size = 18 }: { provider: ProviderConfig | null; size?: number }) {
  const logo = useChannelLogo(provider);
  const vk = provider ? matchVendorKey(VENDORS, String(provider.name ?? ""), String(provider.base_url ?? "")) : "custom";
  const box = size === 18 ? "h-[18px] w-[18px] rounded" : "h-7 w-7 rounded-md";
  const text = size === 18 ? "text-[10px]" : "text-micro";
  return (
    <span
      className={cn("grid shrink-0 place-items-center overflow-hidden font-semibold text-white", box, text)}
      style={{ backgroundColor: logo ? "transparent" : logoColor(vk) }}
      title={logo ? "已载入官方图标" : "首字色块"}
    >
      {logo ? (
        <img src={assetUrl(logo)} alt="" className="h-full w-full object-contain" />
      ) : (
        logoInitial(String(provider?.name ?? "?"))
      )}
    </span>
  );
}

/** 通道的默认模型（行 model 字段）与勾选模型（models_json，去掉与默认重复的项） */
function modelsOf(p: ProviderConfig): { def: string; others: string[] } {
  const def = String(p.model ?? "").trim();
  const checked = parseModelsJson(p.models_json);
  const others = checked.filter((m) => m !== def);
  return { def, others };
}

export function ModelSelector({ projectId, ws }: { projectId: string; ws: string }) {
  const pageKind = pageKindOf(ws);
  const tick = useSelectionTick();
  const [rows, setRows] = useState<ProviderConfig[] | null>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ProviderKind>(pageKind);
  const [loading, setLoading] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 切页面时面板类型跟当前页类型
  useEffect(() => {
    setTab(pageKind);
  }, [pageKind]);

  // 拉启用通道；设置页改完配置（invalidateChannels）或面板打开时刷新
  useEffect(() => {
    let alive = true;
    const load = () => {
      void fetchChannels().then((r) => {
        if (alive) setRows(r);
      });
    };
    load();
    window.addEventListener("f2-channels-changed", load);
    return () => {
      alive = false;
      window.removeEventListener("f2-channels-changed", load);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    void fetchChannels(true)
      .then((r) => {
        if (alive) setRows(r);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  // 点外面 / Esc 关闭
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = useMemo(() => {
    void tick;
    return activeSelectionOf(rows, pageKind, getSelection(projectId, pageKind));
  }, [rows, pageKind, projectId, tick]);

  const channel = active.channel;
  const overrideModel = active.model; // 非默认模型覆盖；空串 = 通道默认模型
  const defaultModel = String(channel?.model ?? "").trim();
  const shownModel = overrideModel || defaultModel;
  const isDefaultModel = !!channel && !overrideModel;

  const tabSel = getSelection(projectId, tab);
  const tabActive = activeSelectionOf(rows, tab, tabSel);
  const tabList = enabledChannels(rows, tab);
  const isAuto = !tabSel.providerId || !tabList.some((p) => p.id === tabSel.providerId);
  // 当前生效项高亮：自动/选择失效时按回落后的首通道 + 默认模型高亮，保证「看到的就是会用的」
  const tabChannelId = String(tabActive.channel?.id ?? "");
  const tabModel = tabActive.model;

  const label = channel
    ? `${String(channel.name ?? "").trim() || "未命名通道"}${shownModel ? ` · ${shownModel}` : ""}`
    : rows === null
      ? "读取模型…"
      : "未配置模型";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`当前生效模型：${label}${isDefaultModel ? "（通道默认）" : ""}（点击切换，按项目与类型记忆）`}
        data-f2-model-selector="1"
        data-f2-model-kind={pageKind}
        data-f2-model-active={channel?.id ?? ""}
        data-f2-model-model={shownModel}
        data-f2-model-override={overrideModel}
        data-f2-model-default={isDefaultModel ? "1" : "0"}
        data-f2-model-label={label}
        className={cn(
          "f2-focus inline-flex h-7 max-w-[340px] items-center gap-1.5 rounded-tag border px-1.5 text-micro transition-colors",
          open
            ? "border-ember-500/50 bg-ink-900 text-ink-100"
            : "border-[var(--f2-glass-line)] text-[var(--f2-t3)] hover:border-[var(--f2-t3)] hover:text-[var(--f2-t1)]",
        )}
      >
        <ChannelIcon provider={channel} size={18} />
        <span className="min-w-0 truncate" data-f2-model-label-text="1">{label}</span>
        {isDefaultModel && shownModel ? (
          <span
            className="shrink-0 rounded bg-ink-800 px-1 py-px text-[10px] leading-none text-ink-400"
            data-f2-model-default-badge="1"
            title="使用该通道的默认模型"
          >
            默认
          </span>
        ) : null}
        <ChevronDown size={12} className={cn("shrink-0 transition-transform", open && "rotate-180")} />
      </button>

      {open ? (
        <div
          className="absolute right-0 top-[calc(100%+6px)] z-[70] w-[340px] overflow-hidden rounded-card border border-ink-700 bg-ink-850 shadow-xl"
          data-f2-model-panel="1"
        >
          <div className="flex items-center gap-1 border-b border-ink-800 px-2 py-1.5">
            {MODEL_KINDS.map((k) => (
              <button
                key={k.key}
                type="button"
                data-f2-model-tab={k.key}
                aria-pressed={tab === k.key}
                onClick={() => setTab(k.key)}
                className={cn(
                  "f2-focus rounded px-2 py-0.5 text-micro transition-colors",
                  tab === k.key ? "bg-white text-ink-950" : "text-ink-400 hover:bg-white/[0.06] hover:text-ink-100",
                )}
              >
                {k.label}
              </button>
            ))}
            {loading ? <Loader2 size={12} className="ml-auto animate-spin text-ink-500" /> : null}
          </div>

          <div className="f2-thin-scroll max-h-[340px] overflow-y-auto p-1.5">
            <button
              type="button"
              data-f2-model-auto="1"
              aria-pressed={isAuto}
              onClick={() => {
                setSelection(projectId, tab, "", "");
                setOpen(false);
              }}
              className={cn(
                "f2-focus flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-micro transition-colors",
                isAuto ? "bg-ink-800 text-ink-100" : "text-ink-300 hover:bg-ink-800/60",
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium">自动（按优先级）</span>
                <span className="block truncate text-[11px] text-ink-500">
                  {tabList.length > 0 ? `当前会选：${tabList[0].name}${tabList[0].model ? ` · ${tabList[0].model}` : ""}` : "没有启用通道"}
                </span>
              </span>
              {isAuto ? <Check size={13} className="shrink-0 text-emerald-400" /> : null}
            </button>

            {tabList.length === 0 ? (
              <div className="px-2 py-3 text-micro text-ink-500">
                这一类还没有启用通道，去「设置 → 模型配置」添加。
              </div>
            ) : (
              tabList.map((p) => {
                const { def, others } = modelsOf(p);
                const channelSelected = tabChannelId === p.id;
                const defaultSelected = channelSelected && !tabModel;
                return (
                  <div
                    key={p.id}
                    data-f2-model-option={p.id}
                    data-f2-model-option-kind={tab}
                    data-f2-model-option-name={String(p.name ?? "")}
                    data-f2-model-option-model={String(p.model ?? "")}
                    data-f2-model-option-selected={channelSelected ? "1" : "0"}
                    className={cn(
                      "mt-1.5 rounded-md border p-1.5 transition-colors",
                      channelSelected ? "border-ember-500/40 bg-ember-500/[0.07]" : "border-ink-800 bg-ink-900/40",
                    )}
                  >
                    <div className="flex items-center gap-2 px-1 pb-1.5">
                      <ChannelIcon provider={p} size={24} />
                      <span className="min-w-0 flex-1 truncate text-note text-ink-100">{p.name || "未命名通道"}</span>
                      {channelSelected ? <Check size={12} className="shrink-0 text-ember-300" /> : null}
                    </div>

                    <div className="space-y-0.5">
                      <button
                        type="button"
                        data-f2-model-row={p.id}
                        data-f2-model-row-channel={p.id}
                        data-f2-model-row-model=""
                        data-f2-model-row-default="1"
                        data-f2-model-row-selected={defaultSelected ? "1" : "0"}
                        aria-pressed={defaultSelected}
                        onClick={() => {
                          setSelection(projectId, tab, String(p.id), "");
                          setOpen(false);
                        }}
                        className={cn(
                          "f2-focus flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-micro transition-colors",
                          defaultSelected
                            ? "bg-ember-500/15 text-ink-100 ring-1 ring-ember-500/40"
                            : "text-ink-300 hover:bg-ink-800/70",
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">默认模型</span>
                        <span
                          className="max-w-[160px] truncate rounded bg-ink-800 px-1 py-px font-mono text-[10px] text-ink-300"
                          title={def || "该通道还没填默认模型"}
                        >
                          {def || "未填"}
                        </span>
                        {defaultSelected ? <Check size={12} className="shrink-0 text-ember-300" /> : null}
                      </button>

                      {others.map((m) => {
                        const rowSelected = channelSelected && tabModel === m;
                        return (
                          <button
                            key={m}
                            type="button"
                            data-f2-model-row={p.id}
                            data-f2-model-row-channel={p.id}
                            data-f2-model-row-model={m}
                            data-f2-model-row-default="0"
                            data-f2-model-row-selected={rowSelected ? "1" : "0"}
                            aria-pressed={rowSelected}
                            onClick={() => {
                              setSelection(projectId, tab, String(p.id), m);
                              setOpen(false);
                            }}
                            className={cn(
                              "f2-focus flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-micro transition-colors",
                              rowSelected
                                ? "bg-ember-500/15 text-ink-100 ring-1 ring-ember-500/40"
                                : "text-ink-300 hover:bg-ink-800/70",
                            )}
                            title={m}
                          >
                            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{m}</span>
                            {rowSelected ? <Check size={12} className="shrink-0 text-ember-300" /> : null}
                          </button>
                        );
                      })}
                      {!def && others.length === 0 ? (
                        <div className="px-1.5 py-1 text-[10px] text-ink-600">该通道还没填模型，先到设置页配置</div>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
