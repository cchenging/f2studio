/**
 * NF-08 项目归档与解档（PRD 7.4，最小可用版）：
 * - 一键把当前工程归档为**单文件**（复用现有 VACUUM INTO 热备份内核，不删原数据）；
 * - 把归档包还原到**指定位置**（目标已有工程时拒绝覆盖，交回用户自行处理）。
 * 纯本地：不调外部模型、不新增依赖。挂载在设置·存储与工程页。
 */
import { useState } from "react";
import { Archive, FolderOpen, Loader2 } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import { api, isTauri } from "../../../lib/api";
import { pickAnyFile, pickDirectory } from "../../../lib/pickFile";
import { useApp } from "../../../store";
import {
  archiveKeptSource,
  archiveKindLabel,
  archiveSummary,
  unarchiveOverwrote,
  unarchiveSummary,
  type ArchiveResult,
  type UnarchiveResult,
} from "../../../lib/projectArchive";
import { FoldNote } from "../FoldNote";

export function ProjectArchiveCard() {
  const { reloadProjects } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [archiveRes, setArchiveRes] = useState<ArchiveResult | null>(null);
  const [unarchiveRes, setUnarchiveRes] = useState<UnarchiveResult | null>(null);
  const [msg, setMsg] = useState("");

  /** 一键归档：打成单文件（不删原数据） */
  const doArchive = async () => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await api.projectArchive();
      setArchiveRes(r);
      setMsg(r.message);
    } catch (e) {
      setArchiveRes(null);
      setErr(`归档失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** 解档：先选归档文件，再选还原位置，还原后刷新项目列表 */
  const doUnarchive = async () => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const file = await pickAnyFile("选择项目归档单文件（project.归档-*.db）");
      if (!file) {
        setMsg("未选择归档文件");
        return;
      }
      const dir = await pickDirectory("选择还原位置（必须是空目录，或至少不含 project.db）");
      if (!dir) {
        setMsg("未选择还原位置");
        return;
      }
      const r = await api.projectUnarchive(file, dir);
      setUnarchiveRes(r);
      setMsg(r.message);
      await reloadProjects();
    } catch (e) {
      setUnarchiveRes(null);
      setErr(`解档失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-2 rounded-card p-5">
      <div className="flex h-10 flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">项目归档与解档</span>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !isTauri()}
          title={isTauri() ? "把当前工程库打成单文件归档包（不删原数据）" : "浏览器预览模式不可用"}
          onClick={() => void doArchive()}
        >
          {busy ? <Loader2 size={12} /> : <Archive size={12} strokeWidth={1.5} />} 一键归档为单文件
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !isTauri()}
          title="选归档单文件 + 目标位置，还原成一个独立工程（目标已有工程时拒绝覆盖）"
          onClick={() => void doUnarchive()}
        >
          {busy ? <Loader2 size={12} /> : <FolderOpen size={12} strokeWidth={1.5} />} 解档到指定位置
        </Button>
        {msg ? <span className="text-micro text-ink-400">{msg}</span> : null}
      </div>

      {err ? <p className="text-body leading-5 text-red-400">{err}</p> : null}

      {archiveRes ? (
        <div className="space-y-1 rounded-ctl bg-ink-900/60 p-2 text-micro">
          <div className="text-ink-200">
            {archiveKindLabel(archiveRes)} · {archiveSummary(archiveRes)}
          </div>
          <div className="text-ink-500">
            {archiveKeptSource(archiveRes) ? "原数据保留未删（仅生成归档副本）" : "请检查归档结果"}
          </div>
        </div>
      ) : null}

      {unarchiveRes ? (
        <div className="space-y-1 rounded-ctl bg-ink-900/60 p-2 text-micro">
          <div className="text-ink-200">{unarchiveSummary(unarchiveRes)}</div>
          <div className={unarchiveOverwrote(unarchiveRes) ? "text-[var(--color-signal-warn)]" : "text-ink-500"}>
            {unarchiveOverwrote(unarchiveRes)
              ? "注意：本次解档覆盖了目标位置既有工程"
              : `归档内 ${unarchiveRes.archive_project_count} 个项目 · 最后更新 ${unarchiveRes.archive_updated_at || "无记录"}`}
          </div>
        </div>
      ) : null}

      <FoldNote text="归档：把当前工程库（含全部项目、素材、成片）打成数据目录下的一个单文件 .db（VACUUM INTO 一致快照），原库一个字节不改、不删原数据；归档副本已排除各模型服务的 API Key，重名自动加后缀不覆盖旧归档。解档：选一个归档单文件再选目标空目录，还原成独立工程（素材/成片一并复制，同名不覆盖）；目标位置已有 project.db 时直接拒绝，不覆盖既有工程。" />
    </Card>
  );
}
