import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api, type Episode, type Project } from "../lib/api";
import { isPlaceholderTitle } from "../lib/plan";
import { useApp } from "../store";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, SectionTitle, Textarea } from "../components/ui";
import { fmtTime } from "../lib/utils";

const STAGES = ["选题", "设定", "分集大纲", "剧本正文", "分镜", "资产", "出图", "生视频", "合成"];

export function ProjectsView() {
  const { projects, projectId, setProjectId, reloadProjects, episodes, reloadEpisodes } = useApp();
  const [editing, setEditing] = useState<Partial<Project> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [epTitle, setEpTitle] = useState("");

  const current = projects.find((p) => p.id === projectId) ?? null;

  useEffect(() => {
    setEpTitle("");
  }, [projectId]);

  async function saveProject() {
    if (!editing) return;
    const title = String(editing.title ?? "").trim();
    if (!title) return;
    setBusy(true);
    setError("");
    try {
      const base: Partial<Project> = editing.id ? (projects.find((p) => p.id === editing.id) ?? {}) : {};
      // 新建时把整行字段一次写全：以前只写 title/logline/style_prompt/status，
      // 其余字段留 NULL，下游到处判空、选题/设定页还会被当成"没初始化"。
      const payload: Partial<Project> = {
        genre: "",
        platform: "",
        topic: "",
        world: "",
        topic_options: "[]",
        topic_pick: "",
        ...base,
        id: editing.id,
        title,
        logline: editing.logline ?? "",
        style_prompt: editing.style_prompt ?? "",
        status: editing.status ?? "draft",
      };
      const saved = await api.upsert<Project>("project", payload);
      await reloadProjects();
      if (!editing.id && saved) setProjectId(String(saved.id));
      setEditing(null);
    } catch (e) {
      // 以前这里只有 finally，保存失败完全静默，用户以为存上了
      setError(`保存项目失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  async function removeProject(p: Project) {
    if (!confirm(`删除项目「${String(p.title)}」？该操作会同时移除其下剧集与镜头数据。`)) return;
    setError("");
    try {
      // 后端 project 上的外键是 ON DELETE CASCADE，删项目会自动带走剧集/分镜，无需前端逐条删
      await api.remove("project", p.id);
      await reloadProjects();
    } catch (e) {
      setError(`删除项目失败：${String(e)}`);
    }
  }

  async function addEpisode() {
    if (!current) return;
    setError("");
    const nextIndex = episodes.length > 0 ? Math.max(...episodes.map((e) => Number(e.index_no) || 0)) + 1 : 1;
    const title = epTitle.trim() || `第${nextIndex}集`;
    // 建集校验：占位文本、同名、集号冲突都不许静默落库
    if (isPlaceholderTitle(title, nextIndex) && title !== `第${nextIndex}集`) {
      setError(`标题「${title}」像占位文本（含「标题/待定/≤」之类），请写真正的集名`);
      return;
    }
    if (episodes.some((e) => String(e.title ?? "").trim() === title)) {
      setError(`已存在同名剧集「${title}」，换个集名再建`);
      return;
    }
    if (!Number.isInteger(nextIndex) || nextIndex <= 0) {
      setError("集号必须是正整数");
      return;
    }
    if (episodes.some((e) => Number(e.index_no) === nextIndex)) {
      setError(`集号 ${nextIndex} 已被占用，请先检查现有剧集`);
      return;
    }
    try {
      await api.upsert<Episode>("episode", {
        id: undefined,
        project_id: current.id,
        index_no: nextIndex,
        title,
        outline: "",
        script: "",
        status: "draft",
      } as Partial<Episode>);
      setEpTitle("");
      await reloadEpisodes(current.id);
    } catch (e) {
      setError(`新增剧集失败：${String(e)}`);
    }
  }

  async function removeEpisode(ep: Episode) {
    if (!current) return;
    if (!confirm(`删除「第${Number(ep.index_no)}集 ${String(ep.title)}」？`)) return;
    setError("");
    try {
      await api.remove("episode", ep.id);
      await reloadEpisodes(current.id);
    } catch (e) {
      setError(`删除剧集失败：${String(e)}`);
    }
  }

  return (
    <div className="space-y-6">
      {error ? (
        <Card className="border-red-500/40 bg-red-500/5 p-3 text-[12.5px] text-red-300">
          {error}
          <button className="ml-2 text-ink-400 underline" onClick={() => setError("")}>
            知道了
          </button>
        </Card>
      ) : null}
      <div>
        <SectionTitle
          extra={
            <Button variant="primary" onClick={() => setEditing({ title: "", logline: "", style_prompt: "" })}>
              <Plus size={14} /> 新建项目
            </Button>
          }
        >
          项目
        </SectionTitle>

        {projects.length === 0 ? (
          <EmptyState
            title="还没有项目"
            desc="F2Studio 是漫剧生产流水线：一个项目对应一部作品，下辖多集剧集，每集走 选题→设定→分集大纲→剧本正文→分镜→资产→出图→生视频→合成 九个阶段。"
            action={
              <Button variant="primary" className="mt-2" onClick={() => setEditing({ title: "", logline: "", style_prompt: "" })}>
                <Plus size={14} /> 新建项目
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {projects.map((p) => {
              const on = p.id === projectId;
              return (
                <Card
                  key={p.id}
                  className={on ? "border-ember-500/60 bg-ink-850 p-3" : "p-3 transition-colors hover:border-ink-700"}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button className="min-w-0 text-left" onClick={() => setProjectId(p.id)}>
                      <div className="truncate text-[13px] font-semibold text-ink-100">{String(p.title)}</div>
                      <div className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-ink-500">
                        {String(p.logline ?? "") || "未填写梗概"}
                      </div>
                    </button>
                    <Badge tone={on ? "accent" : "neutral"}>{on ? "当前" : String(p.status ?? "draft")}</Badge>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between border-t border-ink-800 pt-2">
                    <span className="text-[11.5px] text-ink-400">创建 {fmtTime(p.created_at)}</span>
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>
                        编辑
                      </Button>
                      <Button size="sm" variant="ghost" className="text-red-400/80 hover:text-red-300" onClick={() => void removeProject(p)}>
                        <Trash2 size={13} />
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {current ? (
        <div>
          <SectionTitle extra={<span className="text-[12px] text-ink-500">共 {episodes.length} 集</span>}>剧集 · {String(current.title)}</SectionTitle>

          <Card className="mb-3 flex items-end gap-2 p-3">
            <div className="flex-1">
              <Field label="新增剧集标题">
                <Input value={epTitle} onChange={(e) => setEpTitle(e.target.value)} placeholder={`第${episodes.length + 1}集`} />
              </Field>
            </div>
            <Button variant="outline" onClick={() => void addEpisode()}>
              <Plus size={14} /> 添加
            </Button>
          </Card>

          {episodes.length === 0 ? (
            <EmptyState title="本作品还没有剧集" desc="先建一集，再进入「剧本」工作区写大纲与正文。" />
          ) : (
            <Card className="overflow-hidden">
              <table className="w-full text-[12.5px]">
                <thead className="bg-ink-850/80 text-[12px] uppercase tracking-wide text-ink-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">集号</th>
                    <th className="px-3 py-2 text-left font-medium">标题</th>
                    <th className="px-3 py-2 text-left font-medium">大纲</th>
                    <th className="px-3 py-2 text-left font-medium">状态</th>
                    <th className="px-3 py-2 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {episodes.map((ep) => (
                    <tr key={ep.id} className="border-t border-ink-800/80 hover:bg-ink-850/60">
                      <td className="px-3 py-2 font-mono text-ink-400">{String(Number(ep.index_no)).padStart(2, "0")}</td>
                      <td className="px-3 py-2 text-ink-100">{String(ep.title)}</td>
                      <td className="max-w-[420px] truncate px-3 py-2 text-ink-500">{String(ep.outline ?? "") || "—"}</td>
                      <td className="px-3 py-2">
                        <Badge tone="neutral">{String(ep.status ?? "draft")}</Badge>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button size="sm" variant="ghost" className="text-red-400/80 hover:text-red-300" onClick={() => void removeEpisode(ep)}>
                          <Trash2 size={13} />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      ) : null}

      <div>
        <SectionTitle>流水线</SectionTitle>
        <Card className="flex flex-wrap items-center gap-1.5 p-3">
          {STAGES.map((s, i) => (
            <div key={s} className="flex items-center gap-1.5">
              <span className="rounded border border-ink-700 bg-ink-850 px-2 py-1 text-[12px] text-ink-300">{s}</span>
              {i < STAGES.length - 1 ? <span className="text-ink-400">→</span> : null}
            </div>
          ))}
          <span className="ml-2 text-[12px] text-ink-400">下游改上游会打脏标记，不自动覆盖已有内容</span>
        </Card>
      </div>

      <Modal
        open={!!editing}
        title={editing?.id ? "编辑项目" : "新建项目"}
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void saveProject()}>
              {busy ? "保存中…" : "保存"}
            </Button>
          </>
        }
      >
        <Field label="作品名">
          <Input
            autoFocus
            value={String(editing?.title ?? "")}
            onChange={(e) => setEditing((s) => ({ ...(s ?? {}), title: e.target.value }))}
            placeholder="例如：修真界外卖员"
          />
        </Field>
        <Field label="一句话梗概">
          <Textarea
            rows={3}
            value={String(editing?.logline ?? "")}
            onChange={(e) => setEditing((s) => ({ ...(s ?? {}), logline: e.target.value }))}
            placeholder="主角送外卖误入修真界，靠准时送达打天下"
          />
        </Field>
        <Field label="全局画风提示词" hint="会作为默认前缀拼进所有出图提示词">
          <Textarea
            rows={3}
            value={String(editing?.style_prompt ?? "")}
            onChange={(e) => setEditing((s) => ({ ...(s ?? {}), style_prompt: e.target.value }))}
            placeholder="国漫厚涂，赛璐璐，冷色调，电影感构图"
          />
        </Field>
      </Modal>
    </div>
  );
}