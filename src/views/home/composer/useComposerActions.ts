/**
 * 首页输入条 · 动作层：建项目（含按档位建集、重名避让）、真模型灵感、拖文件读入。
 */
import { useRef } from "react";
import { api, type Episode, type Project } from "../../../lib/api";
import type { WorkspaceKey } from "../../../store";
import type { FlowTabKey } from "../../../lib/flow/tabStates";
import { toast } from "../../../components/ui";
import type { Genre } from "../mockHome";
import { autoTitle, goWorkspace } from "./shared";
import { cleanInspiration, inspirationAngle } from "./inspiration";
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
    setBusy,
    setInspiring,
    inspiringRef,
    setAdvName,
    existingTitles,
    taRef,
  } = state;

  /** 连续「换一个」的切入角度序号：每次点击换一个创作角度，提高多样性 */
  const inspireSeq = useRef(0);

  /** 真实文本模型生成灵感：成功后直接替换输入框，不自动创建项目；失败保留用户原文 */
  async function inspire() {
    if (inspiringRef.current) return;
    inspiringRef.current = true;
    setInspiring(true);
    const seq = inspireSeq.current;
    inspireSeq.current += 1;
    try {
      const r = await api.generate("inspiration", {
        seed: draft.trim().slice(0, 1200),
        genre,
        angle: inspirationAngle(seq),
        episode_count: epCount,
        temperature: 0.95,
        max_tokens: 1500,
      });
      if (r?.provider === "browser-preview" || r?.model === "mock") {
        toast({ text: "浏览器预览模式不调用真实模型，请在桌面版配置文本通道后使用灵感", tone: "err" });
        return;
      }
      const text = cleanInspiration(r?.text ?? "");
      if (!text) {
        toast({ text: "模型没有返回可用的灵感文案，请再点一次「换一个」", tone: "err" });
        return;
      }
      setDraft(text);
      taRef.current?.focus();
      toast({ text: "已生成新灵感，可继续点「换一个」或直接修改", tone: "ok" });
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      const text = /文本通道|模型名|没有可用/.test(msg)
        ? "未找到可用的文本模型，请到「设置 → 模型配置」启用 Text 通道并勾选模型"
        : `生成灵感失败：${msg}`;
      toast({ text, tone: "err" });
    } finally {
      inspiringRef.current = false;
      setInspiring(false);
    }
  }

  /** 建项目（+ 集数）后进工作台 */
  async function createProject(opts: {
    text: string;
    genre: Genre | "";
    count?: number;
    name?: string;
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
      const direction = `方向：${opts.genre ? `${opts.genre}短剧` : "短剧"}，三段式（钩子 → 反转 → 爽点），单集 60 秒`;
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

  /** 快捷开机：用当前输入 + 类型 + 集数直接建项目 */
  function submit() {
    return createProject({ text: draft, genre, count: epCount });
  }

  /** 高级选项里创建：允许空输入（用题材兜底一句）并带上名称 */
  function submitAdvanced(advName: string) {
    return createProject({
      text: draft || `一个${genre || "短剧"}故事`,
      genre,
      count: epCount,
      name: advName,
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

  return { createProject, submit, submitAdvanced, inspire, readDroppedFile };
}