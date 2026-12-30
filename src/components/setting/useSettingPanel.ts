/**
 * 设定面板的逻辑层：状态、可用性判定、生成入库与写资产表。
 * 2026-12-22 从 SettingPanel.tsx 拆出（P3 巨文件拆分），业务判断未改动。
 */
import { useEffect, useMemo, useState } from "react";
import { api, type Character, type Project, type ProviderConfig, type SettingPayload } from "../../lib/api";
import { parseSettingDraft } from "../../lib/draftJson";
import { contentHash } from "../../lib/hash";
import { runSetting } from "../../lib/pipeline";
import { useApp } from "../../store";
import { toast } from "../ui";

export function useSettingPanel() {
  const { project, reloadProjects } = useApp();

  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const [providerId, setProviderId] = useState("");
  const [busy, setBusy] = useState<"setting" | "save" | "">("");
  const [styleDraft, setStyleDraft] = useState("");
  const [draft, setDraft] = useState("");
  const [parsed, setParsed] = useState<SettingPayload | null>(null);

  const noProvider = providers.length === 0;
  const hasTopic = !!String(project?.topic ?? "").trim();
  /** 设定是否已就位：世界观文本落库或有草稿即算，结构化资产在「设定入库」时写入。 */
  const ready = !!String(draft.trim() || project?.world || "").trim();

  useEffect(() => {
    // 卸载后回来的慢响应不再写状态：切页时旧页面的请求会把新页面的数据冲掉
    let alive = true;
    void (async () => {
      try {
        const rows = await api.providers();
        const text = rows.filter((r) => r.kind === "text" && Number(r.enabled) !== 0);
        text.sort((a, b) => Number(a.priority) - Number(b.priority));
        if (!alive) return;
        setProviders(text);
        // 2026-12-30 模型选择器：不写死第一条通道，留空交给 API 层按「项目 + 文本」选择解析
      } catch {
        if (alive) setProviders([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    setStyleDraft(String(project?.style_prompt ?? ""));
    setDraft(String(project?.world ?? ""));
    setParsed(null);
  }, [project?.id]);

  const blocked = useMemo(() => {
    if (!project) return "先在「项目」页新建一个项目";
    if (noProvider) return "还没有可用的文字模型：到「设置」添加一个文字模型";
    if (!hasTopic) return "还没有选定选题：先到「项目配置 · AI 起题」采用一个方案";
    return "";
  }, [project, noProvider, hasTopic]);

  /** 画面风格：写进 style_prompt，出图与生视频都按它走。 */
  async function pickStyle(v: string) {
    if (!project) return;
    setStyleDraft(v);
    try {
      await api.upsertTracked<Project>(`project:${project.id}:style_prompt`, "project", {
        id: project.id,
        style_prompt: v,
      } as Partial<Project>);
      await reloadProjects();
    } catch (e) {
      toast(String(e));
    }
  }

  /** 一键：生成设定并直接入库（失败把原始返回灌进文本框，手改后可再点「设定入库」）。 */
  async function autoSetting() {
    if (!project || blocked) return;
    setBusy("setting");
    try {
      const prevWorld = String(project.world ?? "");
      const r = await runSetting({ project, providerId: providerId || undefined, steps: ["setting"] });
      if (r.ok) {
        try {
          const nextWorld = String(r.parsed?.world ?? r.rawText ?? "");
          if (nextWorld && nextWorld !== prevWorld) {
            await api.wcRecord({
              resourceType: "project",
              resourceId: project.id,
              field: "world",
              changeType: "ai_setting",
              summary: "AI 生成项目设定",
              oldText: prevWorld,
              newText: nextWorld,
              baseVersion: contentHash(prevWorld),
              resourcePath: `project/${project.id}/world`,
            });
          }
        } catch {
          /* 台账失败不影响入库 */
        }
        setParsed(r.parsed ?? (draft.trim() ? parseSettingDraft(draft) : null));
        if (r.rawText) setDraft(r.rawText);
        toast(`设定已生成并入库：${r.detail}`);
        await reloadProjects();
      } else {
        setParsed(null);
        if (r.rawText && r.rawText.trim()) setDraft(r.rawText);
        toast(r.detail);
      }
    } catch (e) {
      toast(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 设定入库：优先按文本框当前内容解析（手改后立即生效），再写入资产表。 */
  async function saveSetting() {
    if (!project || (!parsed && !draft.trim())) return;
    setBusy("save");
    try {
      const fromDraft = draft.trim() ? parseSettingDraft(draft) : null;
      const payload = fromDraft ?? parsed;
      if (fromDraft && !parsed) setParsed(fromDraft);
      await api.upsertTracked<Project>(`project:${project.id}:world`, "project", {
        id: project.id,
        world: String(payload?.world ?? draft),
      } as Partial<Project>);
      if (!payload) {
        toast("已保存世界观文本；但这段文本还解析不出结构化设定。请改成 JSON（world 是字符串，characters / props / locations 是数组）后再点一次「设定入库」");
        return;
      }
      const existChars = await api.list<Character>("character", "project_id", project.id);
      for (const c of payload.characters ?? []) {
        if (!c?.name) continue;
        const old = existChars.find((x) => String(x.name) === c.name);
        await api.upsert<Character>("character", {
          ...(old ?? {}),
          project_id: project.id,
          name: c.name,
          role: c.role ?? String(old?.role ?? ""),
          identity: c.identity ?? "",
          personality: c.personality ?? "",
          appearance: c.appearance ?? String(old?.appearance ?? ""),
          goal: c.goal ?? "",
        });
      }
      for (const p of payload.props ?? []) {
        if (!p?.name) continue;
        await api.save("prop", {
          project_id: project.id,
          name: p.name,
          appearance: p.desc ?? "",
          func_desc: p.function ?? "",
        });
      }
      for (const l of payload.locations ?? []) {
        if (!l?.name) continue;
        await api.save("location", {
          project_id: project.id,
          name: l.name,
          appearance: l.desc ?? "",
          atmosphere: l.atmosphere ?? "",
        });
      }
      toast(
        `设定已入库：${(payload.characters ?? []).length} 个人物 / ${(payload.props ?? []).length} 个道具 / ${(payload.locations ?? []).length} 个场景`,
      );
      await reloadProjects();
    } catch (e) {
      toast(String(e));
    } finally {
      setBusy("");
    }
  }

  /** 世界观模板：点一个当起点，已在文本里就不重复追加 */
  function appendWorld(v: string) {
    setDraft((base) => {
      const b = base.trim();
      if (b.includes(v)) return base;
      return b ? `${b}\n${v}` : v;
    });
  }

  return {
    projectId: project?.id ?? "",
    providers,
    providerId,
    busy,
    blocked,
    ready,
    styleDraft,
    draft,
    setDraft,
    parsed,
    pickStyle,
    autoSetting,
    saveSetting,
    appendWorld,
  };
}
