/**
 * 剧本正文页 · 动作条：定稿提示、生成 / 改稿 / 定稿 / 管理入口 / 保存、脏标记与阻塞提示。
 */
import { Check, History, Layers, Loader2, Lock, Save, Wand2 } from "lucide-react";
import { REVISE } from "../../../../../lib/writing/shared";
import { scoped } from "../../../../../lib/scope";
import { Badge, Button, SaveBadge } from "../../../../../components/ui";
import { BlockedHint } from "../../../../../components/BlockedHint";
import type { ScriptEditorProps } from "./types";

export function ScriptToolbar({
  episode,
  epText,
  script,
  dirty,
  savedAt,
  locked,
  lockable,
  busy,
  scriptBlocked,
  totalEps,
  withScript,
  lockedEps,
  histTotal,
  pipeRunning,
  onGenerateScript,
  onRevise,
  onSetLock,
  onSave,
  onOpenEpMgr,
  onOpenPipe,
  onOpenHistory,
}: Pick<
  ScriptEditorProps,
  | "episode"
  | "epText"
  | "script"
  | "dirty"
  | "savedAt"
  | "locked"
  | "lockable"
  | "busy"
  | "scriptBlocked"
  | "totalEps"
  | "withScript"
  | "lockedEps"
  | "histTotal"
  | "pipeRunning"
  | "onGenerateScript"
  | "onRevise"
  | "onSetLock"
  | "onSave"
  | "onOpenEpMgr"
  | "onOpenPipe"
  | "onOpenHistory"
>) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {locked ? (
        <div className="flex w-full flex-wrap items-center gap-2 rounded-md bg-emerald-950/25 px-3 py-2 text-micro leading-5 text-emerald-300">
          <span className="font-medium">剧本已定稿</span>
          <span className="text-emerald-400/90">
            {epText} 的正文已定稿（{script.replace(/\s/g, "").length} 字），下游造型 / 分镜都按这版走。
            改动请先解锁；解锁后下游的角色与场景、分镜会提示需要重做。
          </span>
          <Button size="sm" className="ml-auto" disabled={busy === "save"} title="解锁后可以改正文（改完请重新定稿）" onClick={() => onSetLock(false)}>
            {busy === "save" ? <Loader2 size={12} className="animate-spin" /> : null}
            解锁
          </Button>
        </div>
      ) : null}
      {/* 生成正文：2026-12-17 按 PRD 页面 3 删掉「生成本集大纲」分离按钮 ——
          大纲属于第 1 步「项目设定」的全剧分集大纲，本页只做折叠对照，不再重复生成 */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={busy === "script" || !!scriptBlocked || locked}
          title={locked ? "剧本已定稿：解锁后才能重生成正文" : (scriptBlocked ?? `按上方大纲写${epText}的 800-1200 字正文（只填文本框，需点保存才落库）`)}
          onClick={onGenerateScript}
        >
          {busy === "script" ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
          {busy === "script" ? "生成中…" : scoped("episode", "按大纲生成", "正文")}
        </Button>
        {/* 快捷改稿三键：控时长 / 加反转 / 口语化（PRD 页面 3 顶部操作栏） */}
        {REVISE.map((r) => (
          <Button
            key={r.key}
            size="sm"
            variant="ghost"
            disabled={busy === "script" || !script.trim() || locked}
            title={locked ? "剧本已定稿：解锁后才能改稿" : r.title}
            onClick={() => onRevise(r)}
          >
            {r.label}
          </Button>
        ))}
      </div>
      {/* 定稿 · 解锁：写 status=locked 并记下这版正文；已锁时这里只显示状态，解锁在提示条里 */}
      <div className="flex flex-wrap items-center gap-2">
        {!locked ? (
          <Button
            disabled={busy === "save" || !lockable}
            title={lockable ? `把${epText}的正文定稿（记下这版，之后不会被生成覆盖）` : "正文还是空的：先写正文再定稿"}
            onClick={() => onSetLock(true)}
          >
            {busy === "save" ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />}
            剧本定稿
          </Button>
        ) : (
          <Badge tone="ok">已定稿</Badge>
        )}
      </div>
      {/* 剧集管理 · 批量处理 · 历史版本：三块列表/重配置都收进抽屉，顶部只留入口 */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={onOpenEpMgr}
          title={`打开剧集管理：新增/删除剧集、切集，顺带速览角色/道具/场景（全季共 ${totalEps} 集 · ${withScript} 集有正文 · ${lockedEps} 集已定稿）`}
        >
          <Layers size={14} />
          剧集管理
          {totalEps > 0 ? <span className="text-micro text-ink-500">{totalEps}</span> : null}
        </Button>
        <Button onClick={onOpenPipe} title="打开批量处理抽屉：按集 / 按步骤批量跑设定、大纲、正文、分镜、生图">
          <Layers size={14} />
          批量处理
          {pipeRunning ? <Badge tone="accent">执行中</Badge> : null}
        </Button>
        <Button onClick={onOpenHistory} title="查看并恢复到任一保存点：手动保存、定稿、AI 生成都会留档，恢复前会自动备份当前正文">
          <History size={14} />
          历史版本
          {histTotal > 0 ? <span className="text-micro text-ink-500">{histTotal}</span> : null}
        </Button>
      </div>
      {/* 保存 */}
      <div className="ml-auto flex items-center gap-2">
        <span className="text-micro text-ink-400">{script.replace(/\s/g, "").length} 字</span>
        <Button
          variant="primary"
          disabled={busy === "save" || !dirty || locked}
          title={locked ? "剧本已定稿：解锁后才能保存改动" : dirty ? `保存${epText}的大纲与正文` : "没有修改需要保存"}
          onClick={onSave}
        >
          {busy === "save" ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          {busy === "save" ? "保存中…" : scoped("episode", "保存", "")}
        </Button>
      </div>
      <BlockedHint reason={scriptBlocked} truncate />
      {episode ? (
        <SaveBadge statusKey={`episode:${episode.id}:script`} />
      ) : savedAt && !dirty ? (
        <span className="flex items-center gap-1 text-micro text-emerald-500">
          <Check size={12} /> 已保存 {savedAt}
        </span>
      ) : null}
      {dirty ? <span className="text-micro text-ember-300">有未保存的修改（分镜读的是已保存版本）</span> : null}
    </div>
  );
}