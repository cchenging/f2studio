/**
 * NF-02 镜头一致性看板（PRD 7.4，最小可用版）：同一角色全部出图按角色分组缩略一屏呈现，
 * 用确定性规则算出与角色参考锚点（adopted=1）的差异项并高亮，支持一键重出该镜。
 * 纯本地计算，挂载在合成页；不调用图像模型之外的外部服务。
 */
import { useCallback, useEffect, useState } from "react";
import { Image as ImageIcon, RefreshCw, ShieldAlert } from "lucide-react";
import { api } from "../../../lib/api";
import { Badge, Button, Card, SectionTitle } from "../../../components/ui";
import {
  boardCounts,
  boardSummary,
  differenceTags,
  isHighlighted,
  canRegenerate,
  type ConsistencyBoard,
  type ConsistencyCharacter,
  type ConsistencyRow,
} from "../../../lib/consistencyBoard";

const STATE_STYLE: Record<string, { badge: string; ring: string; text: string }> = {
  drift: { badge: "warn", ring: "ring-1 ring-[var(--color-signal-warn)]", text: "text-[var(--color-signal-warn)]" },
  ok: { badge: "ok", ring: "", text: "text-[var(--color-signal-ok)]" },
  info: { badge: "info", ring: "", text: "text-ink-400" },
};

export function ConsistencyBoardCard({ projectId, episodeId }: { projectId: string; episodeId?: string }) {
  const [chars, setChars] = useState<ConsistencyCharacter[]>([]);
  const [active, setActive] = useState<string>("");
  const [board, setBoard] = useState<ConsistencyBoard | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [regenShot, setRegenShot] = useState<string>("");

  const loadChars = useCallback(async () => {
    try {
      const r = await api.consistencyBoardCharacters(projectId || "");
      setChars(r.characters ?? []);
      setErr("");
      if (!active && r.characters?.length) setActive(r.characters[0].character_id);
    } catch (e) {
      setErr(`看板角色加载失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, [projectId, active]);

  const loadBoard = useCallback(async (cid: string) => {
    if (!cid) return;
    setBusy(true);
    try {
      const b = await api.consistencyBoard(cid);
      setBoard(b);
      setErr("");
    } catch (e) {
      setBoard(null);
      setErr(`一致性看板加载失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void loadChars();
  }, [loadChars]);

  useEffect(() => {
    if (active) void loadBoard(active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const regen = async (row: ConsistencyRow) => {
    if (!canRegenerate(row)) return;
    setRegenShot(row.shot_id);
    setMsg("");
    try {
      // adopt=true：显式单镜重出 → 覆盖当前画面（与单镜出图同一命令）
      await api.imageGenerate(row.shot_id, undefined, undefined, undefined, true);
      setMsg(`第 ${row.index_no} 镜已重出`);
      if (active) await loadBoard(active);
    } catch (e) {
      setMsg(`重出失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setRegenShot("");
    }
  };

  const counts = board ? boardCounts(board.rows) : null;

  return (
    <Card className="space-y-3 rounded-card p-4">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle
          extra={
            <span className="flex items-center gap-1.5">
              <ShieldAlert size={14} /> 镜头一致性看板 · 按角色分组 · 差异高亮
            </span>
          }
        />
        <div className="flex items-center gap-2">
          <Badge tone="info">只读 + 确定性规则</Badge>
          <Button size="sm" variant="outline" disabled={busy || !active} onClick={() => void loadBoard(active)}>
            {busy ? <RefreshCw size={12} className="animate-spin" /> : <RefreshCw size={12} />} 刷新看板
          </Button>
        </div>
      </div>

      {err ? <div className="text-micro text-ink-400">{err}</div> : null}

      {chars.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {chars.map((c) => (
            <button
              key={c.character_id}
              type="button"
              onClick={() => setActive(c.character_id)}
              className={`rounded-tag border px-1.5 py-0.5 text-micro ${
                active === c.character_id
                  ? "border-ink-500 bg-ink-800 text-ink-100"
                  : "border-ink-800 text-ink-400 hover:text-ink-200"
              }`}
            >
              {c.name || c.character_id} · {c.shot_count}
            </button>
          ))}
        </div>
      ) : (
        <div className="text-micro text-ink-500">本项目暂无“有镜头的角色”，先给镜头绑定角色后再看看板。</div>
      )}

      {!err && board && counts ? (
        <>
          <div className="text-micro text-ink-500">
            {boardSummary(board)} · 参考锚点：{board.has_reference ? "已就绪" : "缺失"} · 锚点文本：{board.anchor_text || "—"}
          </div>

          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
            {board.rows.map((row) => (
              <ShotCard
                key={row.shot_id}
                row={row}
                busy={regenShot === row.shot_id}
                onRegen={() => void regen(row)}
              />
            ))}
          </div>

          {board.rows.length === 0 ? (
            <div className="text-micro text-ink-500">该角色暂无镜头。</div>
          ) : null}
          {msg ? <div className="text-micro text-ink-400">{msg}</div> : null}
          <div className="text-micro text-ink-500">{board.note}</div>
          {episodeId ? <div className="text-micro text-ink-600">当前剧集：{episodeId}</div> : null}
        </>
      ) : null}

      {!err && active && !board ? <div className="text-micro text-ink-400">正在加载该角色的出图看板…</div> : null}
    </Card>
  );
}

function ShotCard({ row, busy, onRegen }: { row: ConsistencyRow; busy: boolean; onRegen: () => void }) {
  const st = STATE_STYLE[row.state] ?? STATE_STYLE.info;
  const tags = differenceTags(row);
  const hi = isHighlighted(row);
  return (
    <div
      className={`overflow-hidden rounded-ctl border border-ink-800 bg-ink-900/60 ${hi ? st.ring : ""}`}
      title={row.differences.map((d) => `${d.label}：${d.evidence}`).join("\n")}
    >
      <div className="flex items-center justify-between gap-1 px-1.5 py-1">
        <span className={`text-micro tabular-nums ${st.text}`}>#{row.index_no}</span>
        <Badge tone={st.badge as "warn" | "ok" | "info"}>{row.state === "drift" ? "需复核" : row.state === "ok" ? "一致" : "提示"}</Badge>
      </div>
      <div className="relative flex aspect-video items-center justify-center bg-ink-950/60">
        {row.thumb ? (
          <img
            src={row.thumb}
            alt={`第 ${row.index_no} 镜`}
            className="h-full w-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="flex flex-col items-center gap-1 text-ink-600">
            <ImageIcon size={18} />
            <span className="text-micro">无缩略图</span>
          </div>
        )}
        {row.draft ? (
          <span className="absolute right-1 top-1 rounded-tag bg-black/60 px-1 text-micro text-[var(--color-signal-warn)]">草案</span>
        ) : null}
      </div>
      <div className="space-y-1 px-1.5 py-1">
        {tags.length ? (
          <div className="flex flex-wrap gap-1">
            {tags.map((t, i) => (
              <span key={`${t}-${i}`} className={`rounded-tag px-1 text-micro ${st.text}`}>
                {t}
              </span>
            ))}
          </div>
        ) : (
          <div className="text-micro text-ink-600">与参考锚点一致</div>
        )}
        <div className="flex items-center justify-between gap-1">
          <span className="text-micro text-ink-500">{row.can_compose ? "可进合成" : "未就绪"}</span>
          <Button size="sm" variant="outline" disabled={busy || !canRegenerate(row)} onClick={onRegen}>
            {busy ? <RefreshCw size={11} className="animate-spin" /> : null} 重出此镜
          </Button>
        </div>
      </div>
    </div>
  );
}
