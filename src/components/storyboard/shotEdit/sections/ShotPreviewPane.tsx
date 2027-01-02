/** 左栏：静帧预览 + 出图/生视频/配音任务按钮 + 产物路径回显 */
import type React from "react";
import { Clapperboard, ImageIcon, Loader2, Mic, Play } from "lucide-react";
import { Button, Thumb } from "../../../ui";
import { assetUrl, isTauri, type Shot } from "../../../../lib/api";
import { ShotRetouchBox } from "./ShotRetouchBox";

export function ShotPreviewPane({
  editing,
  editShot,
  setZoom,
  setVideoOpen,
  isSubmitted,
  genImage,
  genVideo,
  genVoice,
  onReload,
}: {
  editing: Partial<Shot> | null;
  editShot: Shot | null | undefined;
  setZoom: React.Dispatch<React.SetStateAction<{ items: { src: string; caption?: string }[]; index: number } | null>>;
  setVideoOpen: React.Dispatch<React.SetStateAction<{ src: string; title: string; shotId?: string; indexNo?: number } | null>>;
  isSubmitted: (kind: string, shotId: string) => boolean;
  genImage: (s: Shot) => unknown;
  genVideo: (s: Shot) => unknown;
  genVoice: (s: Shot) => unknown;
  /** G-18：局部重绘/姿态锁完成后刷新镜头数据（候选/采用都会回写） */
  onReload?: () => unknown;
}) {
  return (
      <div className="space-y-2">
        {/* 高级详情左栏是独立的「分镜静帧」区，不是视频封面；标明来源与状态 */}
        <div className="text-micro leading-4 text-ink-400" data-sb-static-frame="1">
          <div className="font-medium text-ink-200">分镜静帧（非视频封面）</div>
          <div>来源：出图任务 / 候选采用（shot.image_path）</div>
          <div>
            状态：{editShot?.image_path || editing?.image_path
              ? Number(editShot?.image_draft ?? editing?.image_draft ?? 0) === 1
                ? "草案（没取到参考图，不进合成）"
                : "已采用"
              : "未出图"}
          </div>
        </div>
        <Thumb
          src={assetUrl(editShot?.image_path ?? editing?.image_path)}
          width={220}
          height={391}
          placeholder="暂无静帧"
          onExpand={() =>
            setZoom({
              items: [
                {
                  src: assetUrl(editShot?.image_path ?? editing?.image_path),
                  caption: `镜头 ${String(editing?.index_no ?? "")}`,
                },
              ],
              index: 0,
            })
          }
        />
        {editShot ? (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                size="sm"
                disabled={isSubmitted("image", String(editShot.id)) || !isTauri()}
                onClick={() => genImage(editShot)}
                title="提交出图任务：提交后立刻返回，进度看顶部「任务」面板"
              >
                {isSubmitted("image", String(editShot.id)) ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <ImageIcon size={13} />
                )}{" "}
                {isSubmitted("image", String(editShot.id)) ? "已提交" : "出图任务"}
              </Button>
              <Button
                size="sm"
                disabled={isSubmitted("video", String(editShot.id)) || !isTauri()}
                onClick={() => genVideo(editShot)}
                title="提交视频任务：提交后立刻返回，进度看「任务」面板"
              >
                {isSubmitted("video", String(editShot.id)) ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Clapperboard size={13} />
                )}{" "}
                {isSubmitted("video", String(editShot.id)) ? "已提交" : "视频任务"}
              </Button>
              <Button
                size="sm"
                disabled={isSubmitted("tts", String(editShot.id)) || !isTauri()}
                onClick={() => genVoice(editShot)}
                title="提交配音任务：提交后立刻返回，进度看「任务」面板"
              >
                {isSubmitted("tts", String(editShot.id)) ? <Loader2 size={13} className="animate-spin" /> : <Mic size={13} />}{" "}
                {isSubmitted("tts", String(editShot.id)) ? "已提交" : "配音任务"}
              </Button>
              {String(editShot.video_path ?? "").trim() ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setVideoOpen({
              src: assetUrl(editShot.video_path),
              title: `镜头 ${String(editShot.index_no ?? "")} · 视频预览`,
              shotId: String(editShot.id),
              indexNo: Number(editShot.index_no ?? 0),
            })
                  }
                >
                  <Play size={13} /> 播放视频
                </Button>
              ) : null}
            </div>
            <ShotRetouchBox shot={editShot} onDone={onReload} />
            <p className="break-all text-micro leading-4 text-ink-400">
              {editShot.image_path ? `静帧：${editShot.image_path}` : "静帧：未生成"}
            </p>
            <p className="break-all text-micro leading-4 text-ink-400">
              {editShot.video_path ? `视频：${editShot.video_path}` : "视频：未生成"}
            </p>
            <p className="break-all text-micro leading-4 text-ink-400">
              {editShot.audio_path ? `配音：${editShot.audio_path}` : "配音：未生成"}
            </p>
          </>
        ) : (
          <p className="text-note leading-5 text-ink-400">保存后可在此出图 / 生视频。</p>
        )}
      </div>
  );
}
