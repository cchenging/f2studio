/**
 * G-31 跨项目资产沉淀卡片：统一清单的本地查看 / 筛选 / 新增 / 删除。
 * 纯本地 JSON 清单，不调外部模型、不新增依赖；沿用设置页既有的卡片风格。
 */
import { useCallback, useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, Card } from "../../../components/ui";
import { api, isTauri } from "../../../lib/api";
import {
  CROSS_ASSET_KINDS,
  crossAssetExcerpt,
  crossAssetSummary,
  filterCrossAssets,
  kindLabel,
  validateCrossAsset,
  type CrossAssetItem,
  type CrossAssetListResult,
} from "../../../lib/crossAssets";

export function CrossAssetCard() {
  const [data, setData] = useState<CrossAssetListResult | null>(null);
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(false);
  const [form, setForm] = useState({ kind: "prompt_template", name: "", body: "", source_project: "个人沉淀", tags: "" });

  const load = useCallback(async () => {
    if (!isTauri()) return;
    try {
      setData(await api.crossAssetList("all", ""));
    } catch (e) {
      setMsg(`读取失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    const check = validateCrossAsset({
      ...form,
      tags: form.tags.split(/[,，\s]+/).filter(Boolean),
    });
    if (!check.ok) {
      setMsg(check.error);
      return;
    }
    setBusy(true);
    setMsg("");
    try {
      const r = await api.crossAssetUpsert(check.item);
      setMsg(r.updated ? "已更新同 id 资产" : `已沉淀「${r.item.name}」`);
      setDraft(false);
      setForm({ kind: "prompt_template", name: "", body: "", source_project: "个人沉淀", tags: "" });
      await load();
    } catch (e) {
      setMsg(`保存失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    setMsg("");
    try {
      await api.crossAssetDelete(id);
      setMsg("已从清单移除（不影响原项目文件）");
      await load();
    } catch (e) {
      setMsg(`移除失败：${String(e instanceof Error ? e.message : e)}`);
    } finally {
      setBusy(false);
    }
  };

  const all = data?.items ?? [];
  const shown = filterCrossAssets(all, kind, query);

  return (
    <Card className="space-y-3 rounded-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-medium text-ink-200">跨项目资产沉淀</span>
        <Button size="sm" variant="outline" disabled={!isTauri() || busy} onClick={() => setDraft((v) => !v)}>
          <Plus size={13} strokeWidth={1.5} /> {draft ? "收起" : "沉淀当前资产"}
        </Button>
        {data ? <span className="text-micro text-ink-500">{crossAssetSummary(data.counts)}</span> : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {[{ key: "all", label: "全部" }, ...CROSS_ASSET_KINDS].map((x) => (
          <button
            key={x.key}
            type="button"
            onClick={() => setKind(x.key)}
            className={`f2-focus rounded-tag border px-2 py-1 text-micro transition-colors ${
              kind === x.key ? "border-ink-500 bg-ink-800 text-ink-100" : "border-ink-700 text-ink-400 hover:text-ink-200"
            }`}
          >
            {x.label}
          </button>
        ))}
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜名称 / 内容 / 来源"
          className="h-7 min-w-[160px] flex-1 rounded-tag border border-ink-700 bg-ink-900 px-2 text-micro text-ink-200 placeholder:text-ink-500"
        />
      </div>

      {draft ? (
        <div className="space-y-2 rounded-ctl bg-ink-900/60 p-3">
          <div className="flex flex-wrap gap-2">
            <select
              value={form.kind}
              onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}
              className="h-7 rounded-tag border border-ink-700 bg-ink-900 px-2 text-micro text-ink-200"
            >
              {CROSS_ASSET_KINDS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
            </select>
            <input
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="资产名称"
              className="h-7 min-w-[140px] flex-1 rounded-tag border border-ink-700 bg-ink-900 px-2 text-micro text-ink-200"
            />
            <input
              value={form.tags}
              onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))}
              placeholder="标签（逗号分隔）"
              className="h-7 min-w-[140px] flex-1 rounded-tag border border-ink-700 bg-ink-900 px-2 text-micro text-ink-200"
            />
          </div>
          <textarea
            value={form.body}
            onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
            placeholder="可复用的提示词 / 镜头套路 / 配色 JSON / 字体栈"
            rows={3}
            className="w-full rounded-tag border border-ink-700 bg-ink-900 p-2 text-micro text-ink-200"
          />
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void save()}>保存到本地清单</Button>
            <span className="text-micro text-ink-500">不调外部模型；清单落在数据目录，可跨项目复用</span>
          </div>
        </div>
      ) : null}

      <div className="max-h-60 space-y-1 overflow-y-auto">
        {shown.map((it) => (
          <div key={it.id} className="flex items-start gap-2 rounded-tag border border-ink-800 px-2 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-micro text-ink-100">{it.name}</span>
                <span className="rounded-tag bg-ink-800 px-1.5 py-0.5 text-micro text-ink-400">{kindLabel(it.kind)}</span>
                <span className="text-micro text-ink-500">{it.source_project}</span>
              </div>
              <p className="truncate text-micro text-ink-400" title={it.body}>{crossAssetExcerpt(it.body)}</p>
            </div>
            <button
              type="button"
              disabled={!isTauri() || busy}
              onClick={() => void remove(it.id)}
              title="从清单移除（不影响原项目文件）"
              aria-label={`移除 ${it.name}`}
              className="f2-focus grid h-6 w-6 shrink-0 place-items-center rounded-tag text-ink-500 hover:bg-ink-800 hover:text-red-400 disabled:opacity-40"
            >
              <Trash2 size={13} strokeWidth={1.5} />
            </button>
          </div>
        ))}
        {!shown.length ? <p className="text-micro text-ink-500">没有匹配的资产，可点「沉淀当前资产」添加。</p> : null}
      </div>

      {msg ? <p className="text-micro text-ink-400">{msg}</p> : null}
      <FoldNoteLocal />
    </Card>
  );
}

function FoldNoteLocal() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen((v) => !v)} className="text-micro text-ink-500 hover:text-ink-300">
        {open ? "收起说明" : "清单来源与边界"}
      </button>
      {open ? (
        <p className="mt-1 text-micro leading-5 text-ink-500">
          种子资产抽自 F2Studio、UniDownloader、_skillrepos/drama-skills-2、_refs/aid-studio-src 的真实提示词、镜头枚举、配色与字体定义；
          仅读写数据目录下的 cross_project_assets.json，不改原项目文件、不调外部模型、不带参考图或成片路径。
        </p>
      ) : null}
    </div>
  );
}
