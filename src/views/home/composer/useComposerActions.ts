/**
 * 首页输入条 · 动作层：建项目（含按档位建集、重名避让）、抽灵感、拖文件读入。
 */
import { api, type Episode, type Project } from "../../../lib/api";
import type { WorkspaceKey } from "../../../store";
import type { FlowTabKey } from "../../../lib/flow/tabStates";
import { toast } from "../../../components/ui";
import { ASPECTS, pickIdea, type Genre } from "../mockHome";
import { autoTitle, goWorkspace } from "./shared";
import type { ComposerState } from "./useComposerState";

export function useComposerActions(
  state: ComposerState,
  /** 2026-12-29 导航重构：新建项目后由外壳统一落「项目 + 项目设定」（写 inProject 记录，防丢项目） */
  onCreated?: (pid: string, ws: WorkspaceKey, focus: FlowTabKey | null) => void,
) {
  const {
    draft,
    setDraft,
    setAdvOpen,
    setProjectId,
    reloadProjects,
    reloadEpisodes,
    genre,
    epCount,
    idea,
    setIdea,
    setBusy,
    setAdvName,
    existingTitles,
    taRef,
  } = state;

  /** 建项目（+ 集数）后进工作台 */
  async function createProject(opts: {
    text: string;
    genre: Genre | "";
    count?: number;
    name?: string;
    aspect?: string;
  }) {
    const text = opts.text.trim();
    if (!text) {
      toast({ text: "先说一句你的想法，再点创建", tone: "err" });
      taRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      let title = (opts.name ?? "").trim() || autoTitle(text, opts.genre);
      if (!opts.name && existingTitles.has(title)) {
        let i = 2;
        while (existingTitles.has(`${title} ${i}`)) i += 1;
        title = `${title} ${i}`;
      }
      const aspect = opts.aspect && opts.aspect !== ASPECTS[0] ? ` · 画幅 ${opts.aspect}` : "";
      const direction = `方向：${opts.genre ? `${opts.genre}短剧` : "短剧"}，三段式（钩子 → 反转 → 爽点），单集 60 秒${aspect}`;
      const payload: Record<string, unknown> = {
        topic: "",
        world: "",
        topic_options: "[]",
        topic_pick: "",
        title,
        genre: opts.genre,
        platform: "抖音",
        logline: `${text}\n${direction}`,
        style_prompt: "",
        status: "draft",
        glossary: "{}",
      };
      const saved = await api.upsert<Project>("project", payload as Partial<Project>);
      const pid = String(saved?.id ?? "");
      await reloadProjects();

      // 数量下拉：按档位把空集建出来（标题占位，正文留空，后续在「剧本创作」里写）
      const count = Math.max(1, Number(opts.count ?? 1));
      let created = 0;
      if (pid && count > 1) {
        for (let i = 1; i <= count; i += 1) {
          try {
            await api.upsert<Episode>("episode", {
              project_id: pid,
              index_no: i,
              title: `第${i}集`,
              outline: "",
              status: "planned",
            } as Partial<Episode>);
            created += 1;
          } catch {
            // 单集失败不影响项目本身，最后统一提示
          }
        }
      }
      if (pid) setProjectId(pid);
      if (pid) await reloadEpisodes(pid);
      setBusy(false);
      setAdvOpen(false);
      setIdea(null);
      setDraft("");
      setAdvName("");
      toast({
        text: created > 0 ? `项目「${title}」已创建，并建了 ${created} 集` : `项目「${title}」已创建`,
        tone: "ok",
      });
      // 创建完直接落到「项目设定」（writing 工作区的 config 阶段），不跳剧本创作
      // 2026-12-29 导航重构：先让外壳记「项目 + 步骤」（inProject），再跳（防丢项目）
      if (pid && onCreated) onCreated(pid, "writing", "config");
      else goWorkspace("writing", "config", pid);
    } catch (e) {
      setBusy(false);
      toast({ text: `创建项目失败：${String(e)}`, tone: "err" });
    }
  }

  function rollIdea() {
    setIdea(pickIdea(genre, idea?.title));
  }

  /** 快捷开机：用当前输入 + 类型 + 集数直接建项目 */
  function submit() {
    return createProject({ text: draft, genre, count: epCount });
  }

  /** 高级选项里创建：允许空输入（用题材兜底一句）并带上名称与画幅 */
  function submitAdvanced(advName: string, advAspect: string) {
    return createProject({
      text: draft || `一个${genre || "短剧"}故事`,
      genre,
      count: epCount,
      name: advName,
      aspect: advAspect,
    });
  }

  /** PRD 页面 1「外部素材喂料」：拖入本地小说 TXT 直接读进输入框（只读前 4000 字） */
  function readDroppedFile(f: File) {
    if (!/\.(txt|md)$/i.test(f.name)) {
      toast({ text: "只支持拖入 TXT / MD 文本；图片请到资产页导入", tone: "err" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "").slice(0, 4000);
      setDraft(text);
      toast({ text: `已读入《${f.name}》（${text.length} 字）`, tone: "ok" });
      taRef.current?.focus();
    };
    reader.onerror = () => toast({ text: `读取 ${f.name} 失败`, tone: "err" });
    reader.readAsText(f);
  }

  return { createProject, rollIdea, submit, submitAdvanced, readDroppedFile };
}