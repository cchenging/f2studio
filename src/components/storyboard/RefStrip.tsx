/**
 * RefStrip：这一镜**实际送进模型**的参考图。
 *
 * 数据来自后端 `shot_video_refs`，与 `video_generate` 的取材同源——
 * 界面看到的张数与顺序，就是真实请求里的张数与顺序，不会出现「写个参考」却查无实据。
 * 绿描边 = 已送入；虚线半透明 = 有图但未采用；无任何参考 → 灰标「纯文字」。
 */
import { useEffect, useState } from "react";
import { Box, ImageIcon, Loader2, User } from "lucide-react";
import { api, assetUrl } from "../../lib/api";
import { Lightbox, type LightboxItem } from "../ui";
import { cn } from "../../lib/utils";

type RefItem = { path: string; kind: "cast" | "scene" | "prop"; label: string; order: number; used: boolean };
type Payload = {
  mode: string;
  channel: string;
  model: string;
  ref_supported: boolean;
  limit: number;
  used: number;
  refs: RefItem[];
};

export function RefStrip({ shotId }: { shotId: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState("");
  const [zoom, setZoom] = useState<{ items: LightboxItem[]; index: number } | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setErr("");
    if (!shotId) return;
    void api
      .shotVideoRefs(shotId)
      .then((r) => {
        if (alive) setData(r as Payload);
      })
      .catch((e) => {
        if (alive) setErr(String(e));
      });
    return () => {
      alive = false;
    };
  }, [shotId]);

  if (err) return null;
  if (!data) {
    return (
      <span className="flex items-center gap-1.5 text-micro text-ink-500">
        <Loader2 size={11} className="animate-spin" /> 正在核对参考…
      </span>
    );
  }

  const used = data.refs.filter((r) => r.used);
  const rest = data.refs.filter((r) => !r.used);
  const items: LightboxItem[] = used.map((r) => ({
    src: assetUrl(r.path),
    caption: `${r.label}（第 ${r.order} 顺位）`,
  }));
  // 已送入的优先展示，最多 4 张；再用未采用的补齐
  const cells = [...used.slice(0, 4).map((r) => ({ r, used: true })), ...rest.slice(0, 2).map((r) => ({ r, used: false }))];
  /** 来源分组：本镜画面（静帧）与角色与场景（角色三视图拼图 / 场景）分开讲，避免"要重新生成"的错觉 */
  const groupOf = (k: string) =>
    k === "scene" ? "资产·场景" : k === "prop" ? "资产·道具" : "资产·角色";

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {cells.length === 0 ? <span className="text-micro text-ink-500">本镜还没有可用参考</span> : null}
        {cells.map(({ r, used: isUsed }) => {
          const idx = used.findIndex((u) => u.path === r.path);
          return (
            <button
              key={r.path}
              type="button"
              onClick={() => {
                if (idx >= 0) setZoom({ items, index: idx });
              }}
              title={`${groupOf(r.kind)}｜${r.label}${isUsed ? ` · 第 ${r.order} 顺位，已送入模型` : " · 未采用，不会送入模型"}`}
              className={cn(
                "relative h-11 w-11 shrink-0 overflow-hidden rounded",
                isUsed
                  ? "border border-emerald-900/70 hover:border-emerald-500/70"
                  : "border border-dashed border-ink-700 opacity-50",
              )}
            >
              <img src={assetUrl(r.path)} alt="" className="h-full w-full object-cover" loading="lazy" />
              <span className="absolute inset-y-0 left-0 flex items-center bg-ink-950/70 px-0.5">
                {r.kind === "prop" ? (
                  <Box size={9} className="text-ink-300" />
                ) : r.kind === "scene" ? (
                  <ImageIcon size={9} className="text-ink-300" />
                ) : (
                  <User size={9} className="text-ink-300" />
                )}
              </span>
            </button>
          );
        })}

        {data.used > 0 ? (
          <span
            className="rounded border border-emerald-900/60 px-1.5 py-0.5 text-micro tabular-nums text-emerald-400/90"
            title={`通道：${data.channel} · 模型：${data.model} · 上限 ${data.limit} 张`}
          >
            参考 {data.used} 张 · 已用
          </span>
        ) : (
          <span
            className="rounded border border-ink-700 px-1.5 py-0.5 text-micro text-ink-400"
            title="没有参考图时只能靠提示词，同一角色跨镜容易漂：先给角色采用参考图，或给本镜出静帧"
          >
            纯文字
          </span>
        )}

        {used.length > 0 ? (
          <span className="text-micro text-ink-500" title="角色三视图已拼成一张，与场景图一起来自角色与场景">
            （来自角色与场景）
          </span>
        ) : null}
        {rest.length > 1 ? <span className="text-micro text-ink-600">另有 {rest.length - 1} 张未采用</span> : null}
      </div>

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