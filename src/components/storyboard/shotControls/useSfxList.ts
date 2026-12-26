/** 音效素材列表：面板首次打开时懒加载 mediaList("sfx")，失败按空列表处理 */
import { useState } from "react";
import { api, type MediaAsset } from "../../../lib/api";

export function useSfxList() {
  const [sfxOpen, setSfxOpen] = useState(false);
  const [sfxList, setSfxList] = useState<MediaAsset[]>([]);
  const [sfxBusy, setSfxBusy] = useState(false);

  const openSfx = () => {
    setSfxOpen((v) => !v);
    if (sfxList.length > 0) return;
    setSfxBusy(true);
    void api
      .mediaList("sfx")
      .then((list) => setSfxList(list))
      .catch(() => setSfxList([]))
      .finally(() => setSfxBusy(false));
  };

  return { sfxOpen, setSfxOpen, sfxList, sfxBusy, openSfx };
}
