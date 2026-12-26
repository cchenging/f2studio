/** 美术组大图预览包装：把页面级 zoom 状态接到通用 Lightbox（从 AssetsView 抽出，逻辑零改动）。 */
import type { Dispatch, SetStateAction } from "react";
import { Lightbox, type LightboxItem } from "../../../components/ui";

export type AssetsZoom = { items: LightboxItem[]; index: number } | null;

export function AssetsLightbox({
  zoom,
  setZoom,
}: {
  zoom: AssetsZoom;
  setZoom: Dispatch<SetStateAction<AssetsZoom>>;
}) {
  return (
    <Lightbox
      items={zoom?.items}
      index={zoom?.index ?? 0}
      onIndexChange={(next) => setZoom((z) => (z ? { ...z, index: next } : z))}
      onClose={() => setZoom(null)}
    />
  );
}