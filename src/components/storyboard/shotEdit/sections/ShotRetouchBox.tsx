/**
 * G-18 局部重绘 / 姿态锁（镜头静帧）。
 *
 * 口径：
 * - 局部重绘：在当前画面上拖出选区（相对 0..1 比例）+ 写清楚要改什么 → 只重绘选区，选区外逐像素保持原图；
 * - 姿态锁：选一张姿态参考图（只锁动作/朝向/机位，不换脸不换装），指令可留空；
 * - 姿态参考选择器三组来源：本镜候选（当前画面/历史候选）/ 角色定妆图（定妆三视图、参考图、实拍图）/
 *   外部姿态图（从电脑选图后导入工程素材 assets/pose_refs/，可反复选用）；
 * - 结果永远只追加为新候选（adopted=false），不覆盖当前画面；用户点「采用为当前画面」才切换。
 */
import { useEffect, useRef, useState } from "react";
import type React from "react";
import { Check, ImageIcon, Loader2, Lock, Sparkles } from "lucide-react";
import { Button, toast } from "../../../ui";
import { api, assetUrl, isTauri, type Shot, type ShotEditRect, type ShotImageEditResult, type ShotPoseRefGroup, type ShotPoseRefItem } from "../../../../lib/api";
import { pickImageFile } from "../../../../lib/pickFile";
import {
  MAX_EDIT_INSTRUCTION,
  editGate,
  groupPoseRefs,
  normPoint,
  poseRefTileLabel,
  rectFromDrag,
  rectLabel,
} from "../../../../lib/shotRetouch";

export function ShotRetouchBox({
  shot,
  onDone,
}: {
  shot: Shot;
  onDone?: () => unknown;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"inpaint" | "pose">("inpaint");
  const [rect, setRect] = useState<ShotEditRect | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [instruction, setInstruction] = useState("");
  const [poseRef, setPoseRef] = useState("");
  const [poseMeta, setPoseMeta] = useState<{ path: string; label: string; origin?: string } | null>(null);
  const [refItems, setRefItems] = useState<ShotPoseRefItem[]>([]);
  const [refGroup, setRefGroup] = useState<ShotPoseRefGroup>("shot");
  const [refLoading, setRefLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<ShotImageEditResult | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);

  const src = assetUrl(shot.image_path);
  const hasImage = !!String(shot.image_path ?? "").trim();

  /** 刷新选择器清单；`prefer` 指定落点分组，`selected/origin` 用来找回「当前选中项」所在组 */
  function applyItems(
    items: ShotPoseRefItem[],
    opts?: { prefer?: ShotPoseRefGroup; selected?: string; origin?: string },
  ) {
    setRefItems(items);
    const groups = groupPoseRefs(items);
    setRefGroup((cur) => {
      if (opts?.prefer) return opts.prefer;
      const sel = String(opts?.selected ?? "").trim();
      const org = String(opts?.origin ?? "").trim();
      const hit = groups.find((g) =>
        g.items.some((it) => it.path === sel || (!!org && it.path === org)),
      );
      if (hit) return hit.key;
      const curG = groups.find((g) => g.key === cur);
      if (curG && curG.items.length > 0) return cur;
      return groups.find((g) => g.items.length > 0)?.key ?? cur;
    });
  }

  // 姿态参考选择器清单：本镜候选 / 角色定妆图 / 外部姿态图（后端已过滤不存在与已删除的项）
  useEffect(() => {
    if (!open || !hasImage) return;
    let alive = true;
    setRefLoading(true);
    api
      .shotPoseRefs(String(shot.id))
      .then((r) => {
        if (alive) applyItems(Array.isArray(r?.items) ? r.items : []);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) setRefLoading(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasImage, shot.id, shot.image_path, result?.asset_id]);

  // 切换镜头：清空选区、结果与已选姿态参考，避免把上一镜的选区/参考图套到新镜头上
  useEffect(() => {
    setRect(null);
    setDrag(null);
    setResult(null);
    setErr("");
    setPoseRef("");
    setPoseMeta(null);
    setRefItems([]);
    setRefGroup("shot");
  }, [shot.id, shot.image_path]);

  const refGroups = groupPoseRefs(refItems);
  const activeGroup = refGroups.find((g) => g.key === refGroup) ?? refGroups[0];
  const isPosing = mode === "pose";

  /** 该项是否处于选中态：直接选中按 path 匹配；导入过的定妆图按原项（origin）也能高亮 */
  function isPicked(it: ShotPoseRefItem): boolean {
    if (!poseRef && !poseMeta?.origin) return false;
    return it.path === poseRef || (!!poseMeta?.origin && it.path === poseMeta.origin);
  }

  async function choosePose(item: ShotPoseRefItem) {
    if (busy || importing) return;
    setErr("");
    const label = String(item.label ?? "").trim() || String(item.path ?? "").split(/[\\/]/).pop() || "";
    if (!item.needs_import) {
      setPoseRef(item.path);
      setPoseMeta({ path: item.path, label });
      return;
    }
    // 工程外的图（如上传时只记了外部路径的实拍定妆图）：先复制进工程素材再选中
    setImporting(true);
    try {
      const r = await api.poseRefImport(item.path);
      const text = r.imported ? `${label}（已复制到工程素材）` : label;
      setPoseRef(r.path);
      setPoseMeta({ path: r.path, label: text, origin: item.path });
      toast({
        tone: "ok",
        text: r.imported
          ? `已把「${label}」复制到工程外部姿态图，可直接当姿态参考`
          : `「${label}」已在工程素材里，已选为姿态参考`,
      });
      const fresh = await api.shotPoseRefs(String(shot.id));
      applyItems(Array.isArray(fresh?.items) ? fresh.items : [], {
        selected: r.path,
        origin: item.path,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(`导入姿态参考图失败：${msg}`);
    } finally {
      setImporting(false);
    }
  }

  async function pickExternalPose() {
    if (busy || importing || !isTauri()) return;
    setErr("");
    const picked = await pickImageFile("选择外部姿态参考图");
    if (!picked) return;
    setImporting(true);
    try {
      const r = await api.poseRefImport(picked);
      const label = `外部姿态图 · ${r.name}${r.imported ? "" : "（工程素材）"}`;
      setPoseRef(r.path);
      setPoseMeta({ path: r.path, label });
      toast({
        tone: "ok",
        text: r.imported
          ? `已导入外部姿态图「${r.name}」到工程素材，并选为姿态参考`
          : `已在工程素材里，并选为姿态参考`,
      });
      const fresh = await api.shotPoseRefs(String(shot.id));
      applyItems(Array.isArray(fresh?.items) ? fresh.items : [], {
        prefer: "external",
        selected: r.path,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(`导入姿态参考图失败：${msg}`);
    } finally {
      setImporting(false);
    }
  }

  function clearPose() {
    setPoseRef("");
    setPoseMeta(null);
    setErr("");
  }

  const normPointEv = (e: React.PointerEvent): { x: number; y: number } => {
    const box = stageRef.current?.getBoundingClientRect();
    if (!box) return { x: 0, y: 0 };
    return normPoint(e.clientX, e.clientY, box);
  };

  function onPointerDown(e: React.PointerEvent) {
    if (mode !== "inpaint" || busy) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const p = normPointEv(e);
    startRef.current = p;
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    setErr("");
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!startRef.current) return;
    const p = normPointEv(e);
    const s = startRef.current;
    setDrag({ x0: s.x, y0: s.y, x1: p.x, y1: p.y });
  }

  function onPointerUp(e: React.PointerEvent) {
    const s = startRef.current;
    if (!s) return;
    startRef.current = null;
    const p = normPointEv(e);
    setDrag(null);
    const r = rectFromDrag(s, p);
    if (!r.ok) {
      setErr(r.err);
      return;
    }
    setRect(r.rect);
    setErr("");
  }

  async function submit() {
    if (busy || importing) return;
    const gate = editGate(mode, rect, instruction, poseRef, isTauri());
    if (gate) {
      setErr(gate);
      return;
    }
    setErr("");
    setBusy(true);
    try {
      const r = await api.shotImageEdit(String(shot.id), {
        mode,
        rect: mode === "inpaint" ? rect : null,
        instruction,
        poseRef: poseRef || null,
      });
      setResult(r);
      toast({
        tone: "ok",
        text: `${mode === "inpaint" ? "局部重绘" : "姿态锁"}完成：${r.note}；已存为新候选（未覆盖当前画面）`,
        ttl: 7000,
      });
      await onDone?.();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setErr(msg);
      toast({ tone: "err", text: `重绘失败：${msg.slice(0, 160)}`, ttl: 9000 });
    } finally {
      setBusy(false);
    }
  }

  async function adoptResult() {
    if (!result?.asset_id) return;
    setBusy(true);
    setErr("");
    try {
      await api.shotAssetAdopt(result.asset_id);
      setResult(null);
      toast({ tone: "ok", text: "已采用为当前画面；旧图仍留在产物候选里" });
      await onDone?.();
    } catch (e) {
      setErr(`采用失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  // 选区显示框（拖拽中实时显示，松手后显示已保存选区）
  const shown =
    drag
      ? (() => {
          const x = Math.min(drag.x0, drag.x1);
          const y = Math.min(drag.y0, drag.y1);
          return { x, y, w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) };
        })()
      : rect;

  return (
    <div
      className="space-y-2 rounded-card border border-ink-800 bg-ink-900/60 p-2"
      data-shot-retouch={String(shot.id)}
      data-retouch-open={open ? "1" : "0"}
      data-retouch-busy={busy ? "1" : "0"}
    >
      <button
        type="button"
        className="flex w-full items-center gap-1.5 text-left text-note font-semibold text-ink-200"
        onClick={() => setOpen((v) => !v)}
        data-retouch-toggle
      >
        <Sparkles size={13} /> 局部重绘 / 姿态锁
        <span className="ml-auto text-micro text-ink-500">{open ? "收起" : hasImage ? "展开" : "需先有画面"}</span>
      </button>

      {open ? (
        !hasImage ? (
          <p className="text-micro leading-5 text-ink-400">该镜头还没有当前画面：局部重绘与姿态锁都要基于现有画面，请先出图。</p>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1">
              <Button
                size="sm"
                variant={mode === "inpaint" ? "primary" : "outline"}
                disabled={busy}
                onClick={() => {
                  setMode("inpaint");
                  setErr("");
                }}
                data-retouch-mode="inpaint"
              >
                <ImageIcon size={12} /> 局部重绘
              </Button>
              <Button
                size="sm"
                variant={mode === "pose" ? "primary" : "outline"}
                disabled={busy}
                onClick={() => {
                  setMode("pose");
                  setErr("");
                }}
                data-retouch-mode="pose"
              >
                <Lock size={12} /> 姿态锁
              </Button>
            </div>

            <p className="text-micro leading-4 text-ink-400">
              {mode === "inpaint"
                ? "在当前画面上拖出选区，写清楚要改什么：只重绘选区，选区外保持原图。"
                : "选一张姿态参考图：按它的动作、朝向与机位重画，人物长相、发型、服装保持本片设定。"}
            </p>

            {/* 选区画布：只有局部重绘可拖选 */}
            <div
              ref={stageRef}
              className={`relative inline-block w-full select-none overflow-hidden rounded border border-ink-800 ${
                mode === "inpaint" ? "cursor-crosshair" : ""
              }`}
              style={{ touchAction: "none" }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => {
                startRef.current = null;
                setDrag(null);
              }}
              data-retouch-rect={rect ? JSON.stringify(rect) : ""}
              data-retouch-stage
            >
              <img src={src} alt="当前画面" className="block w-full" draggable={false} />
              {mode === "inpaint" && shown && shown.w > 0 && shown.h > 0 ? (
                <div
                  className="pointer-events-none absolute border border-amber-400 bg-amber-400/20"
                  style={{
                    left: `${shown.x * 100}%`,
                    top: `${shown.y * 100}%`,
                    width: `${shown.w * 100}%`,
                    height: `${shown.h * 100}%`,
                  }}
                />
              ) : null}
            </div>

            {mode === "inpaint" ? (
              <p className="text-micro leading-4 text-ink-400" data-retouch-rect-text>
                {rect
                  ? rectLabel(rect)
                  : "尚未框选：在图上按住拖出要改的区域（至少占画面 2% × 2%）"}
              </p>
            ) : null}

            {/* 姿态参考选择器：本镜候选 / 角色定妆图 / 外部姿态图 */}
            <div className="space-y-1.5" data-retouch-pose data-retouch-pose-value={poseRef}>
              <div className="flex items-center justify-between gap-1">
                <span className="text-micro text-ink-400">
                  {isPosing ? "姿态参考图（必选）" : "姿态参考图（可选：选了就按它摆姿势）"}
                </span>
                {refLoading || importing ? (
                  <Loader2 size={11} className="animate-spin text-ink-500" data-retouch-pose-loading />
                ) : null}
              </div>

              {/* 已选姿态参考图 */}
              {poseRef ? (
                <div
                  className="flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-1"
                  data-retouch-pose-current={poseRef}
                >
                  <img src={assetUrl(poseRef)} alt="" className="h-10 w-8 shrink-0 rounded object-cover" />
                  <span
                    className="min-w-0 flex-1 truncate text-micro text-ink-100"
                    title={poseMeta?.label || poseRef}
                    data-retouch-pose-label
                  >
                    {poseMeta?.label || String(poseRef).split(/[\\/]/).pop()}
                  </span>
                  <button
                    type="button"
                    className="shrink-0 rounded px-1 text-micro text-ink-400 hover:text-ink-100 disabled:opacity-40"
                    disabled={busy || importing}
                    onClick={clearPose}
                    data-retouch-pose-clear
                  >
                    清除
                  </button>
                </div>
              ) : (
                <p
                  className="rounded border border-dashed border-ink-800 px-1.5 py-1 text-micro leading-4 text-ink-500"
                  data-retouch-pose-empty
                >
                  {isPosing ? "尚未选择姿态参考图：从下面选一张" : "尚未选择：不选则只按选区重绘"}
                </p>
              )}

              {/* 来源分组：候选 / 定妆 / 外部 */}
              <div className="grid grid-cols-3 gap-1" role="tablist" aria-label="姿态参考图来源">
                {refGroups.map((g) => {
                  const on = refGroup === g.key;
                  return (
                    <button
                      key={g.key}
                      type="button"
                      role="tab"
                      aria-selected={on}
                      title={g.label}
                      className={`truncate rounded border px-1 py-0.5 text-micro ${
                        on
                          ? "border-amber-400/60 bg-amber-400/10 text-amber-100"
                          : "border-ink-800 bg-ink-950/40 text-ink-400 hover:text-ink-200"
                      }`}
                      onClick={() => {
                        setRefGroup(g.key);
                        setErr("");
                      }}
                      data-retouch-pose-group={g.key}
                      data-retouch-pose-count={g.items.length}
                    >
                      {g.short} {g.items.length}
                    </button>
                  );
                })}
              </div>

              {/* 当前分组的缩略图候选 */}
              {activeGroup.items.length === 0 ? (
                <p
                  className="rounded border border-ink-800 bg-ink-950/40 px-1.5 py-1 text-micro leading-4 text-ink-500"
                  data-retouch-pose-empty-group={activeGroup.key}
                >
                  {activeGroup.empty}
                </p>
              ) : (
                <div
                  className="grid max-h-44 grid-cols-2 gap-1 overflow-y-auto pr-0.5"
                  data-retouch-pose-grid={activeGroup.key}
                >
                  {activeGroup.items.map((it) => {
                    const on = isPicked(it);
                    return (
                      <button
                        key={`${it.group}:${it.path}`}
                        type="button"
                        disabled={busy || importing}
                        title={`${it.label}${it.needs_import ? "（选中后会复制到工程素材）" : ""}`}
                        className={`group relative overflow-hidden rounded border text-left disabled:opacity-50 ${
                          on
                            ? "border-emerald-400 ring-1 ring-emerald-400/60"
                            : "border-ink-800 hover:border-ink-600"
                        }`}
                        onClick={() => void choosePose(it)}
                        data-pose-ref-item={it.path}
                        data-pose-ref-kind={it.kind}
                        data-pose-ref-group-item={it.group}
                        data-pose-ref-selected={on ? "1" : "0"}
                        data-pose-ref-needs-import={it.needs_import ? "1" : "0"}
                      >
                        <img
                          src={assetUrl(it.path)}
                          alt={it.label}
                          className="block h-16 w-full object-cover"
                          draggable={false}
                        />
                        {on ? (
                          <span className="absolute right-0.5 top-0.5 rounded bg-emerald-500 p-0.5 text-ink-950">
                            <Check size={10} />
                          </span>
                        ) : null}
                        {it.needs_import ? (
                          <span
                            className="absolute left-0.5 top-0.5 rounded bg-amber-500/90 px-0.5 text-[9px] leading-3 text-ink-950"
                            title="这张图在工程素材目录外：选中时会先复制进工程素材"
                          >
                            导入
                          </span>
                        ) : null}
                        <span className="block truncate px-1 py-0.5 text-[10px] leading-3 text-ink-300">
                          {poseRefTileLabel(it)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 外部姿态图：从电脑选图导入工程素材 */}
              {refGroup === "external" ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={busy || importing || !isTauri()}
                  onClick={() => void pickExternalPose()}
                  data-retouch-pose-pick
                  title="从电脑里选一张图片（PNG/JPG/WebP，≤30MB），复制到工程外部姿态图后直接当姿态参考"
                >
                  {importing ? <Loader2 size={12} className="animate-spin" /> : <ImageIcon size={12} />} 选取外部图片…
                </Button>
              ) : null}
            </div>

            <label className="block space-y-1">
              <span className="text-micro text-ink-400">
                {mode === "pose" ? "额外要求（可留空）" : "要改什么（必填）"}
              </span>
              <textarea
                id="shot-retouch-instruction"
                className="min-h-[52px] w-full rounded border border-ink-800 bg-ink-950/60 px-2 py-1.5 text-micro leading-4 text-ink-100"
                rows={2}
                maxLength={MAX_EDIT_INSTRUCTION}
                placeholder={
                  mode === "pose" ? "例如：右手抬起，身体略微侧向左边" : "例如：把外套换成黑色皮夹克、把右手放下"
                }
                value={instruction}
                disabled={busy}
                onChange={(e) => setInstruction(e.target.value)}
                data-retouch-instruction
              />
              <span className="block text-right text-micro tabular-nums text-ink-500">
                {instruction.trim().length}/{MAX_EDIT_INSTRUCTION}
              </span>
            </label>

            <Button
              size="sm"
              variant="primary"
              className="w-full"
              disabled={busy || importing || !isTauri()}
              onClick={() => void submit()}
              data-retouch-submit
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}{" "}
              {busy ? (isPosing ? "姿态重绘中…" : "重绘中…") : mode === "inpaint" ? "重绘选区" : "按姿态重绘"}
            </Button>

            {err ? (
              <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-micro leading-5 text-amber-200" data-retouch-err>
                {err}
              </p>
            ) : null}

            {result ? (
              <div
                className="space-y-1.5 rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-1.5 text-micro leading-5 text-emerald-200"
                data-retouch-result={result.asset_id}
                data-retouch-result-mode={result.mask_mode}
              >
                <p className="flex items-center gap-1">
                  <Check size={12} /> {result.note}（新候选，未覆盖当前画面）
                </p>
                {result.draft ? <p className="text-amber-200">{result.draft}：仍不进合成，补齐参考后重出</p> : null}
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void adoptResult()}
                  data-retouch-adopt
                >
                  采用为当前画面
                </Button>
              </div>
            ) : null}
          </div>
        )
      ) : null}
    </div>
  );
}
