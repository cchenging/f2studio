import { AlertTriangle, Loader2, Pencil, ShieldCheck, Wand2 } from "lucide-react";
import { Button, Modal } from "../ui";
import { cn } from "../../lib/utils";

/** 提示词体检（从 StoryboardView 外提）：逐镜检查画面提示词 / 视频提示词缺失与超长，单条重生成、批量补齐角色提示词。 */
export interface PromptAuditModalProps {
  auditOpen: any;
  audits: any;
  auditBad: any;
  auditNote: any;
  fixBusy: any;
  fixNote: any;
  busy: any;
  charWarn: any;
  setAuditOpen: any;
  fillMissingAnchors: any;
  regenShotPrompt: any;
  setEditing: any;
  no: any;
}

export function PromptAuditModal(props: PromptAuditModalProps) {
  const {
    auditOpen,
    audits,
    auditBad,
    auditNote,
    fixBusy,
    fixNote,
    busy,
    charWarn,
    setAuditOpen,
    fillMissingAnchors,
    regenShotPrompt,
    setEditing,
    no,
  } = props;

  return (
  <Modal
    open={auditOpen}
    size="lg"
    title={`提示词 · 体检 ${audits.length} 镜`}
    onClose={() => setAuditOpen(false)}
    footer={
      <>
        <Button variant="ghost" onClick={() => setAuditOpen(false)}>
          关闭
        </Button>
        <Button
          disabled={busy || auditBad.length === 0}
          onClick={() => void fillMissingAnchors()}
          title="把出场角色的提示词原句补齐到姓名之后，只补缺的，已有的一字不改"
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />} 补齐缺的提示词
        </Button>
      </>
    }
  >
    <div className="space-y-2.5">
      <div className="rounded-md border border-ink-800 bg-ink-950/40 px-3 py-2 text-note leading-5 text-ink-400">
        出图提示词要求 110-190 字、出场角色的提示词原句逐字在内、不得跨镜指代、不得出现多视图词；
        生视频提示词要求 60-120 字、不得跨镜指代。提示词缺失是换脸的头号原因，优先处理。
      </div>
      {charWarn ? (
        <div className="flex items-start gap-2 rounded-md border border-amber-900/50 bg-amber-950/20 px-3 py-2 text-note leading-5 text-amber-300/90">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{charWarn}</span>
        </div>
      ) : null}
      {auditNote ? <div className="text-note leading-5 text-emerald-400/90">{auditNote}</div> : null}
      {fixNote ? <div className="text-note leading-5 text-sky-300/90">{fixNote}</div> : null}
      {auditBad.length === 0 ? (
        <div className="flex items-center gap-2 rounded-md border border-emerald-900/60 bg-emerald-950/20 px-3 py-2 text-note text-emerald-400">
          <ShieldCheck size={14} /> {charWarn ? `字数与纯净度检查通过（${audits.length} 镜，提示词未核）` : `全部 ${audits.length} 镜体检通过`}
        </div>
      ) : (
        <div className="max-h-[52vh] space-y-1.5 overflow-y-auto pr-1">
          {auditBad.map((a: any) => (
            <div key={a.shot.id} className="rounded-md border border-amber-900/50 bg-ink-950/40 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 font-mono text-note text-ink-400">#{no(a.shot)}</span>
                  <span className="truncate text-note text-ink-100">
                    {String(a.shot.description ?? "").slice(0, 42) || "（无画面描述）"}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!!fixBusy[a.shot.id]}
                    onClick={() => void regenShotPrompt(a)}
                    title="让模型按同一套口径重写这一镜的出图/生视频提示词，镜头内容与时长不动"
                  >
                    {fixBusy[a.shot.id] ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} 重算
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setAuditOpen(false);
                      setEditing(a.shot);
                    }}
                    title="打开这一镜的编辑面板"
                  >
                    <Pencil size={12} /> 改
                  </Button>
                </div>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {a.issues.map((it: any) => (
                  <span
                    key={it}
                    className="rounded border border-amber-900/60 bg-amber-950/30 px-1.5 py-0.5 text-micro text-amber-300/90"
                  >
                    {it}
                  </span>
                ))}
                <span className="text-micro text-ink-500">
                  出图 {a.img.len} 字 · 视频 {a.vid.len} 字
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  </Modal>
  );
}
