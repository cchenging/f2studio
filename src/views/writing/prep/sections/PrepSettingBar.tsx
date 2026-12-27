/**
 * 立项与设定页 · 全局设定块：题材调性 / 目标平台 / 一句话梗概（项目级输入）。
 */
import { Input, Textarea } from "../../../../components/ui";
import { Pick } from "../../../../components/writing/parts";
import { GENRE_PRESETS, PLATFORM_PRESETS } from "../../../../lib/writing/shared";

export function PrepSettingBar({
  genre,
  platform,
  brief,
  onGenreChange,
  onPickGenre,
  onPlatformChange,
  onPickPlatform,
  onBriefChange,
}: {
  genre: string;
  platform: string;
  brief: string;
  onGenreChange: (v: string) => void;
  onPickGenre: (v: string) => void;
  onPlatformChange: (v: string) => void;
  onPickPlatform: (v: string) => void;
  onBriefChange: (v: string) => void;
}) {
  return (
    <details className="rounded-md bg-white/3 p-3">
      <summary className="cursor-pointer text-micro text-ink-400">
        补充信息（可选）：题材调性、目标平台、一句话梗概
      </summary>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="space-y-2">
          <h3 className="text-micro font-medium text-ink-400">题材调性</h3>
          <div className="flex flex-wrap gap-1">
            {GENRE_PRESETS.map((v) => (
              <Pick key={v} label={v} active={genre.trim() === v} onClick={() => onPickGenre(v)} />
            ))}
          </div>
          <Input
            className="mt-1 h-8 text-micro"
            value={genre}
            onChange={(e) => onGenreChange(e.target.value)}
            placeholder="也可以自己填"
          />
        </div>
        <div className="space-y-2">
          <h3 className="text-micro font-medium text-ink-400">目标平台</h3>
          <div className="flex flex-wrap gap-1">
            {PLATFORM_PRESETS.map((v) => (
              <Pick key={v} label={v} active={platform.trim() === v} onClick={() => onPickPlatform(v)} />
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <h3 className="text-micro font-medium text-ink-400">一句话梗概</h3>
          <Textarea
            rows={2}
            className="text-micro"
            value={brief}
            onChange={(e) => onBriefChange(e.target.value)}
            placeholder="主角一句话干什么"
          />
        </div>
      </div>
    </details>
  );
}
