import type { Episode, PromptBuildEpisodeResult, Shot } from "../../lib/api";

export interface UseShotPromptDeps {
  episode: Episode | null;
  project: any;
  shots: Shot[];
  audits: any[];
  editing: Partial<Shot> | null;
  setEditing: any;
  stale: boolean;
  fixBusy: any;
  setFixBusy: any;
  setFixNote: any;
  setAuditNote: any;
  setBusy: any;
  load: () => void;
  pbPreview: any;
  setPbPreview: any;
  setPbOpen: any;
  setPbBusy: any;
  setPbErr: any;
  epBuildTarget: "image" | "video";
  epBuildOnly: "missing" | "all" | "stale";
  epBuildBusy: boolean;
  setEpBuild: (v: PromptBuildEpisodeResult | null) => void;
  setEpBuildBusy: any;
  setEpBuildErr: any;
}

/** 提示词体检与重生成、镜头增删改、单镜/整集提示词构建预览：从 StoryboardView 外提。 */
