/**
 * 存储与工程组：卡片优先、文字最少。
 * 每张卡只讲一件事（根目录 / 目录与占用 / 备份 / 可移植工程 / 缓存清理），
 * 长说明一律折进 FoldNote；键值行 40 高、行间 4；统计数字统一 tabular-nums。
 * 功能与后端调用保持原样，未新增命令。
 */
import { Copy, DatabaseBackup, FolderOpen, Loader2, PackageOpen, RotateCcw } from "lucide-react";
import { Button, Card, SectionTitle } from "../../../components/ui";
import { api, isTauri } from "../../../lib/api";
import { pickAnyFile, pickDirectory } from "../../../lib/pickFile";
import { applyPackSkillPrefs, skillPrefsForExport } from "../../../lib/templatePack";
import { useApp } from "../../../store";
import { fmtSize } from "../../../lib/utils";
import { rootKindText } from "../shared";
import { DangerAction } from "../DangerAction";
import { FoldNote } from "../FoldNote";
import { SaveState } from "../SaveState";
import { CrossAssetCard } from "./CrossAssetPanel";
import { ProjectArchiveCard } from "./ProjectArchiveCard";
import { FailedSampleCard } from "./FailedSampleCard";
import type { SettingsApi } from "../useSettings";

export function StoragePanel({ s }: { s: SettingsApi }) {
  const { projectId, reloadProjects } = useApp();
  const {
    pathStat,
    setPathStat,
    portableMsg,
    setPortableMsg,
    portableBusy,
    setPortableBusy,
    audioMsg,
    audioBusy,
    store,
    storeBusy,
    backupBusy,
    backupResult,
    backupErr,
    backupCopied,
    cleanupAudio,
    changeRoot,
    resetRoot,
    openDir,
    backupProject,
    copyBackupPath,
  } = s;

  /** 还原绝对路径（危险操作，由 DangerAction 二次确认后调用） */
  const absolutize = async () => {
    setPortableBusy(true);
    setPortableMsg("");
    try {
      const r = await api.projectPathsAbsolutize();
      setPortableMsg(r.message + (r.errors.length ? `（${r.errors.length} 列跳过）` : ""));
      const st = await api.projectPathsReport();
      setPathStat(st);
    } catch (e) {
      setPortableMsg(`还原失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setPortableBusy(false);
    }
  };

  const exportMovable = async () => {
    setPortableBusy(true);
    setPortableMsg("");
    try {
      const r = await api.projectExportMovable();
      setPortableMsg(r.message);
    } catch (e) {
      setPortableMsg(`导出失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setPortableBusy(false);
    }
  };

  /** 打开工程包（C-06 / O-08）：选一个 portable 目录，把里面的项目与素材还原进当前库 */
  const importMovable = async () => {
    setPortableBusy(true);
    setPortableMsg("");
    try {
      const dir = await pickDirectory("选择工程包文件夹（导出时生成的 portable-… 目录）");
      if (!dir) {
        setPortableMsg("未选择工程包文件夹");
        return;
      }
      const r = await api.projectImportMovable(dir);
      setPortableMsg(r.message);
      await reloadProjects();
    } catch (e) {
      setPortableMsg(`打开失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setPortableBusy(false);
    }
  };

  /** G-23：导出当前项目的模板（风格 + 设定骨架 + 分镜模板 + 技能偏好） */
  const exportTemplate = async () => {
    setPortableBusy(true);
    setPortableMsg("");
    try {
      if (!projectId) {
        setPortableMsg("请先选择一个项目再导出模板");
        return;
      }
      const r = await api.templatePackExport(projectId, skillPrefsForExport());
      setPortableMsg(r.message);
    } catch (e) {
      setPortableMsg(`模板导出失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setPortableBusy(false);
    }
  };

  /** G-23：导入模板 JSON，新建项目并回写技能偏好 */
  const importTemplate = async () => {
    setPortableBusy(true);
    setPortableMsg("");
    try {
      const path = await pickAnyFile("选择项目模板 JSON（template-*.json）");
      if (!path) {
        setPortableMsg("未选择模板文件");
        return;
      }
      const r = await api.templatePackImport(path);
      const pref = applyPackSkillPrefs(r.skill_prefs);
      const tail = pref.applied
        ? pref.ok
          ? `；已套用 ${pref.applied} 项角色技能偏好`
          : `；技能偏好套用失败（${pref.warn ?? "本地存储不可用"}）`
        : "";
      setPortableMsg((r.message || "模板导入成功") + tail);
      await reloadProjects();
    } catch (e) {
      setPortableMsg(`模板导入失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setPortableBusy(false);
    }
  };

  /** G-25：导出审片反馈清单（JSON + 可分享文本），随工程包发给导演/甲方 */
  const exportFeedback = async () => {
    setPortableBusy(true);
    setPortableMsg("");
    try {
      if (!projectId) {
        setPortableMsg("请先选择一个项目再导出审片反馈清单");
        return;
      }
      const r = await api.reviewFeedbackExport(projectId);
      setPortableMsg(r.message);
    } catch (e) {
      setPortableMsg(`反馈清单导出失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setPortableBusy(false);
    }
  };

  /** G-25：回填导演/甲方填好的审片反馈（只改反馈状态与备注，不动镜头） */
  const importFeedback = async () => {
    setPortableBusy(true);
    setPortableMsg("");
    try {
      if (!projectId) {
        setPortableMsg("请先选择一个项目再回填审片反馈");
        return;
      }
      const path = await pickAnyFile("选择审片反馈清单（review-feedback-*.json 或 .txt）");
      if (!path) {
        setPortableMsg("未选择反馈文件");
        return;
      }
      const r = await api.reviewFeedbackImport(projectId, path);
      setPortableMsg(r.message);
    } catch (e) {
      setPortableMsg(`反馈回填失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setPortableBusy(false);
    }
  };

  // 安全设计：界面只给「这是哪一类目录」，不显示任何路径与库文件名
  const dirRows = [
    { label: "数据库", desc: "数据目录下的库文件（不显示路径）", open: store?.root },
    { label: "导出成片", desc: "数据目录下的导出成片目录", open: store?.exports_dir },
    { label: "素材", desc: "数据目录下的素材目录（图片 / 视频 / 参考图）", open: store?.assets_dir },
    { label: "启动日志", desc: "数据目录下的启动日志", open: store?.log_path },
  ];

  /** 根目录说明 + 本次启动的实际事实（回退 / 迁移）合成一条，卡内只留一条说明 */
  const rootNote = [
    "默认落在软件自身目录下的 data 文件夹（便携式，整个目录可搬），装到不可写位置时自动回退到用户数据目录。切换位置只复制不删除旧文件；数据库走 VACUUM INTO 快照，不会带走正在使用的 -wal / -shm。",
    store?.fallback_reason ? `本次启动发生了根目录回退：${store.fallback_reason}` : "",
    store?.migrate_note ? `本次启动已迁移数据：${store.migrate_note}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <div className="flex flex-col gap-4">
      <SectionTitle band extra={<span className="text-body text-ink-500">库在哪、占多大、怎么搬走</span>}>
        存储与工程
      </SectionTitle>

      {/* 卡 1：根目录（换库是「数据凭空消失」头号原因，所以单独一张卡） */}
      <Card className="space-y-2 rounded-card p-5">
        <div className="flex h-10 flex-wrap items-center gap-2">
          <span className="w-[88px] shrink-0 text-micro text-ink-500">数据目录</span>
          <span className="min-w-0 flex-1 truncate text-body text-ink-200">{rootKindText(store)}</span>
          <span className="shrink-0 text-micro text-ink-500">
            {store ? (store.writable ? "可写" : "不可写") : "未读到"}
          </span>
          <button
            type="button"
            onClick={() => void openDir(store?.root)}
            disabled={!store?.root}
            title="在资源管理器中打开数据目录"
            aria-label="打开数据目录"
            className="f2-focus grid h-6 w-6 shrink-0 place-items-center rounded-tag text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100 disabled:opacity-40"
          >
            <FolderOpen size={18} strokeWidth={1.5} />
          </button>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" variant="outline" disabled={storeBusy} onClick={() => void changeRoot()}>
              {storeBusy ? <Loader2 size={13} /> : <FolderOpen size={13} strokeWidth={1.5} />} 更改目录
            </Button>
            <Button size="sm" variant="ghost" disabled={storeBusy} onClick={() => void resetRoot()}>
              <RotateCcw size={13} strokeWidth={1.5} /> 恢复默认
            </Button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <SaveState saved={!!store?.root} />
          <FoldNote text={rootNote} />
        </div>
      </Card>

      {/* 卡 2：四类目录 + 占用统计（键值行 40 高、行间 4） */}
      <Card className="space-y-2 rounded-card p-5">
        <div className="flex flex-col gap-1">
          {dirRows.map((it) => (
            <div key={it.label} className="flex h-10 items-center gap-2">
              <span className="w-[88px] shrink-0 text-micro text-ink-500">{it.label}</span>
              <span className="min-w-0 flex-1 truncate text-body text-ink-300">{it.desc}</span>
              <button
                type="button"
                onClick={() => void openDir(it.open)}
                title={`打开${it.label}目录`}
                aria-label={`打开${it.label}目录`}
                className="f2-focus grid h-6 w-6 shrink-0 place-items-center rounded-tag text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
              >
                <FolderOpen size={18} strokeWidth={1.5} />
              </button>
            </div>
          ))}
        </div>

        {/* 统计：紧凑数字行，数字一律 tabular-nums */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink-800 pt-3 text-body text-ink-400">
          <span>
            库大小 <span className="font-mono tabular-nums text-ink-200">{fmtSize(store?.db_size ?? 0)}</span>
          </span>
          <span>
            项目 <span className="font-mono tabular-nums text-ink-200">{store?.project_count ?? 0}</span> 个
          </span>
          <span>
            绝对路径 <span className="font-mono tabular-nums text-ink-200">{pathStat ? pathStat.absolute : "—"}</span> 条
          </span>
          <span>
            相对路径 <span className="font-mono tabular-nums text-ink-200">{pathStat ? pathStat.relative : "—"}</span> 条
          </span>
          <span className="text-micro text-ink-500">{store?.db_exists ? "库已存在" : "库尚未创建"}</span>
        </div>
      </Card>

      {/* 卡 3：备份项目 */}
      <Card className="space-y-2 rounded-card p-5">
        <div className="flex h-10 flex-wrap items-center gap-2">
          <span className="text-body font-medium text-ink-200">备份项目</span>
          <Button
            size="sm"
            variant="outline"
            disabled={backupBusy || !isTauri()}
            title={
              !isTauri()
                ? "浏览器预览模式无法写磁盘，请在桌面版备份"
                : "把当前库热备份到数据目录（界面不显示文件名与路径）"
            }
            onClick={() => void backupProject()}
          >
            {backupBusy ? <Loader2 size={12} /> : <DatabaseBackup size={12} strokeWidth={1.5} />} 立即备份
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            disabled={!store?.root}
            title="在资源管理器中打开数据目录"
            onClick={() => void openDir(store?.root)}
          >
            <FolderOpen size={12} strokeWidth={1.5} /> 打开数据目录
          </Button>
        </div>
        <FoldNote text="在数据目录生成一份热备份（单文件完整库）：先 checkpoint 把 WAL 回写主库，再 VACUUM INTO，不必退出应用，也不用管 -wal / -shm。备份位置与项目数由后端核对，界面不显示文件名。" />

        {backupErr ? <p className="text-body leading-5 text-red-400">备份失败：{backupErr}</p> : null}
        {backupResult ? (
          <div className="space-y-2 rounded-ctl bg-ink-900/60 p-2">
            <div className="flex flex-wrap items-center gap-2 text-micro">
              <span className="text-ink-200">
                {backupResult.project_count} 个项目 ·{" "}
                <span className="font-mono tabular-nums">{fmtSize(backupResult.bytes)}</span>
              </span>
              <span className="text-ink-500" title={backupResult.wal_note}>
                已校验：项目数与源库一致
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-body text-ink-200">备份文件已生成（不显示路径与文件名）</span>
              <button
                type="button"
                onClick={() => void openDir(backupResult.dir)}
                title={`打开备份目录：${backupResult.dir}`}
                aria-label="打开备份目录"
                className="f2-focus grid h-6 w-6 shrink-0 place-items-center rounded-tag text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
              >
                <FolderOpen size={18} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        ) : null}
      </Card>

      {/* 卡 4：可移植工程 */}
      <Card className="space-y-2 rounded-card p-5">
        <div className="flex h-10 flex-wrap items-center gap-2">
          <span className="text-body font-medium text-ink-200">可移植工程</span>
          <Button
            size="sm"
            variant="outline"
            disabled={!isTauri() || portableBusy}
            title={isTauri() ? "在数据目录生成一份路径已转相对的工程副本（界面不显示文件名）" : "浏览器预览模式不可用"}
            onClick={() => void exportMovable()}
          >
            {portableBusy ? "处理中…" : "导出可移植工程"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={portableBusy}
            title="选一个导出时生成的 portable-… 目录，把里面的项目和素材还原进当前库（撞 id 的项目会新建一份，不覆盖现有数据）"
            onClick={() => void importMovable()}
          >
            {portableBusy ? <Loader2 size={12} /> : <PackageOpen size={12} strokeWidth={1.5} />} 打开工程包
          </Button>
          <DangerAction
            label="还原绝对路径"
            impact="把库里所有相对路径按当前工程根拼回绝对路径：只改「相对路径」的行，已是绝对路径的不动；建议先备份。"
            busy={portableBusy}
            disabled={!isTauri()}
            onConfirm={() => void absolutize()}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!isTauri() || !projectId || portableBusy}
            title={isTauri() ? "导出当前项目的风格 + 设定骨架 + 分镜模板 + 技能偏好为 JSON（不含参考图与成片）" : "浏览器预览模式不可用"}
            onClick={() => void exportTemplate()}
          >
            导出项目模板
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!isTauri() || portableBusy}
            title="选一份 template-*.json，新建项目并套用角色技能偏好（不覆盖既有项目）"
            onClick={() => void importTemplate()}
          >
            导入项目模板
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!isTauri() || !projectId || portableBusy}
            title={isTauri() ? "导出镜头号/时间码/意见状态/备注的 JSON + 可分享文本，随工程包发给导演或甲方" : "浏览器预览模式不可用"}
            onClick={() => void exportFeedback()}
          >
            导出审片反馈
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!isTauri() || !projectId || portableBusy}
            title="选一份填好的 review-feedback-*.json 或 .txt，按镜头回填状态与备注（不改动镜头内容）"
            onClick={() => void importFeedback()}
          >
            回填审片反馈
          </Button>
          {portableMsg ? <span className="text-micro text-ink-400">{portableMsg}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-micro text-ink-500">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-signal-ok)]" />
          <span className="text-ink-300">导出副本已排除 API Key</span>
          <span className="text-ink-600">（到新机器需重新填 Key）</span>
        </div>
        <FoldNote text="导出一份「路径已转成相对」的工程副本，搬到别的机器或别的磁盘后仍能用；只改副本，不动运行中的库。导出副本里会清空各模型服务的 API Key，避免凭据跟着工程文件搬走。到新机器上重填 Key，再点「还原绝对路径」即可继续使用。要搬到本机另一处或换机器回来，直接点「打开工程包」选那个 portable-… 目录：项目、集、镜头与素材一起还原，路径当场拼成本机绝对路径，不用再点「还原绝对路径」；撞 id 的项目会另存一份，不会覆盖现有项目。" />
      </Card>

      {/* 卡 5：本地缓存清理 */}
      <Card className="space-y-2 rounded-card p-5">
        <div className="flex h-10 flex-wrap items-center gap-2">
          <span className="text-body font-medium text-ink-200">清理冗余缓存</span>
          <DangerAction
            label="一键清理冗余缓存"
            impact="会永久删除没有被任何镜头引用的过期配音与缓存文件（全库操作，与当前选集无关），删除后不可恢复。"
            busy={audioBusy}
            disabled={!isTauri()}
            onConfirm={() => void cleanupAudio()}
          />
          {audioMsg ? <span className="text-micro text-ink-400">{audioMsg}</span> : null}
        </div>
        <FoldNote text="清掉没有被任何镜头引用的过期配音与缓存文件，删除后不可恢复：先体检、再确认，第二次执行必然扫到 0 个。全库范围，与当前选中的集无关。" />
      </Card>

      {/* 卡 6：G-31 跨项目资产沉淀（独立本地 JSON 清单） */}
      <CrossAssetCard />

      {/* 卡 7：NF-08 项目归档与解档（单文件归档 / 还原到指定位置 · 不覆盖既有工程） */}
      <ProjectArchiveCard />

      {/* 卡 8：NF-10 失败样本保留（脱敏归档 + 用原参数一键重试） */}
      <FailedSampleCard />
    </div>
  );
}