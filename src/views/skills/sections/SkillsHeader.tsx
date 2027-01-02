/**
 * 技能中心 · 页眉：唯一主操作「安装技能」。
 * 安装 / 卸载 / 启禁均即时刷新，不额外提供重复的「重新读取」按钮。
 */
import { Plus } from "lucide-react";
import { Button, PageHead } from "../../../components/ui";

export function SkillsHeader({ onInstall }: { onInstall: () => void }) {
  return (
    <PageHead
      title="技能中心"
      tools={
        <Button size="sm" variant="primary" onClick={onInstall} data-f2-skill-install>
          <Plus size={12} />
          安装技能
        </Button>
      }
    />
  );
}
