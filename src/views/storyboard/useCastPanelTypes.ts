import type { AssetPhoto, Character, Episode, EpisodeAssetReadiness, Shot, ShotRefPreview } from "../../lib/api";

export interface CastAggRow {
  id: string;
  name: string;
  role: string;
  anchor: string;
  ready: boolean;
  prompt_ready: boolean;
  casting_adopted: boolean;
  photo_count: number;
  adopted_path: string;
  missing: string[];
  shotNos: number[];
}

export interface UseCastPanelDeps {
  episode: Episode | null;
  chars: Character[];
  shots: Shot[];
  gate: EpisodeAssetReadiness | null;
  setGate: (g: EpisodeAssetReadiness | null) => void;
  project: { id?: string | number; title?: string; genre?: string; platform?: string; style_prompt?: string; world?: string } | null;
  missingName: (m: string) => string;
  load: () => void;
  setGateNonce: (fn: (n: number) => number) => void;
}
