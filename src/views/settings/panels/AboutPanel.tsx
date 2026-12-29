/**
 * 关于组（设置页 §2/§6）：版本与运行时、数据库路径、打开目录、恢复默认。
 *
 * 「恢复默认」只清前端 f2studio.* 偏好：不动模型配置 Key，也不动项目数据 ——
 * 这句话必须写在确认条上；执行后逐 key 显示结果，部分失败也如实说。
 */
import { useState } from "react";
import { Check, Copy, FileArchive, FolderOpen, Info, Loader2, RotateCcw } from "lucide-react";
import { Badge, Button, Card, SectionTitle } from "../../../components/ui";
import { api } from "../../../lib/api";
import { fmtSize } from "../../../lib/utils";
import {
  GROUP_LABEL,
  PREF_KEYS,
  resetAllPrefs,
  resetPrefs,
  resetScopeText,
  type PrefGroup,
  type ResetRow,
} from "../../../lib/settings/prefs";
import { DangerAction } from "../DangerAction";
import { SaveState } from "../SaveState";
import { EnvCheckCard } from "../../../components/env/EnvCheckCard";
import type { SettingsApi } from "../useSettings";

const GROUPS: PrefGroup[] = ["model", "skills", "ui"];

export function AboutPanel({ s }: { s: SettingsApi }) {
  const { info } = s;
  const [rows, setRows] = useState<ResetRow[]>([]);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  const run = (fn: () => { ok: boolean; rows: ResetRow[] }) => {
    const r = fn();
    setRows(r.rows);
    setSaved(true);
    setErr(r.ok ? "" : r.rows.filter((x) => !x.ok).map((x) => `${x.label}：${x.reason ?? "失败"}`).join("；"));
  };

  const dir = String(info?.db_path ?? "").replace(/[\\/][^\\/]*$/, "");

  // G-16 诊断包：生成后自动复制路径；剪贴板被拒时仍可手动复制
  const [diagBusy, setDiagBusy] = useState(false);
  const [diag, setDiag] = useState<Awaited<ReturnType<typeof api.diagnosticExport>> | null>(null);
  const [diagErr, setDiagErr] = useState("");
  const [diagCopied, setDiagCopied] = useState(false);

  const makeDiag = async () => {
    setDiagBusy(true);
    setDiagErr("");
    setDiag(null);
    setDiagCopied(false);
    try {
      const r = await api.diagnosticExport();
      setDiag(r);
      try {
        await navigator.clipboard.writeText(r.path);
        setDiagCopied(true);
        window.setTimeout(() => setDiagCopied(false), 2000);
      } catch {
        setDiagCopied(false);
      }
    } catch (e) {
      setDiagErr(String(e instanceof Error ? e.message : e));
    } finally {
      setDiagBusy(false);
    }
  };

  const copyDiagPath = async () => {
    if (!diag?.path) return;
    try {
      await navigator.clipboard.writeText(diag.path);
      setDiagCopied(true);
      window.setTimeout(() => setDiagCopied(false), 2000);
    } catch {
      setDiagErr("复制失败：浏览器拒绝了剪贴板权限");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <SectionTitle band extra={<span className="text-body text-ink-500">版本、路径与恢复默认都在这里</span>}>
        关于
      </SectionTitle>

      <Card className="space-y-2 rounded-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Info size={18} strokeWidth={1.5} className="text-ink-400" />
          <span className="text-body font-medium text-ink-200">版本与运行时</span>
          <Badge tone="neutral">{info ? `v${info.version}` : "读不到版本"}</Badge>
          <span className="text-micro text-ink-500">{info?.runtime ?? ""}</span>
        </div>
        {/* 安全设计：不显示库路径与文件名，只给定性位置 + 打开目录 */}
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-micro text-ink-500">数据</span>
          <span className="min-w-0 flex-1 truncate text-body text-ink-300">
            库文件放在软件数据目录里（不显示路径与文件名）
          </span>
          <Button size="sm" variant="ghost" disabled={!dir} onClick={() => void api.openDirectory(dir).catch(() => undefined)}>
            <FolderOpen size={12} strokeWidth={1.5} /> 打开目录
          </Button>
        </div>
      </Card>

      {/* G-15 环境体检：启动时自动检查一次，异常项在窗口顶部提醒，这里可重新体检 */}
      <SectionTitle extra={<span className="text-micro text-ink-500">启动时自动检查；发现异常会在窗口顶部提醒</span>}>
        环境体检
      </SectionTitle>

      <EnvCheckCard />

      {/* 安全信息：逐条列出当前脱敏状态（只读，无开关） */}
      <SectionTitle extra={<span className="text-micro text-ink-500">这些规则默认生效，不提供开关</span>}>
        安全信息
      </SectionTitle>

      <Card className="space-y-2 rounded-card p-5">
        {[
          { t: "Key 仅尾号显示", d: "模型服务的 API Key 在界面只回显尾号，完整值不出现在任何页面" },
          { t: "路径不显示", d: "库与素材只给「软件目录的 data 文件夹 / 用户数据目录」这类定性描述" },
          { t: "代理地址脱敏", d: "日志只写「代理：未启用 / 已启用」，不写代理地址本身" },
          { t: "导出不含 Key", d: "可移植工程导出副本已清空所有模型服务的 API Key" },
          { t: "日志不含敏感", d: "日志不落 Key、不落带 query 的完整 URL、不落绝对路径" },
        ].map((row) => (
          <div key={row.t} className="flex items-start gap-2">
            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-signal-ok)]" />
            <span className="min-w-0 flex-1">
              <span className="text-body text-ink-200">{row.t}</span>
              <span className="ml-2 text-micro leading-4 text-ink-500">{row.d}</span>
            </span>
          </div>
        ))}
      </Card>

      {/* G-16 诊断包：出问题时可交付的一个文件，内容全部过脱敏 */}
      <SectionTitle extra={<span className="text-micro text-ink-500">出问题时把一个文件交给对方，不用反复截图</span>}>
        排错与诊断
      </SectionTitle>

      <Card className="space-y-2 rounded-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <FileArchive size={18} strokeWidth={1.5} className="text-ink-400" />
          <span className="text-body font-medium text-ink-200">诊断包</span>
          <span className="text-micro text-ink-500">
            日志尾部 2000 行 + 版本与库概况 + 脱敏模型配置清单 + 最近 20 条失败任务
          </span>
          <span className="ml-auto flex items-center gap-2">
            {diagCopied ? (
              <span className="flex items-center gap-1 text-micro text-emerald-500">
                <Check size={12} /> 路径已复制
              </span>
            ) : null}
            <Button size="sm" variant="primary" disabled={diagBusy} onClick={() => void makeDiag()}>
              {diagBusy ? <Loader2 size={13} className="animate-spin" /> : <FileArchive size={13} strokeWidth={1.5} />}
              {diagBusy ? "生成中…" : "生成诊断包"}
            </Button>
          </span>
        </div>

        <p className="text-micro leading-4 text-ink-500">
          压缩包写到数据目录的 diagnostics 文件夹。不含 API Key 原文：模型配置只留尾号与主机，日志逐行抹掉凭据与 URL 路径参数。生成后自动把路径复制到剪贴板。
        </p>

        {diag ? (
          <div className="space-y-1.5 rounded-ctl border border-ink-800/70 bg-ink-950/30 p-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 text-micro text-ink-500">位置</span>
              <span className="min-w-0 flex-1 truncate font-mono text-micro text-ink-300" title={diag.path}>
                {diag.path}
              </span>
              <Button size="sm" variant="ghost" onClick={() => void copyDiagPath()}>
                <Copy size={12} strokeWidth={1.5} /> 复制路径
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void api.openDirectory(diag.path.replace(/[\\/][^\\/]*$/, "")).catch(() => undefined)}>
                <FolderOpen size={12} strokeWidth={1.5} /> 打开目录
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-ink-500">
              <span>共 {fmtSize(diag.bytes)}</span>
              <span>日志 {diag.log_lines} 行</span>
              <span>模型服务 {diag.providers} 个</span>
              <span>失败任务 {diag.failed_jobs} 条</span>
              <span className="text-ink-600">{diag.entries.map((e) => e.name).join(" / ")}</span>
            </div>
          </div>
        ) : null}

        {diagErr ? (
          <div className="rounded-ctl border border-red-500/30 bg-red-500/5 px-2 py-1.5 text-micro leading-4 text-red-400">
            生成失败：{diagErr}
          </div>
        ) : null}
      </Card>

      <SectionTitle extra={<span className="text-micro text-ink-500">只清前端偏好，不动模型配置与项目数据</span>}>
        恢复默认
      </SectionTitle>

      <Card className="space-y-2 rounded-card p-5">
        <div className="flex flex-wrap items-center gap-2">
          <RotateCcw size={18} strokeWidth={1.5} className="text-ink-400" />
          <span className="text-body font-medium text-ink-200">按组重置</span>
          <span className="text-micro text-ink-500">共 {PREF_KEYS.length} 项前端偏好（localStorage 里的 f2studio.*）</span>
          <span className="ml-auto">
            <SaveState saved={saved} error={err} />
          </span>
        </div>

        {/* 四个重置动作成组排布：同一块底 + 发丝线，不逐条竖排 */}
        <div className="flex flex-wrap items-center gap-2 rounded-ctl border border-ink-800/70 bg-ink-950/30 p-2">
          {GROUPS.map((g) => (
            <DangerAction
              key={g}
              label={`恢复${GROUP_LABEL[g]}`}
              impact={resetScopeText(g)}
              confirmWord="确认重置"
              onConfirm={() => run(() => resetPrefs(g))}
            />
          ))}
          <DangerAction
            label="全部恢复默认"
            impact={resetScopeText()}
            confirmWord="确认全量重置"
            onConfirm={() => run(() => resetAllPrefs())}
          />
        </div>

        {rows.length ? (
          <div className="space-y-0.5 rounded-ctl bg-ink-950/40 p-2">
            {rows.map((r) => (
              <div key={r.key} className="flex items-center gap-2 text-micro leading-4">
                <span className={r.ok ? "text-emerald-400/90" : "text-red-400"}>{r.ok ? "成功" : "失败"}</span>
                <span className="text-ink-300">{r.label}</span>
                <span className="font-mono text-ink-600">{r.key}</span>
                {r.ok ? null : <span className="text-red-400/90">{r.reason}</span>}
              </div>
            ))}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
