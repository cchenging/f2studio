/**
 * NF-09 出图生视频参数配方（PRD 7.4，最小可用版）：
 * - 从成功的出图/生视频任务抽取「通道 + 参数 + 提示词」配方，落本地 JSON 清单（已脱敏）；
 * - 一键套用：把配方参数直接交给已有的出图/生视频命令（看当前集是否有选中镜）；
 * - 也可手工保存一条配方；删除只删清单条目，不碰 job 表。
 * 纯本地：不调外部模型、不新增依赖。挂载在分镜页。
 */
import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, Save, Trash2, Wand2 } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import { api, isTauri } from "../../../lib/api";
import { gotoWorkspace } from "../../../lib/entryConverge";
import {
  applyMessage,
  canApplyRecipe,
  captureMessage,
  containsSecretShape,
  recipeKindLabel,
  recipeParamsLine,
  recipePromptPreview,
  recipeSummary,
  type ShotRecipe,
} from "../../../lib/shotRecipe";

interface Props {
  /** 当前选中的镜头 id（一键套用时把配方参数发给它） */
  selectedShotId: string;
  /** 套用/保存后刷新镜头列表（配方本身不写库，这里留作刷新钩子） */
  onApplied?: () => void | Promise<void>;
}

export function ShotRecipeCard({ selectedShotId, onApplied }: Props) {
  const [recipes, setRecipes] = useState<ShotRecipe[]>([]);
  const [total, setTotal] = useState(0);
  const [updatedAt, setUpdatedAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [draftPrompt, setDraftPrompt] = useState("");
  const [draftKind, setDraftKind] = useState<"image" | "video">("image");
  const [draftSize, setDraftSize] = useState("");
  const [draftSec, setDraftSec] = useState("");

  const reload = useCallback(async () => {
    try {
      const r = await api.shotRecipeList();
      setRecipes((r.recipes ?? []) as ShotRecipe[]);
      setTotal(Number(r.total) || 0);
      setUpdatedAt(String(r.updated_at ?? ""));
    } catch (e) {
      setErr(`读取配方清单失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** 从成功任务抽取配方 */
  const doCapture = async () => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await api.shotRecipeCapture();
      setMsg(captureMessage(r));
      await reload();
    } catch (e) {
      setErr(`抽取配方失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** 手工保存一条配方 */
  const doSave = async () => {
    const prompt = draftPrompt.trim();
    if (!prompt) {
      setErr("提示词不能为空：配方必须带提示词组合");
      return;
    }
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await api.shotRecipeSave({
        kind: draftKind,
        size: draftSize.trim() || undefined,
        durationSec: draftKind === "video" ? Number(draftSec) || 0 : undefined,
        prompt,
      });
      setMsg(`已保存配方（清单共 ${r.total} 条）`);
      setDraftPrompt("");
      await reload();
    } catch (e) {
      setErr(`保存配方失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  /**
   * 一键套用：把配方参数交给已有的出图/生视频命令。
   * PRD 7.5 入口收敛（中风险）：配方卡不再直接调 imageGenerate / videoGenerate ——
   * 出图主入口是分镜页的单镜出图，生视频主入口是生视频页。
   * 这里只保留「生成参数卡 + 跳转到主入口」，由主入口按同一套参数去提交；
   * 结果提示保留，让用户知道参数已经带去哪。
   */
  const doApply = async (r: ShotRecipe) => {
    if (!canApplyRecipe(r)) {
      setErr("这条配方没有可套用的参数");
      return;
    }
    if (!String(selectedShotId ?? "").trim()) {
      setErr("先在分镜表里选中一个镜头，再套用配方");
      return;
    }
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const a = await api.shotRecipeApply(r.key);
      if (a.kind === "video") {
        gotoWorkspace("shoot");
        setMsg(applyMessage(a) + "（已带参数跳到生视频页，在那里提交）");
      } else {
        // 出图走分镜页：同页聚焦到分镜表，只带参数不重复调出图命令
        gotoWorkspace({ ws: "storyboard", focus: "storyboard" });
        setMsg(applyMessage(a) + "（已带参数回到分镜表，按单镜出图提交）");
      }
      await onApplied?.();
    } catch (e) {
      setErr(`套用配方失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  /** 删除一条配方 */
  const doDelete = async (r: ShotRecipe) => {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const d = await api.shotRecipeDelete(r.key);
      setMsg(d.removed > 0 ? `已删除配方（清单剩 ${d.total} 条）` : "该配方不在清单中");
      await reload();
    } catch (e) {
      setErr(`删除配方失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-2 rounded-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">出图/生视频配方</span>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !isTauri()}
          title={isTauri() ? "从已成功的出图/生视频任务里抽取「通道 + 参数 + 提示词」配方" : "浏览器预览模式不可用"}
          onClick={() => void doCapture()}
        >
          {busy ? <Loader2 size={12} /> : <Download size={12} strokeWidth={1.5} />} 从成功任务抽取
        </Button>
        <span className="text-micro text-ink-500">{recipeSummary(total, updatedAt)}</span>
        {msg ? <span className="text-micro text-ink-400">{msg}</span> : null}
      </div>

      {err ? <p className="text-body leading-5 text-red-400">{err}</p> : null}

      {/* 手工保存一条配方 */}
      <div className="flex flex-wrap items-center gap-2 rounded-ctl bg-ink-900/60 p-2">
        <select
          value={draftKind}
          onChange={(e) => setDraftKind(e.target.value === "video" ? "video" : "image")}
          className="rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200"
        >
          <option value="image">出图</option>
          <option value="video">生视频</option>
        </select>
        <input
          value={draftPrompt}
          onChange={(e) => setDraftPrompt(e.target.value)}
          placeholder="提示词（必填）"
          className="min-w-0 flex-1 rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200 outline-none"
        />
        {draftKind === "image" ? (
          <input
            value={draftSize}
            onChange={(e) => setDraftSize(e.target.value)}
            placeholder="尺寸 如 1024x1024"
            className="w-32 rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200 outline-none"
          />
        ) : (
          <input
            value={draftSec}
            onChange={(e) => setDraftSec(e.target.value.replace(/[^\d.]/g, ""))}
            placeholder="秒数"
            className="w-16 rounded-ctl border border-ink-800 bg-ink-900 px-2 py-1 text-micro text-ink-200 outline-none"
          />
        )}
        <Button size="sm" variant="outline" disabled={busy} title="保存为一条配方（同 通道+参数+提示词 会覆盖旧条目）" onClick={() => void doSave()}>
          <Save size={12} strokeWidth={1.5} /> 保存配方
        </Button>
      </div>

      {recipes.length === 0 ? (
        <p className="text-micro text-ink-500">还没有配方。出图/生视频成功后点「从成功任务抽取」，或直接手工保存一条。</p>
      ) : (
        <div className="space-y-1.5">
          {recipes.map((r) => (
            <div key={r.key} className="flex flex-wrap items-center gap-2 rounded-ctl bg-ink-900/60 p-2">
              <span className="text-micro font-medium text-ink-200">{recipeKindLabel(r.kind)}</span>
              <span className="text-micro text-ink-400">{recipeParamsLine(r)}</span>
              <span className="min-w-0 flex-1 truncate text-micro text-ink-500">{recipePromptPreview(r)}</span>
              {containsSecretShape(r.prompt) ? (
                <span className="text-micro text-[var(--color-signal-warn)]">疑似明文密钥</span>
              ) : null}
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !canApplyRecipe(r)}
                title={
                  String(selectedShotId ?? "").trim()
                    ? "把配方参数套到当前选中的镜头上（调已有的出图/生视频命令）"
                    : "先在分镜表里选中一个镜头"
                }
                onClick={() => void doApply(r)}
              >
                <Wand2 size={12} strokeWidth={1.5} /> 一键套用
              </Button>
              <Button size="sm" variant="outline" disabled={busy} title="删除这条配方（只删清单条目）" onClick={() => void doDelete(r)}>
                <Trash2 size={12} strokeWidth={1.5} />
              </Button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
