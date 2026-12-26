/**
 * 技能包页 · 页眉：加载进度徽标 + 重新读取 / 打开目录。
 */
import { FolderOpen, RefreshCw } from "lucide-react";
import { Badge, Button, SectionTitle } from "../../../components/ui";

export function SkillsHeader({
  count,
  loadedCount,
  browser,
  loading,
  canOpenDir,
  onReload,
  onOpenDir,
}: {
  count: number;
  loadedCount: number;
  browser: boolean;
  loading: boolean;
  canOpenDir: boolean;
  onReload: () => void;
  onOpenDir: () => void;
}) {
  return (
    <SectionTitle
        band
      extra={
        <div className="flex items-center gap-2">
          {count > 0 ? (
            <Badge tone={loadedCount === count ? "ok" : "warn"}>
              已加载 {loadedCount}/{count}
            </Badge>
          ) : null}
          {browser ? <Badge tone="accent">浏览器预览</Badge> : null}
          <Button size="sm" variant="outline" onClick={onReload} disabled={loading}>
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
            重新读取
          </Button>
          {canOpenDir ? (
            <Button size="sm" variant="ghost" onClick={onOpenDir}>
              <FolderOpen size={12} />
              打开目录
            </Button>
          ) : null}
        </div>
      }
    >
      技能包
    </SectionTitle>
  );
}