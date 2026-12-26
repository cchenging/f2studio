/**
 * G-08 跨集批量下发：
 * - 预览影响面（N 集 M 镜、可改写提示词镜数、跳过数）；
 * - 二次确认（先勾选再确认）后执行：落角色字段 + 改写镜头提示词 + 记 working_changes；
 * - 支持「撤销本次下发」（按台账旧值快照回写）。
 */
import { useEffect, useState } from "react";
import { api, type CharacterApplyPreview } from "../../../lib/api";
import { errText } from "../../../lib/saveStatus";
import { isReadOnlyMode, readOnlyHint } from "../../../lib/readonly";
import { Button, Card, confirmAction, toast } from "../../../components/ui";

export function ApplyAllCard({
  projectId,
  characterId,
  characterName,
  patch,
}: {
  projectId?: string;
  characterId?: string;
  characterName: string;
  /** 当前抽屉草稿（造型 / 小传 / 音色） */
  patch: Record<string, unknown>;
}) {
  const [pv, setPv] = useState<CharacterApplyPreview | null>(null);
  const [busy, setBusy] = useState<"" | "preview" | "apply" | "undo">("");
  const [changeId, setChangeId] = useState("");
  const [note, setNote] = useState("");
  const ro = isReadOnlyMode();
  const patchKey = JSON.stringify(patch);

  // 草稿一变，旧预览作废：必须重新统计，避免"预览一套、执行另一套"
  useEffect(() => {
    setPv(null);
    setNote("");
  }, [patchKey, characterId]);

  // 打开抽屉（或切换角色）时读回未撤销的下发台账：关掉抽屉再进来仍能点「撤销本次下发」
  useEffect(() => {
    let alive = true;
    if (!characterId) {
      setChangeId("");
      return;
    }
    void api
      .wcList({ resourceId: characterId, resourceType: "character_apply", status: "active" })
      .then((rows) => {
        if (alive) setChangeId(String(rows[0]?.id ?? ""));
      })
      .catch(() => {
        if (alive) setChangeId("");
      });
    return () => {
      alive = false;
    };
  }, [characterId]);

  const disabled = ro || !projectId || !characterId;

  async function doPreview() {
    if (!projectId || !characterId) return;
    setBusy("preview");
    try {
      const r = await api.characterApplyPreview({ projectId, characterId, patch });
      setPv(r);
      setNote(r.needs_change ? "" : "当前内容与库里一致，且没有镜头含旧外观锚点，无需下发");
    } catch (e) {
      toast({ text: `影响面统计失败：${errText(e)}`, tone: "err" });
    } finally {
      setBusy("");
    }
  }

  async function doApply() {
    if (!projectId || !characterId || !pv) return;
    const ok = await confirmAction({
      title: "应用到所有集",
      desc:
        `将更新角色「${characterName}」的造型 / 小传 / 音色，并影响 ${pv.episodes} 集 ${pv.shots} 镜：\n` +
        `· 改写提示词：${pv.rewritten} 镜（旧外观锚点 → 新外观锚点）\n` +
        `· 跳过：${pv.skipped} 镜（提示词不含旧外观锚点）\n` +
        `本次下发会记入工作台账，可在本卡片内整体撤销。`,
      confirmText: "确认下发",
      requireCheck: "我已确认将当前造型 / 小传 / 音色下发到所有引用该角色的镜头",
    });
    if (!ok) return;
    setBusy("apply");
    try {
      const r = await api.characterApplyAll({ projectId, characterId, patch });
      if (!r.ok) {
        setNote(r.message ?? "没有可下发的内容");
        toast({ text: r.message ?? "没有可下发的内容", tone: "info" });
        return;
      }
      setChangeId(r.change_id ?? "");
      setNote(r.summary ?? `已下发：${r.episodes} 集 ${r.shots} 镜，改写 ${r.rewritten} 镜`);
      toast({ tone: "ok", text: `已应用到所有集：影响 ${r.episodes} 集 ${r.shots} 镜，改写 ${r.rewritten} 镜` });
    } catch (e) {
      toast({ tone: "err", text: `下发失败：${errText(e)}` });
    } finally {
      setBusy("");
    }
  }

  async function doUndo() {
    if (!changeId) return;
    const ok = await confirmAction({
      title: "撤销本次跨集下发",
      desc: "将按台账旧值恢复角色造型 / 小传 / 音色与本次改写的镜头提示词；若角色造型在下发后又被改过，会自动拒绝覆盖。",
      confirmText: "撤销下发",
      danger: true,
    });
    if (!ok) return;
    setBusy("undo");
    try {
      const r = await api.characterApplyUndo(changeId);
      if (!r.ok) {
        toast({ text: r.message ?? "撤销被拒绝", tone: "warn" });
        setNote(r.message ?? "撤销被拒绝");
        return;
      }
      setChangeId("");
      setPv(null);
      setNote(r.message ?? "已撤销本次下发");
      toast({ tone: "ok", text: r.message ?? "已撤销本次下发" });
    } catch (e) {
      toast({ tone: "err", text: `撤销失败：${errText(e)}` });
    } finally {
      setBusy("");
    }
  }

  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center gap-2">
        <span className="text-body font-semibold text-ink-100">应用到所有集</span>
        <span className="text-micro text-ink-600">造型 / 小传 / 音色一次同步到所有引用该角色的镜头</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={disabled || !!busy}
          title={ro ? readOnlyHint() : disabled ? "先在列表里选中一个角色" : "统计这次下发会影响多少集、多少镜"}
          onClick={() => void doPreview()}
        >
          {busy === "preview" ? "统计中…" : "预览影响面"}
        </Button>
        {pv ? (
          <Button
            size="sm"
            variant="primary"
            disabled={disabled || !!busy || !pv.needs_change}
            title={pv.needs_change ? "二次确认后执行下发" : "当前内容与库里一致，无需下发"}
            onClick={() => void doApply()}
          >
            {busy === "apply" ? "下发中…" : "应用到所有集"}
          </Button>
        ) : null}
        {changeId ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled || !!busy}
            title="按台账旧值整体撤销本次下发"
            onClick={() => void doUndo()}
          >
            {busy === "undo" ? "撤销中…" : "撤销本次下发"}
          </Button>
        ) : null}
      </div>
      {pv ? (
        <div className="space-y-0.5 text-micro text-ink-300">
          <div>
            将改动 <span className="font-semibold text-ink-100">{pv.episodes}</span> 集{" "}
            <span className="font-semibold text-ink-100">{pv.shots}</span> 镜：改写 {pv.rewritten} 镜提示词，跳过{" "}
            {pv.skipped} 镜（不含旧外观锚点）
          </div>
          <div>
            角色字段变化：
            {pv.changed_fields.length ? pv.changed_fields.join(" / ") : "无（仅改写镜头提示词）"}
          </div>
          {pv.new_anchor && pv.old_anchor && pv.new_anchor !== pv.old_anchor ? (
            <div className="truncate text-ink-500" title={`${pv.old_anchor} → ${pv.new_anchor}`}>
              外观锚点：{pv.old_anchor} → {pv.new_anchor}
            </div>
          ) : null}
        </div>
      ) : null}
      {note ? <div className="text-micro text-ink-400">{note}</div> : null}
    </Card>
  );
}
