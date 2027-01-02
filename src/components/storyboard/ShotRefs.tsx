/**
 * ShotRefs：「已配参考」——这一镜要送进模型的参考图，能自己增 / 删 / 改（2026-12-27）。
 *
 * - 手动配置：shot.video_refs（JSON 数组 [{path,kind,label}]），非空即手动清单；
 * - 未手动配置：按 shot_video_refs 自动推导（角色/场景/道具资产）——与真实请求同源；
 * - 所有可选项都来自「角色与场景」的资产参考图，不从本地随便抓图。
 */
import { useEffect, useMemo, useState } from "react";
import { Box, Check, ImageIcon, Loader2, Plus, RotateCcw, User, X } from "lucide-react";
import { api, assetUrl, type Shot } from "../../lib/api";
import { useSelectionTick } from "../../lib/modelSelector";
import { useApp } from "../../store";
import { Button, Lightbox, Modal, type LightboxItem } from "../ui";
import { cn } from "../../lib/utils";

type Kind = "cast" | "scene" | "prop";
type RefItem = { path: string; kind: Kind; label: string; order: number; used: boolean };
type Payload = {
  refs: RefItem[];
  used: number;
  configured?: number;
  limit: number;
  channel: string;
  model: string;
  ref_supported?: boolean;
  deprecated?: boolean;
  note?: string;
};
type PickedRef = { path: string; kind: Kind; label: string };
type Candidate = PickedRef & { group: string };
type AssetRow = { id: string; name?: string; adopted_path?: string; casting_ref?: string };

const GROUP_OF: Record<Kind, string> = { cast: "角色", scene: "场景", prop: "道具" };

function kindOf(v: unknown): Kind {
  return v === "scene" || v === "prop" ? v : "cast";
}

function parseManual(raw: unknown): PickedRef[] | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  try {
    const arr = JSON.parse(text);
    if (!Array.isArray(arr)) return null;
    return arr
      .map((it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        return {
          path: String(o.path ?? "").trim(),
          kind: kindOf(o.kind),
          label: String(o.label ?? "参考"),
        };
      })
      .filter((x) => x.path);
  } catch {
    return null;
  }
}

function KindIcon({ kind }: { kind: Kind }) {
  if (kind === "prop") return <Box size={9} className="text-ink-300" />;
  if (kind === "scene") return <ImageIcon size={9} className="text-ink-300" />;
  return <User size={9} className="text-ink-300" />;
}

export function ShotRefs({ shot, onPatch }: { shot: Shot; onPatch: (patch: Partial<Shot>) => void }) {
  const app = useApp();
  const tick = useSelectionTick();
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState<{ items: LightboxItem[]; index: number } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [draft, setDraft] = useState<PickedRef[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [candBusy, setCandBusy] = useState(false);
  const [candErr, setCandErr] = useState("");

  const manualText = String(shot.video_refs ?? "").trim();
  const manualMode = manualText !== "";
  const manual = useMemo(() => parseManual(shot.video_refs), [shot.video_refs]);

  useEffect(() => {
    let alive = true;
    setErr("");
    if (!shot.id) return;
    void api
      .shotVideoRefs(String(shot.id))
      .then((r) => {
        if (alive) setData(r as unknown as Payload);
      })
      .catch((e) => {
        if (alive) setErr(String(e));
      });
    return () => {
      alive = false;
    };
  }, [shot.id, shot.video_refs, tick]);

  const effective: PickedRef[] = manualMode
    ? (manual ?? [])
    : (data?.refs ?? []).filter((r) => r.used).map((r) => ({ path: r.path, kind: r.kind, label: r.label }));

  const save = (list: PickedRef[]) => {
    setBusy(true);
    onPatch({ video_refs: JSON.stringify(list) });
    setBusy(false);
  };

  const openPicker = async () => {
    setPickerOpen(true);
    setDraft(effective);
    setCandErr("");
    setCandBusy(true);
    try {
      const pid = String(app.projectId ?? "");
      if (!pid) {
        setCandidates([]);
        return;
      }
      const [chars, locs, props] = await Promise.all([
        api.assetList<AssetRow>("character", pid),
        api.assetList<AssetRow>("location", pid),
        api.assetList<AssetRow>("prop", pid),
      ]);
      const toCand = (rows: AssetRow[], kind: Kind): Candidate[] =>
        rows
          .map((r) => ({
            path: String(r.adopted_path ?? r.casting_ref ?? "").trim(),
            kind,
            label: String(r.name ?? "").trim() || r.id,
            group: GROUP_OF[kind],
          }))
          .filter((c) => c.path !== "");
      setCandidates([...toCand(chars, "cast"), ...toCand(locs, "scene"), ...toCand(props, "prop")]);
    } catch (e) {
      setCandErr(String(e));
    } finally {
      setCandBusy(false);
    }
  };

  const inDraft = (path: string) => draft.some((d) => d.path === path);
  const toggle = (c: PickedRef) =>
    setDraft((cur) =>
      cur.some((d) => d.path === c.path)
        ? cur.filter((d) => d.path !== c.path)
        : cur.length >= 6
          ? cur
          : [...cur, { path: c.path, kind: c.kind, label: c.label }],
    );

  const groups = useMemo(() => {
    const seen = new Set<string>();
    const out: Candidate[] = [];
    for (const c of candidates) {
      if (seen.has(c.path)) continue;
      seen.add(c.path);
      out.push(c);
    }
    return out;
  }, [candidates]);

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {effective.length === 0 ? <span className="text-note text-ink-500">还没配参考（只用文字提示词）</span> : null}
          {effective.map((r, i) => (
            <span key={r.path} className="group relative inline-flex">
              <button
                type="button"
                onClick={() =>
                  setZoom({
                    items: effective.map((x) => ({ src: assetUrl(x.path), caption: `${GROUP_OF[x.kind]}｜${x.label}` })),
                    index: i,
                  })
                }
                title={`${GROUP_OF[r.kind]}｜${r.label} · 第 ${i + 1} 顺位`}
                className="relative h-11 w-11 shrink-0 overflow-hidden rounded border border-emerald-900/70 hover:border-emerald-500/70"
              >
                <img src={assetUrl(r.path)} alt="" className="h-full w-full object-cover" loading="lazy" />
                <span className="absolute inset-y-0 left-0 flex items-center bg-ink-950/70 px-0.5">
                  <KindIcon kind={r.kind} />
                </span>
                <span className="absolute bottom-0 right-0 rounded-tl bg-ink-950/80 px-0.5 text-micro tabular-nums text-ink-300">
                  {i + 1}
                </span>
              </button>
              <button
                type="button"
                className="absolute -right-1 -top-1 hidden h-4 w-4 items-center justify-center rounded-full bg-ink-800 text-ink-300 hover:bg-red-900 hover:text-red-200 group-hover:flex"
                title="移除这张参考"
                onClick={() => save(effective.filter((x) => x.path !== r.path))}
              >
                <X size={9} />
              </button>
            </span>
          ))}
          <Button variant="outline" className="h-7 px-1.5 text-note" onClick={() => void openPicker()} title="从角色 / 场景 / 道具的资产参考图里添加">
            <Plus size={11} /> 选参考
          </Button>
          {manualMode ? (
            <button
              type="button"
              onClick={() => onPatch({ video_refs: null })}
              className="f2-focus inline-flex items-center gap-1 rounded px-1 text-micro text-ink-500 hover:text-ink-200"
              title="清空手动配置，回到按角色/场景/道具自动推导"
            >
              <RotateCcw size={10} /> 恢复自动
            </button>
          ) : (
            <span className="text-micro text-ink-600" title="未手动配置时，按镜头绑定的角色/场景/道具自动取材">
              自动
            </span>
          )}
          {manualMode ? <span className="text-micro text-emerald-500/80">手动配置</span> : null}
        </div>
        {data?.note && (data.ref_supported === false || data.deprecated) ? (
          <span className="text-micro text-amber-400/90" data-f2-ref-cap-note="1">{data.note}</span>
        ) : null}
        {err ? <span className="text-micro text-red-400/80">{err}</span> : null}
        {!data && !manualMode && !err ? (
          <span className="flex items-center gap-1.5 text-micro text-ink-500">
            <Loader2 size={11} className="animate-spin" /> 正在核对参考…
          </span>
        ) : null}
      </div>

      <Modal
        open={pickerOpen}
        title="选参考图（来自角色 / 场景 / 道具的资产图）"
        size="lg"
        onClose={() => setPickerOpen(false)}
        footer={
          <div className="flex items-center gap-2">
            <span className="text-micro text-ink-500">已选 {draft.length} 张 · 最多 6 张会送进模型</span>
            <span className="flex-1" />
            <Button variant="ghost" onClick={() => setPickerOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => {
                save(draft.slice(0, 6));
                setPickerOpen(false);
              }}
            >
              保存（{Math.min(draft.length, 6)} 张）
            </Button>
          </div>
        }
      >
        {candBusy ? (
          <div className="flex items-center gap-2 py-6 text-note text-ink-400">
            <Loader2 size={14} className="animate-spin" /> 正在读取资产参考图…
          </div>
        ) : candErr ? (
          <div className="py-4 text-note text-red-400/80">{candErr}</div>
        ) : groups.length === 0 ? (
          <div className="py-4 text-note text-ink-500">还没有可用的资产参考图：先到「角色与场景」给角色/场景采用参考图。</div>
        ) : (
          <div className="space-y-3">
            {(["角色", "场景", "道具"] as const).map((g) => {
              const list = groups.filter((c) => c.group === g);
              if (list.length === 0) return null;
              return (
                <div key={g}>
                  <div className="mb-1 text-micro text-ink-500">{g}</div>
                  <div className="flex flex-wrap gap-2">
                    {list.map((c) => {
                      const on = inDraft(c.path);
                      return (
                        <button
                          key={c.path}
                          type="button"
                          onClick={() => toggle(c)}
                          className={cn(
                            "relative flex w-[104px] flex-col items-center gap-1 rounded border p-1.5 text-center",
                            on ? "border-emerald-600 bg-emerald-950/30" : "border-ink-800 bg-ink-950/40 hover:border-ink-600",
                          )}
                          title={c.label}
                        >
                          <img src={assetUrl(c.path)} alt="" className="h-16 w-full rounded object-cover" loading="lazy" />
                          <span className="w-full truncate text-micro text-ink-300">{c.label}</span>
                          {on ? (
                            <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-ink-950">
                              <Check size={10} />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      {zoom ? (
        <Lightbox
          items={zoom.items}
          index={zoom.index}
          onIndexChange={(n) => setZoom((z) => (z ? { ...z, index: n } : z))}
          onClose={() => setZoom(null)}
        />
      ) : null}
    </>
  );
}
