import { useState } from "react";
import { ChevronDown, ChevronRight, Globe2 } from "lucide-react";
import { Card } from "../../../components/ui";
import { cn } from "../../../lib/utils";
import { KINDS } from "../shared";
import { SaveState } from "../SaveState";
import type { SettingsApi } from "../useSettings";
import { ProviderSection } from "./ProviderSection";

/** 模型配置：分类 tab + 厂商卡片墙 + 底部「高级设置」折叠（智能直连与域名学习状态） */
export function ModelPanel({ s }: { s: SettingsApi }) {
  const { kind, setKind, rows, proxy, proxySaved, proxyWarn, commitProxy, proxyStatus } = s;
  const [advOpen, setAdvOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState(proxy.url);
  const meta = KINDS.find((k) => k.key === kind)!;

  const commit = (next: typeof proxy) => {
    setUrlDraft(next.url);
    void commitProxy(next);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* 分类 tab：人话 hint，点一下换一类模型的厂商卡片墙 */}
      <div className="flex flex-wrap items-center gap-2">
        {KINDS.map((k) => {
          const on = k.key === kind;
          const n = rows.filter((r) => r.kind === k.key && Number(r.enabled) !== 0).length;
          return (
            <button
              key={k.key}
              type="button"
              onClick={() => setKind(k.key)}
              aria-pressed={on}
              title={k.hint}
              className={cn(
                "f2-focus flex items-center gap-1.5 rounded-md px-3 py-2 text-body font-medium transition-colors",
                on ? "bg-ink-850 text-ink-100 ring-1 ring-ember-500/30" : "text-ink-500 hover:bg-ink-850/60 hover:text-ink-200",
              )}
            >
              {k.label}
              <span className={cn("rounded px-1 text-micro", n > 0 ? "bg-emerald-500/15 text-emerald-300" : "bg-ink-800 text-ink-500")}>
                {n}
              </span>
            </button>
          );
        })}
        <span className="ml-auto text-micro text-ink-500">{meta.hint}</span>
      </div>

      <ProviderSection s={s} />

      {/* 底部「高级设置」：默认收起，网络代理与智能直连都在这里，不占主界面 */}
      <div className="rounded-md border border-ink-800/70" data-f2-advanced-settings="1">
        <button
          type="button"
          className="f2-focus flex w-full items-center gap-1.5 rounded-md px-3 py-2.5 text-left text-body text-ink-300 hover:bg-ink-850"
          aria-expanded={advOpen}
          onClick={() => setAdvOpen((v) => !v)}
        >
          {advOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Globe2 size={14} className="text-ink-400" />
          <span>高级设置</span>
          <span className="text-micro text-ink-500">智能直连与网络路线（默认收起）</span>
        </button>
        {advOpen ? (
          <div className="space-y-3 px-3 pb-3 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-micro font-medium text-ink-300">代理地址</span>
              <input
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                onBlur={() => {
                  const url = urlDraft.trim();
                  commit({ ...proxy, url, enabled: !!url, smart: !!url ? true : proxy.smart });
                }}
                placeholder="例如 127.0.0.1:7897"
                title="代理地址只存在本机，日志里只写是否用了代理"
                className="h-7 w-[240px] rounded bg-ink-950/60 px-2 font-mono text-micro text-ink-200 outline-none focus:ring-1 focus:ring-ember-500/40"
              />
              <label className="flex items-center gap-1.5 text-micro text-ink-300">
                <input
                  type="checkbox"
                  checked={proxy.enabled}
                  onChange={(e) => commit({ ...proxy, enabled: e.target.checked, smart: e.target.checked ? true : proxy.smart })}
                  className="accent-ember-500"
                />
                启用代理
              </label>
              <label className="flex items-center gap-1.5 text-micro text-ink-300" title="首次请求先直连，网络层失败自动用代理重试一次，并按域名记住结果">
                <input
                  type="checkbox"
                  checked={proxy.smart}
                  onChange={(e) => commit({ ...proxy, smart: e.target.checked })}
                  className="accent-ember-500"
                />
                智能直连：先直连，失败自动转代理
              </label>
              <span className="ml-auto">
                <SaveState saved={proxySaved} error={proxyWarn} />
              </span>
            </div>

            <Card className="space-y-2 rounded-md p-3">
              <div className="flex items-center justify-between">
                <span className="text-micro font-medium text-ink-300">已学习的域名路线</span>
                <span className="text-micro text-ink-500">
                  {proxyStatus?.enabled ? (proxyStatus.smart ? "智能直连已开启" : "固定走代理") : "当前未启用代理"}
                </span>
              </div>
              {proxyStatus?.learned?.length ? (
                <div className="flex flex-wrap gap-1.5" data-f2-proxy-learned="1">
                  {proxyStatus.learned.map((x) => (
                    <span
                      key={x.domain}
                      className={cn(
                        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-micro",
                        x.mode === "代理" ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300",
                      )}
                      title={`域名 ${x.domain}：${x.mode}`}
                    >
                      {x.domain} · {x.mode}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-micro text-ink-500">
                  还没有学习记录：开启代理后，首次访问会自动记住每个域名适合直连还是代理（重启保留）。
                </div>
              )}
              <div className="text-micro leading-5 text-ink-500">
                每个厂商可在卡片详情里单独选「自动 / 强制直连 / 强制代理」。地址只存本机，日志只记是否用了代理，不记地址。
              </div>
            </Card>
          </div>
        ) : null}
      </div>
    </div>
  );
}
