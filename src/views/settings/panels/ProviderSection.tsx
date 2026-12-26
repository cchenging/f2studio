import { Activity, Copy, DatabaseBackup, FolderOpen, HardDrive, Loader2, Plus, RotateCcw, Settings2, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, SectionTitle, Select, toastSticky } from "../../../components/ui";
import { api, isTauri, type BackupResult, type ModelInfo, type ProviderConfig, type ProviderKind, type StorageInfo } from "../../../lib/api";
import { cn, fmtSize } from "../../../lib/utils";
import { KINDS, TIERS, WORKSTATIONS, VENDORS, blank, dirOf, healthOf, isLocalUrl, parseTestAt, testWhenText } from "../shared";
import { DangerAction } from "../DangerAction";
import { FoldNote } from "../FoldNote";
import { SaveState } from "../SaveState";
import type { SettingsApi } from "../useSettings";

/** 模型通道：四类标签页 + 通道列表（原「模型通道」区块原样搬入） */
export function ProviderSection({ s }: { s: SettingsApi }) {
  const {
    editKind,
  kind,
  setKind,
  rows,
  loadError,
  savedTip,
  setSavedTip,
  testing,
  results,
  refProbe,
  refBusy,
  load,
  list,
  probeRef,
  modelChoicesOf,
  quickSetModel,
  openEdit,
  test,
  remove,
  } = s;

  return (
    <>
      <SectionTitle band extra={
        <span className="flex items-center gap-2">
          <span className="text-micro text-ink-500">每条通道都能单独指定模型，不用进弹窗</span>
          <SaveState saved={!!savedTip} error={loadError} />
        </span>
      }>
        模型通道
      </SectionTitle>

      <div className="flex items-center gap-2">
        {KINDS.map((k) => {
          const mine = rows.filter((r) => r.kind === k.key);
          const bad = mine.filter((p) => {
            const st = healthOf(p, results[p.id]).state;
            return st === "nokey" || st === "fail";
          }).length;
          // 四类通道的计费口径：以该标签页**已配置通道**为准，一条都没有时按该类型的常见形态给出
          const locals = mine.filter((p) => isLocalUrl(p.base_url)).length;
          const mode = mine.length === 0 ? (k.key === "tts" ? "本地" : "按量") : locals === mine.length ? "本地" : locals === 0 ? "按量" : "本地+按量";
          return (
            <button
              key={k.key}
              onClick={() => setKind(k.key)}
              title={
                mine.length === 0
                  ? `${k.label}通道还没配置；${mode === "本地" ? "该类型通常可跑本地" : "该类型通常走按量 API"}`
                  : `${k.label}通道 ${mine.length} 条：本地 ${locals} 条 / 按量 ${mine.length - locals} 条` +
                    (bad > 0 ? `；${bad} 条有配置问题（缺密钥或测试不通）` : "")
              }
              className={cn(
                "f2-focus flex items-center gap-1 rounded-md px-3 py-2 text-body font-medium transition-colors",
                kind === k.key ? "bg-ink-850 text-ink-100" : "text-ink-500 hover:bg-ink-850/60 hover:text-ink-200",
              )}
            >
              {k.label}
              <span className="text-micro text-ink-400">{mine.length}</span>
              <span
                className={cn(
                  "rounded px-1 py-0 text-micro font-normal",
                  mode === "本地" ? "bg-ember-500/15 text-ember-400" : mode === "按量" ? "bg-ink-800 text-ink-400" : "bg-ink-800 text-ink-300",
                )}
              >
                {mode}
              </span>
              {bad > 0 ? (
                <span className="rounded bg-red-950/60 px-1 py-0 text-micro font-normal text-red-400" title={`${bad} 条通道缺密钥或测试不通`}>
                  {bad}
                </span>
              ) : null}
            </button>
          );
        })}
        <div className="ml-auto pb-1.5">
          <Button variant="primary" size="sm" onClick={() => openEdit(blank(kind))}>
            <Plus size={13} /> 新增{KINDS.find((k) => k.key === kind)!.label}通道
          </Button>
        </div>
      </div>

      <div className="px-1">
        <FoldNote
          text={`${KINDS.find((k) => k.key === kind)!.hint}。API Key 使用 Windows DPAPI 加密落库，界面只回显尾号。`}
        />
      </div>

      {loadError ? (
        <div className="rounded bg-red-500/10 px-2 py-1 text-micro text-red-300">
          通道列表读取失败：{loadError}
          <button className="ml-2 underline" onClick={() => void load()}>
            重试
          </button>
        </div>
      ) : null}

      {savedTip ? (
        <div className="flex items-center gap-2 rounded bg-emerald-500/10 px-2 py-1 text-micro text-emerald-300">
          {savedTip}
          <button className="ml-auto text-ink-400 underline" onClick={() => setSavedTip("")}>
            知道了
          </button>
        </div>
      ) : null}

      {list.length === 0 ? (
        <EmptyState
          title={`还没有${KINDS.find((k) => k.key === kind)!.label}通道`}
          desc="先建一条通道，补齐 Key 后点「测试连接」验证。"
          action={
            <div className="mt-2 flex flex-wrap justify-center gap-1">
              {VENDORS.filter((v) => (v.models[kind] ?? []).length > 0).map((v) => (
                <Button
                  key={v.key}
                  size="sm"
                  onClick={() =>
                    openEdit({
                      ...blank(kind),
                      name: v.name,
                      base_url: v.base,
                      model: (v.models[kind] ?? [""])[0],
                    })
                  }
                >
                  + {v.name}
                </Button>
              ))}
            </div>
          }
        />
      ) : null}

      {list.length === 0 ? (
        <div className="px-1">
          <FoldNote
            text={
              kind === "video"
                ? "视频生成必须至少有一条启用的「视频」通道，否则单镜出视频会直接报没有可用的 video 通道。点下面的「电信 Xing-Video」预设最快：它自带 Base URL 与 Xing-Video2.1 模型，只需再补 API Key。"
                : "点下面的厂商预设快速建一条，只需再补 API Key；本地通道（Ollama / ComfyUI / SD WebUI / magpie）不需要 Key。"
            }
          />
        </div>
      ) : (
        <div className="space-y-2">
          {list.map((p) => {
            const r = results[p.id];
            const h = healthOf(p, r);
            const local = isLocalUrl(p.base_url);
            /** 健康灯：6px，只承载状态色；文字与数字走等宽列，不再用彩色 Badge */
            const dot =
              h.tone === "ok"
                ? "bg-[var(--color-signal-ok)]"
                : h.tone === "err"
                  ? "bg-[var(--color-signal-err)]"
                  : "bg-[var(--color-signal-warn)]";
            const lat = r ? `${r.latency_ms} ms` : "—";
            const testAt = p.last_test_at ? String(p.last_test_at).replace("T", " ").slice(0, 16) : "—";
            return (
              <Card key={p.id} className="flex flex-wrap items-center gap-4 p-4">
                <div className="min-w-[160px]">
                  <div className="flex items-center gap-2">
                    <span className="text-body font-medium text-ink-100">{p.name}</span>
                    <span
                      className="text-micro text-ink-500"
                      title={local ? "本地通道：跑在本机或局域网，不按 token 计费" : "按量通道：走厂商云端 API，按单价计费"}
                    >
                      {local ? "本地" : "按量"}
                    </span>
                    <span className="text-micro text-ink-600">{Number(p.enabled) ? "启用" : "停用"}</span>
                    <span className="font-mono text-micro tabular-nums text-ink-600">P{p.priority}</span>
                  </div>
                  <div className="mt-0.5 flex min-w-0 items-center gap-2 text-micro text-ink-400">
                    <span className="min-w-0 flex-1 truncate" title={p.base_url}>
                      {p.base_url}
                    </span>
                    <span className="shrink-0">
                      Key <span className="font-mono text-ink-300">{p.api_key_masked || (local ? "本地无需" : "未设置")}</span>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-ink-500">并发 {p.concurrency}</span>
                  </div>
                </div>

                {/* 健康三列：等宽对齐成一条线（灯 6px / 延迟右对齐 / 上次测试时间） */}
                <div className="flex shrink-0 items-center gap-4" title={h.why}>
                  <span className="flex w-[84px] items-center gap-2">
                    <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)} />
                    <span className="truncate text-micro text-ink-400">{h.label}</span>
                  </span>
                  <span className="w-[72px] text-right font-mono text-micro tabular-nums text-ink-300">{lat}</span>
                  <span className="w-[128px] font-mono text-micro tabular-nums text-ink-500">{testAt}</span>
                </div>
                <div className="flex items-center gap-1 text-micro text-ink-400">
                  <span>模型</span>
                  <input
                    list={`ml-${p.id}`}
                    defaultValue={p.model ?? ""}
                    key={`${p.id}-${String(p.model ?? "")}`}
                    placeholder="未指定"
                    title="这条通道用哪个模型：可从下拉选，也能直接手填；改完点空白处即保存"
                    onBlur={(e) => void quickSetModel(p, e.target.value)}
                    className="w-[148px] rounded bg-ink-950/60 px-1 py-0.5 font-mono text-micro text-ink-200 outline-none focus:ring-1 focus:ring-ember-500/40"
                  />
                  <datalist id={`ml-${p.id}`}>
                    {modelChoicesOf(String(p.kind ?? "")).map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                <div className="ml-auto flex items-center gap-2">
                  {p.kind === "image" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={refBusy === p.id}
                      title="可选诊断：探测该图像通道是否支持 /v1/images/edits（参考图）。当前出图一律走纯文生图，探测失败不影响使用"
                      onClick={() => void probeRef(p.id)}
                    >
                      {refBusy === p.id ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}
                      {refBusy === p.id ? "探测中" : "探测参考图"}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" disabled={testing === p.id} onClick={() => void test(p)}>
                    <Activity size={13} /> {testing === p.id ? "检测中" : "测试连接"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openEdit(p)}>
                    编辑
                  </Button>
                  <DangerAction
                    label="删除通道"
                    impact={`删除「${String(p.name ?? "")}」：会移除它的地址、Key 与模型配置，正在跑的任务会失去这条通道，删除后只能重新添加。`}
                    onConfirm={() => void remove(p)}
                  />
                </div>
                {r && !r.ok ? <div className="w-full text-micro text-red-400/90">{r.message}</div> : null}
                {/* 没有本次结果时，把持久化的上次测试摊开说清楚：什么时候、什么结论——
                    徽章只给状态，这里给依据，省得用户去点 title 猜 */}
                {!r && p.last_test_at ? (
                  <div className={cn("w-full text-micro", Number(p.last_test_ok) === 1 ? "text-ink-400" : "text-red-400/80")}>
                    上次测试 {String(p.last_test_at).replace("T", " ").slice(0, 19)} ·{" "}
                    {Number(p.last_test_ok) === 1 ? "通过" : "失败"}
                    {p.last_test_msg ? `：${p.last_test_msg}` : ""}
                  </div>
                ) : null}
                {refProbe[p.id] ? (
                  <div className="w-full text-micro leading-5 text-ink-400">{refProbe[p.id]}</div>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
