import { useEffect, useState } from "react";
import { Activity, Copy, DatabaseBackup, FolderOpen, HardDrive, Loader2, Plus, RotateCcw, Settings2, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, SectionTitle, Select, toastSticky } from "../../../components/ui";
import { api, isTauri, type BackupResult, type ModelInfo, type ProviderConfig, type ProviderKind, type StorageInfo } from "../../../lib/api";
import { cn, fmtSize } from "../../../lib/utils";
import { KINDS, TIERS, WORKSTATIONS, VENDORS, dirOf, healthOf, isLocalUrl, parseTestAt, testWhenText } from "../shared";
import type { SettingsApi } from "../useSettings";
import { FoldNote } from "../FoldNote";
import { SaveState } from "../SaveState";
import { applyProxyPref, loadProxyPref, saveProxyPref, type ProxyPref } from "../../../lib/netProxy";
import { ProviderSection } from "./ProviderSection";
import { ProviderModal } from "./ProviderModal";

/** 模型通道组：配置总览 + 制作偏好（档位/工位）+ 通道区 + 通道弹窗 */
export function ModelPanel({ s }: { s: SettingsApi }) {
  const {
  rows,
  tier,
  wsModels,
  saveTier,
  saveWsModel,
  load,
  kindLabel,
  } = s;

  // 网络代理：默认直连，只有显式开启并填地址才走代理（存 localStorage + 推给后端）
  const [proxy, setProxy] = useState<ProxyPref>(() => loadProxyPref());
  const [proxySaved, setProxySaved] = useState(false);
  const [proxyWarn, setProxyWarn] = useState("");
  useEffect(() => {
    void applyProxyPref(proxy);
    // 只在挂载时把已存偏好推一次，避免每次渲染都发命令
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const commitProxy = (next: ProxyPref) => {
    setProxy(next);
    const r = saveProxyPref(next);
    setProxySaved(r.ok);
    setProxyWarn(r.ok ? "" : r.warn ?? "保存失败");
    void applyProxyPref(next);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* ── 配置总览：一眼看清「几类通道各配了几条、哪类还是空的」── */}
      <Card className="space-y-2 rounded-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Settings2 size={14} className="text-ink-400" />
          <span className="text-body font-semibold text-ink-100">配置总览</span>
          <Badge tone={TIERS.some((t) => t.key === tier) ? "accent" : "neutral"}>
            {TIERS.find((t) => t.key === tier)?.label ?? "未选档位"}
          </Badge>
          <span className="text-micro text-ink-500">
            共 {rows.length} 条通道 · 已启用 {rows.filter((r) => Number(r.enabled)).length} 条
          </span>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-6 shrink-0 px-2 text-micro"
            onClick={() => void load()}
            title="重新读取通道列表"
          >
            刷新
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {KINDS.map((k) => {
            const mine = rows.filter((r) => r.kind === k.key);
            const on = mine.filter((r) => Number(r.enabled)).length;
            const missing = mine.length === 0;
            return (
              <div
                key={k.key}
                className={cn(
                  "rounded-md px-2 py-2",
                  missing ? "bg-amber-500/10" : "bg-ink-950/40",
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="text-micro font-medium text-ink-200">{k.label}</span>
                  {missing ? <Badge tone="warn">缺</Badge> : <Badge tone="ok">{on}/{mine.length}</Badge>}
                </div>
                <div className="mt-0.5 truncate text-micro text-ink-600">
                  {missing ? "还没配置，相关功能会跑不动" : mine.map((m) => m.model || m.name).join(" · ").slice(0, 40)}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* 网络代理：默认直连，开关 + 地址 + 一句说明 */}
      <Card className="space-y-2 rounded-card p-5">
        <div className="flex h-10 flex-wrap items-center gap-2">
          <span className="text-body font-medium text-ink-200">网络代理</span>
          <button
            type="button"
            aria-pressed={proxy.enabled}
            onClick={() => commitProxy({ ...proxy, enabled: !proxy.enabled })}
            title={proxy.enabled ? "当前启用：出图 / 生视频请求走下面的代理" : "当前未启用：所有请求直连"}
            className={
              "f2-focus flex h-6 items-center rounded-tag px-2 text-micro leading-none transition-colors " +
              (proxy.enabled ? "bg-ember-500/15 text-ember-300" : "bg-ink-800 text-ink-400 hover:text-ink-200")
            }
          >
            {proxy.enabled ? "已启用" : "未启用"}
          </button>
          <input
            value={proxy.url}
            onChange={(e) => setProxy({ ...proxy, url: e.target.value })}
            onBlur={() => commitProxy(proxy)}
            placeholder="例如 127.0.0.1:7897"
            title="代理地址：支持 host:port 或 http://host:port"
            className="h-6 w-[200px] rounded bg-ink-950/60 px-2 font-mono text-micro text-ink-200 outline-none focus:ring-1 focus:ring-ember-500/40"
          />
          <span className="ml-auto">
            <SaveState saved={proxySaved} error={proxyWarn} />
          </span>
        </div>
        <FoldNote text="默认直连：不读系统代理，也不读 HTTPS_PROXY 等环境变量。只有这里开启并填了地址时，出图 / 生视频 / 语音请求才走该代理；地址只存在本机，日志里只写「是否启用」，不写地址。" />
      </Card>

      <div className="mt-6">
        <SectionTitle band extra={<span className="text-body text-ink-500">档位决定默认取向，工位决定具体用谁</span>}>
          制作偏好
        </SectionTitle>
      </div>

      <SectionTitle extra={<span className="text-micro text-ink-500">只改取向，随时可换</span>}>整体档位</SectionTitle>

      <Card className="space-y-2 rounded-card p-5">
        <div className="flex flex-wrap gap-2">
          {TIERS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => saveTier(t.key)}
              title={t.hint}
              className={cn(
                "f2-focus rounded-md px-2 py-1 text-micro transition-colors",
                tier === t.key ? "bg-white/10 text-ink-100" : "bg-ink-950/50 text-ink-400 hover:text-ink-200",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="text-micro leading-4 text-ink-500">{TIERS.find((t) => t.key === tier)?.hint ?? ""}</p>
      </Card>
      <div className="px-1">
        <SaveState saved={!!tier} />
      </div>

      <SectionTitle extra={<span className="text-micro text-ink-500">留空＝跟随档位</span>}>按工位配置模型</SectionTitle>

      <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
        {WORKSTATIONS.map((w) => {
          const options = rows.filter((r) => String(r.kind ?? "") === w.kind);
          const picked = options.find((r) => String(r.id) === (wsModels[w.key] ?? ""));
          return (
            <Card key={w.key} className="space-y-2 p-4">
              <div className="flex items-center gap-2">
                <span className="text-micro font-medium text-ink-100">{w.label}</span>
                {options.length === 0 ? <Badge tone="warn">缺通道</Badge> : null}
                <span className="ml-auto text-micro text-ink-600">{kindLabel(w.kind)}</span>
              </div>
              <Select
                className="h-8 w-full text-micro"
                value={wsModels[w.key] ?? ""}
                onChange={(e) => saveWsModel(w.key, e.target.value)}
                title={w.hint}
              >
                <option value="">跟随档位自动</option>
                {options.map((r) => (
                  <option key={String(r.id)} value={String(r.id)}>
                    {String(r.name ?? "")} · {String(r.model ?? "未指定模型")}
                  </option>
                ))}
              </Select>
              <p className="text-micro leading-4 text-ink-600">
                {picked ? `当前：${String(picked.model || "未指定模型")}` : w.hint}
              </p>
            </Card>
          );
        })}
      </div>
      <div className="px-1">
        <SaveState saved={Object.keys(wsModels).length > 0} />
      </div>
      <ProviderSection s={s} />
      <ProviderModal s={s} />
    </div>
  );
}
