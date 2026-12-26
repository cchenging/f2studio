import type { Character, Episode, Shot } from "../../lib/api";
import type { PreviewShot } from "../../lib/shots";

export interface UseShotAssetsDeps {
  episode: Episode | null;
  project: any;
  shots: Shot[];
  preview: PreviewShot[] | null;
  rebind: any;
  chars: Character[];
  rebindWithHash: boolean;
  rebindBusy: boolean;
  splitBusy: boolean;
  load: () => void;
  reloadEpisodes: () => void;
  setAssetsPanel: any;
  setBusy: any;
  setGateNonce: any;
  setImgErr: any;
  setOrphans: any;
  setPreview: any;
  setPreviewSrc: any;
  setRebind: any;
  setRebindBusy: any;
  setSplitBusy: any;
  setSplitNote: any;
}
