/**
 * 剧本正文页 · 无剧集占位：引导去「项目配置 · 分集规划」建集。
 */
import { Button } from "../../../../../components/ui";

export function EmptyEpisode({ onGotoPrep }: { onGotoPrep: () => void }) {
  return (
    <div className="rounded-card px-6 py-14 text-center text-body text-ink-500 bg-ink-850">
      当前项目还没有剧集。去「项目配置 · 分集规划」生成全季规划并建集，或在「项目」页手工添加一集。
      <div className="mt-3">
        <Button size="sm" onClick={onGotoPrep}>
          去「项目配置」补分集
        </Button>
      </div>
    </div>
  );
}