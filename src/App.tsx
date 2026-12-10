import { useEffect, useState } from "react";
import { api } from "./lib/api";
import { ChevronRight } from "lucide-react";
import { Sidebar, WORKSPACES } from "./components/Sidebar";
import { Select, ToastHost } from "./components/ui";
import { useApp, type WorkspaceKey } from "./store";
import { ProjectsView } from "./views/ProjectsView";
import { PrepView } from "./views/PrepView";
import { ScriptView } from "./views/ScriptView";
import { StoryboardView } from "./views/StoryboardView";
import { AssetsView } from "./views/AssetsView";
import { JobsView } from "./views/JobsView";
import { ComposeView } from "./views/ComposeView";
import { SkillsView } from "./views/SkillsView";
import { SettingsView } from "./views/SettingsView";

export default function App() {
  const [ws, setWs] = useState<WorkspaceKey>("projects");
  const {
    projects,
    projectId,
    setProjectId,
    project,
    episodes,
    episodeId,
    setEpisodeId,
    episode,
    error,
    notice,
    clearNotice,
  } = useApp();
  const current = WORKSPACES.find((w) => w.key === ws)!;
  // 需要项目上下文才渲染的视图（项目页本身与两个全局页除外）
  const needProject = ws !== "projects" && ws !== "settings" && ws !== "skills";
  // 只有剧集级页面才启用剧集选择器；项目级页面灰显并说明原因
  const episodeScoped = current.scope === "episode";
  const showSelectors = ws !== "settings" && ws !== "skills";
  // 前端错误也落同一份日志：崩溃后再也不用靠 DevTools 的现场记忆
  useEffect(() => {
    const onErr = (e: ErrorEvent) => {
      void api.appLogAppend("error", `${e.message} @ ${e.filename ?? "?"}:${e.lineno ?? 0}`).catch(() => {});
    };
    const onRej = (e: PromiseRejectionEvent) => {
      void api.appLogAppend("error", `unhandledrejection: ${String(e.reason)}`).catch(() => {});
    };
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    return () => {
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onRej);
    };
  }, []);

  // 任意页面可以通过 window.dispatchEvent(new CustomEvent("f2-goto", { detail: "jobs" })) 跳工作区
  useEffect(() => {
    const onGoto = (e: Event) => {
      const key = (e as CustomEvent).detail as WorkspaceKey;
      if (key) setWs(key);
    };
    window.addEventListener("f2-goto", onGoto as EventListener);
    return () => window.removeEventListener("f2-goto", onGoto as EventListener);
  }, []);

  const projectTitle = String(project?.title ?? (projectId ? projectId : "未选项目"));
  const episodeText = episode ? `第${Number(episode.index_no)}集 · ${String(episode.title ?? "")}` : "未选剧集";

  return (
    <div className="flex h-full w-full overflow-hidden">
      <Sidebar active={ws} onChange={setWs} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[52px] shrink-0 items-center gap-3 border-b border-ink-800 bg-ink-900/40 px-5">
          <div className="min-w-0">
            {/* 面包屑：项目 > 分区 [> 第N集 · 集名]，作用域永远可见 */}
            <div className="flex min-w-0 items-center gap-1.5">
              {ws !== "settings" && ws !== "skills" ? (
                <>
                  <span className="max-w-[220px] truncate text-[13px] text-ink-400">{projectTitle}</span>
                  <ChevronRight size={12} className="shrink-0 text-ink-600" />
                </>
              ) : null}
              <h1 className="shrink-0 text-[14px] font-semibold tracking-tight text-ink-100">{current.label}</h1>
              {episodeScoped ? (
                <>
                  <ChevronRight size={12} className="shrink-0 text-ink-600" />
                  <span className="max-w-[260px] truncate text-[13px] text-ink-200">{episodeText}</span>
                </>
              ) : null}
            </div>
            <div className="mt-0.5 truncate text-[11.5px] text-ink-500">
              {current.hint}
              {episodeScoped ? "" : " · 此页作用于整个项目"}
            </div>
          </div>

          <div className="ml-auto flex items-center gap-2">
            {showSelectors ? (
              <>
                <div className="w-[180px]">
                  <Select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    disabled={projects.length === 0}
                    title={projects.length === 0 ? "还没有项目：先到「项目」页新建" : "当前项目（全局作用域）"}
                  >
                    {projects.length === 0 ? <option value="">暂无项目</option> : null}
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {String(p.title)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="w-[170px]">
                  <Select
                    value={episodeScoped ? episodeId : ""}
                    onChange={(e) => setEpisodeId(e.target.value)}
                    disabled={!episodeScoped || episodes.length === 0}
                    title={
                      !episodeScoped
                        ? "此页作用于整个项目，剧集选择在这里不生效"
                        : episodes.length === 0
                          ? "当前项目还没有剧集：到「筹备 · ③ 分集规划」或「项目」页建集"
                          : "当前剧集（本页所有操作只作用于这一集）"
                    }
                  >
                    {!episodeScoped ? <option value="">整个项目</option> : null}
                    {episodeScoped && episodes.length === 0 ? <option value="">暂无剧集</option> : null}
                    {episodeScoped
                      ? episodes.map((e) => (
                          <option key={e.id} value={e.id}>
                            第{Number(e.index_no)}集 · {String(e.title)}
                          </option>
                        ))
                      : null}
                  </Select>
                </div>
              </>
            ) : null}
          </div>
        </header>

        {notice ? (
          <div className="flex items-center gap-2 border-b border-amber-900/60 bg-amber-950/30 px-5 py-2 text-[12px] text-amber-300">
            <span className="min-w-0 flex-1">{notice}</span>
            <button className="shrink-0 text-ink-400 underline" onClick={clearNotice}>
              知道了
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="border-b border-red-900/60 bg-red-950/40 px-5 py-2 text-[12px] text-red-300">{error}</div>
        ) : null}

        <main className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {needProject && !projectId ? (
            <div className="rounded-lg border border-dashed border-ink-800 px-6 py-14 text-center">
              <p className="text-[13px] font-medium text-ink-200">先创建一个项目</p>
              <p className="mt-1 text-[12px] text-ink-500">切到「项目」工作区新建工程后，这里才会有内容。</p>
            </div>
          ) : (
            <>
              {ws === "projects" && <ProjectsView />}
              {ws === "prep" && <PrepView />}
              {ws === "script" && <ScriptView />}
              {ws === "storyboard" && <StoryboardView />}
              {ws === "assets" && <AssetsView />}
              {ws === "jobs" && <JobsView />}
              {ws === "compose" && <ComposeView />}
              {ws === "skills" && <SkillsView />}
            </>
          )}
          {ws === "settings" && <SettingsView />}
        </main>
      </div>

      <ToastHost />
    </div>
  );
}