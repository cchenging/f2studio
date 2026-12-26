import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type Row } from "../../lib/api";
import { assetState, countNeedingAnchor, planGenerate, type AssetState } from "../../lib/assetState";
import { avgSecByKind, runningJobFor, useJobFeed, useNow } from "../../lib/jobctx";
import type { FilterOption } from "../AssetToolbar";
import { TITLE, VIDEO_TAGS, errText, focusOn, type LiteKind, type LiteRow } from "./shared";

/** 角色与场景页的列表数据层：读表、关键词与筛选、出图计划、派生计数。 */
export function useLiteList({ kind, projectId }: { kind: LiteKind; projectId: string }) {
  const [rows, setRows] = useState<LiteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const [keyword, setKeyword] = useState("");
  const [filter, setFilter] = useState("all");

  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState("");
  const [note, setNote] = useState("");

  const jobs = useJobFeed(5000, kind !== "video");
  const anyRunning = jobs.some((r) => String(r.status ?? "") === "running");
  const now = useNow(anyRunning);
  const avgSec = useMemo(() => avgSecByKind(jobs), [jobs]);
  const runOf = (id: string) => runningJobFor(jobs, { assetId: id, kinds: ["image"] });

  const canGen = kind !== "video";
  const meta = TITLE[kind];

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (kind === "video") {
        const list = await api.mediaList("video");
        setRows(
          (list ?? []).map((m) => {
            const path = String(m.path ?? "").trim();
            const text = String(m.note ?? "");
            const tags = String(m.tags ?? "").trim();
            return {
              id: String(m.id),
              name: String(m.name ?? "未命名视频"),
              sub: text.slice(0, 40),
              img: undefined,
              ready: !!path,
              desc: text,
              prompt: "",
              promptReady: false,
              anchorReady: true,
              photoCount: 0,
              missing: [],
              noImg: !path,
              noPrompt: false,
              unhandled: !tags,
              videoPath: path,
              tags,
              durationSec: Number(m.duration_sec ?? 0),
            };
          }),
        );
      } else {
        const raw = await api.assetList<Row & Record<string, unknown>>(kind, projectId);
      // 软删的资产不再出现在列表与绑定候选中（与 shot 的 deleted_at 同口径）
      const list = (raw ?? []).filter(
        (r) => !String((r as { deleted_at?: string }).deleted_at ?? "").trim(),
      );
        setRows(
          (list ?? []).map((r) => {
            const adopted = String(r.adopted_path ?? "").trim();
            const desc = kind === "location" ? String(r.atmosphere ?? "") : String(r.func_desc ?? "");
            const prompt = String(r.sheet_prompt ?? "").trim();
            const promptReady = Boolean(r.prompt_ready) || !!prompt;
            // 提示词判定走单一函数（与角色与场景抽屉同一口径）
            const anchorReady = assetState({ sheet_prompt: String(r.sheet_prompt ?? ""), appearance: String(r.appearance ?? "") }).anchorReady;
            const missing = Array.isArray(r.missing) ? (r.missing as string[]) : [];
            return {
              id: String(r.id),
              name: String(r.name ?? "未命名"),
              sub: desc.slice(0, 40),
              img: adopted || undefined,
              ready: !!adopted,
              desc,
              prompt,
              promptReady,
              anchorReady,
              photoCount: Number(r.photo_count ?? 0),
              missing,
              noImg: !adopted,
              noPrompt: !promptReady,
              unhandled: missing.length > 0,
              tags: "",
              durationSec: 0,
            };
          }),
        );
      }
      setErr("");
    } catch (e) {
      setErr(errText(e, 120));
    } finally {
      setLoading(false);
    }
  }, [kind, projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  /* 切子页时把焦点交出去，侧栏不会还挂着上一个子页选中的人 */
  useEffect(() => {
    focusOn(kind, null);
  }, [kind]);

  const noImgCount = rows.filter((r) => r.noImg).length;

  /** 单条三态：提示词已填 / 提示词缺·有设定 / 全缺（与角色与场景抽屉同一个判定） */
  const rowState = (r: LiteRow): AssetState => (r.anchorReady ? "anchor" : r.promptReady ? "appearanceOnly" : "none");
  /** 只带提示词信息的视图：两个判定函数只认 anchorReady 所需的字段 */
  const anchorRows = rows.map((r) => ({ anchorReady: r.anchorReady }));
  const anchorMissingN = kind === "video" ? 0 : countNeedingAnchor(anchorRows);
  /** 出图计划：有缺图且缺提示词 → 两段式；提示词齐 → 直接出图 */
  const genPlan = planGenerate(
    rows.map((r) => ({ id: r.id, anchorReady: r.anchorReady })),
    rows.filter((r) => r.noImg).map((r) => r.id),
  );
  const genMode = canGen ? genPlan.mode : "none";

  const filters = useMemo<FilterOption[]>(() => {
    if (kind === "video") {
      const has = (key: string) => rows.filter((r) => r.tags.split(/[,，\s]+/).includes(key)).length;
      return [
        { key: "all", label: "全部条目" },
        { key: "untagged", label: `未归类 ${rows.filter((r) => !r.tags.trim()).length}` },
        ...VIDEO_TAGS.map((t) => ({ key: t.key, label: `${t.label} ${has(t.key)}` })),
      ];
    }
    return [
      { key: "all", label: "全部条目" },
      { key: "noimg", label: `无图 ${noImgCount}` },
      { key: "noprompt", label: `无提示词 ${rows.filter((r) => r.noPrompt).length}` },
      { key: "unhandled", label: `未处理 ${rows.filter((r) => r.unhandled).length}` },
    ];
  }, [rows, kind, noImgCount]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return rows.filter((r) => {
      if (kw && !`${r.name} ${r.desc}`.toLowerCase().includes(kw)) return false;
      if (filter === "all") return true;
      if (kind === "video") {
        if (filter === "untagged") return !r.tags.trim();
        return r.tags.split(/[,，\s]+/).includes(filter);
      }
      if (filter === "noimg") return r.noImg;
      if (filter === "noprompt") return r.noPrompt;
      if (filter === "unhandled") return r.unhandled;
      return true;
    });
  }, [rows, keyword, filter, kind]);

  return {
    rows, setRows, loading, err, setErr,
    keyword, setKeyword, filter, setFilter,
    busy, setBusy, prog, setProg, note, setNote,
    jobs, now, avgSec, runOf, canGen, meta, load,
    noImgCount, rowState, anchorRows, anchorMissingN, genPlan, genMode, filters, filtered,
  };
}
