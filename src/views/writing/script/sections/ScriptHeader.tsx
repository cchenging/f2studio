/**
 * 剧本正文页 · 顶部条：本集选择、页面级流转按钮、提示条、剧集管理抽屉。
 * 纯渲染：props 进、事件出，无 api 调用。
 */
import { ArrowRight } from "lucide-react";
import type { Episode, Project } from "../../../../lib/api";
import { isLocked } from "../../../../lib/episodeLock";
import type { StepKey } from "../../../../lib/pipeline";
import { Badge, Button, Select } from "../../../../components/ui";
import { EpisodeManageModal } from "../../sections/EpisodeManageModal";

export function ScriptHeader({
  project,
  episode,
  episodes,
  setEpisodeId,
  script,
  pipeRunning,
  startPipeline,
  err,
  info,
  epMgrOpen,
  setEpMgrOpen,
  reloadEpisodes,
}: {
  project: Project | null;
  episode: Episode | null;
  episodes: Episode[];
  setEpisodeId: (id: string) => void;
  script: string;
  pipeRunning: boolean;
  startPipeline: (override?: StepKey[]) => void;
  err: string;
  info: string;
  epMgrOpen: boolean;
  setEpMgrOpen: (open: boolean) => void;
  reloadEpisodes: (pid?: string) => Promise<void>;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-micro text-ink-400">本集</span>
        <Select
          className="h-7 w-[240px] text-micro"
          value={episode ? String(episode.id) : ""}
          onChange={(e) => setEpisodeId(e.target.value)}
          disabled={episodes.length === 0}
          title="选择要写正文的剧集（项目级页面顶栏没有剧集选择器，这里页内自带）"
        >
          {episodes.length === 0 ? <option value="">未建集</option> : null}
          {episodes.map((e) => (
            <option key={String(e.id)} value={String(e.id)}>
              第{Number(e.index_no)}集 · {String(e.title ?? "").trim() || "未命名"}
              {isLocked(e) ? " · 已定稿" : ""}
            </option>
          ))}
        </Select>
        <Badge tone="neutral">剧集级</Badge>
        <span className="text-micro text-ink-500">这里的所有操作只作用于上方选中的这一集</span>
        {/* PRD 页面 3 顶部流转：逐个工位把关 or 一键跑完 */}
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={!script.trim()}
            title={script.trim() ? "带着已定稿的正文去角色与场景" : "正文还是空的：先写或先生成再往下走"}
            onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "casting" }))}
          >
            下一步：筹资产 <ArrowRight size={12} />
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={pipeRunning || !script.trim()}
            title="按顺序跑完：角色与场景 → 分镜 → 出图 → 生视频 → 合成（会真实调用模型，耗时与费用都按所选通道计）"
            onClick={() => startPipeline(["dress", "shots", "images", "videos"])}
          >
            {pipeRunning ? "制作中…" : "全自动成片"}
          </Button>
        </div>
      </div>

      {err ? (
        <div className="rounded-md bg-ink-900/70 px-3 py-2 text-micro leading-5 text-ink-100">{err}</div>
      ) : null}
      {info ? (
        <div className="rounded-md bg-ink-850/60 px-3 py-2 text-micro leading-5 text-ink-300">{info}</div>
      ) : null}

      {/* 剧集管理：新增/删除/切集 + 角色/道具/场景速览（对齐 aid app/create/series-episode-list） */}
      <EpisodeManageModal
        open={epMgrOpen}
        onClose={() => setEpMgrOpen(false)}
        projectId={String(project?.id ?? "")}
        episodes={episodes}
        episodeId={String(episode?.id ?? "")}
        onOpenEpisode={(id) => setEpisodeId(id)}
        onReload={reloadEpisodes}
      />
    </>
  );
}