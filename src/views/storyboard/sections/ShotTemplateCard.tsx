/**
 * NF-07 分镜模板库（PRD 7.4，最小可用版）：
 * - 内置三套节奏模板（3 秒钩子型 / 悬念递进型 / 平铺叙事型）；
 * - 套用后往当前集追加镜头骨架：只生成骨架（镜号 / 景别 / 运镜 / 时长 / 情绪 / 动作节拍），
 *   不生成台词与提示词，不覆盖既有镜头（新骨架排在现有最大镜号之后）；
 * - 纯本地：不调外部模型、不新增依赖。挂载在分镜页。
 */
import { useCallback, useEffect, useState } from "react";
import { Clapperboard, Loader2 } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import { api, isTauri } from "../../../lib/api";
import {
  applyMessage,
  newIndexRange,
  sortTemplates,
  templateSummary,
  validateCount,
  type ShotTemplateApplyResult,
  type ShotTemplateSummary,
} from "../../../lib/shotTemplates";

interface Props {
  episodeId: string;
  /** 现有镜头数（用于提示「追加在既有 N 镜之后」） */
  existingCount: number;
  /** 套用成功后刷新镜头列表 */
  onApplied: () => void | Promise<void>;
}

export function ShotTemplateCard({ episodeId, existingCount, onApplied }: Props) {
  const [templates, setTemplates] = useState<ShotTemplateSummary[]>([]);
  const [activeId, setActiveId] = useState("");
  const [countText, setCountText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [res, setRes] = useState<ShotTemplateApplyResult | null>(null);

  const reload = useCallback(async () => {
    try {
      const r = await api.shotTemplateList();
      const list = sortTemplates(r.templates ?? []);
      setTemplates(list);
      setActiveId((cur) => (list.some((t) => t.id === cur) ? cur : String(list[0]?.id ?? "")));
    } catch (e) {
      setErr(`读取节奏模板失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const active = templates.find((t) => t.id === activeId) ?? null;

  const doApply = async () => {
    if (!active) return;
    const raw = countText.trim();
    const count = raw === "" ? 0 : Number(raw);
    const bad = validateCount(raw === "" ? 0 : Number.isFinite(count) ? count : -1);
    if (bad) {
      setErr(bad);
      return;
    }
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await api.shotTemplateApply(episodeId, active.id, count);
      setRes(r);
      setMsg(applyMessage(r));
      await onApplied();
      const range = newIndexRange(r);
      if (range) {
        window.setTimeout(() => {
          document.getElementById("shot-template-anchor")?.scrollIntoView({ block: "start", behavior: "smooth" });
        }, 60);
      }
    } catch (e) {
      setRes(null);
      setErr(`套用失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  const countPlaceholder = active ? `默认 ${active.default_shots}` : "默认";

  return (
    <Card className="space-y-2 rounded-card p-4">
      <div id="shot-template-anchor" className="flex flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">分镜模板库</span>
        <span className="text-micro text-ink-500">
          节奏模板 · 套用后追加镜头骨架（不覆盖既有 {existingCount} 镜、不生成内容）
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {templates.map((t) => {
          const on = t.id === activeId;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveId(t.id)}
              title={t.notes}
              className={
                "rounded-ctl border px-3 py-2 text-left transition-colors " +
                (on
                  ? "border-ink-400 bg-ink-800 text-ink-100"
                  : "border-ink-800 bg-ink-900/60 text-ink-300 hover:border-ink-600")
              }
            >
              <div className="text-micro font-medium">{t.name}</div>
              <div className="text-micro text-ink-500">{t.tagline}</div>
              <div className="text-micro text-ink-500">{templateSummary(t)}</div>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-micro text-ink-400">
          镜数
          <input
            value={countText}
            onChange={(e) => setCountText(e.target.value.replace(/[^\d]/g, ""))}
            placeholder={countPlaceholder}
            inputMode="numeric"
            className="w-16 rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200 outline-none"
          />
        </label>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !active || !isTauri()}
          title={isTauri() ? "按当前节奏模板追一份镜头骨架到本集末尾" : "浏览器预览模式不可用"}
          onClick={() => void doApply()}
        >
          {busy ? <Loader2 size={12} /> : <Clapperboard size={12} strokeWidth={1.5} />} 套用模板生成骨架
        </Button>
        {msg ? <span className="text-micro text-ink-400">{msg}</span> : null}
      </div>

      {err ? <p className="text-body leading-5 text-red-400">{err}</p> : null}

      {res && res.ok && Array.isArray(res.skeletons) && res.skeletons.length > 0 ? (
        <div className="space-y-1 rounded-ctl bg-ink-900/60 p-2 text-micro">
          <div className="text-ink-200">{applyMessage(res)}</div>
          <div className="text-ink-500">
            {res.skeletons
              .slice(0, 8)
              .map((s) => `镜${s.index_no} ${s.shot_size}·${s.camera}·${s.duration_sec}s`)
              .join("  |  ")}
            {res.skeletons.length > 8 ? ` … 共 ${res.skeletons.length} 条` : ""}
          </div>
        </div>
      ) : null}

      {active ? (
        <p className="text-micro text-ink-500">
          {active.name}：{active.notes}
        </p>
      ) : null}
    </Card>
  );
}
