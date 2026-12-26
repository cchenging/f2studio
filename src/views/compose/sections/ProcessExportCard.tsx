/**
 * 过程产物导出卡（G-05 / DoD #14）：一次导出剧本 md、分镜表 csv、资产清单 csv。
 *
 * 与成片合成同在审片页右栏 —— 用户「交付」时三类产物都在手边；
 * 只写 exports/ 目录不改库，导出后把三份路径与条数报给用户。
 */
import { useState } from "react";
import { FileDown } from "lucide-react";
import { Button, Card, toast } from "../../../components/ui";
import { api } from "../../../lib/api";
import { useApp } from "../../../store";

export function ProcessExportCard() {
  const { project, episodeId } = useApp();
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ script: string; storyboard: string; assets: string } | null>(null);

  const run = async () => {
    if (!project?.id) return toast({ tone: "err", text: "先选一个项目" });
    setBusy(true);
    try {
      const out = await api.exportProcessDocs(project.id, episodeId || undefined);
      setLast({ script: out.script, storyboard: out.storyboard, assets: out.assets });
      toast({
        tone: "ok",
        text: `已导出 ${out.episodes} 集剧本 / ${out.shots} 镜分镜表 / ${out.assets_count} 条资产清单`,
      });
    } catch (e) {
      toast({ tone: "err", text: `过程产物导出失败：${String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-micro font-medium text-ink-300">交付文档</div>
        <Button size="sm" variant="outline" disabled={busy || !project?.id} onClick={() => void run()}>
          <FileDown size={13} className="mr-1" />
          {busy ? "导出中…" : "导出剧本 / 分镜表 / 资产清单"}
        </Button>
      </div>
      <div className="text-micro leading-4 text-ink-500">
        剧本 md + 分镜表 csv + 资产清单 csv 三份，落在工程目录 exports/，不改动数据。
      </div>
      {last ? (
        <div className="space-y-0.5 border-t border-ink-800 pt-2 text-micro text-ink-400">
          <div className="truncate" title={last.script}>剧本：{last.script.split(/[\\/]/).pop()}</div>
          <div className="truncate" title={last.storyboard}>分镜表：{last.storyboard.split(/[\\/]/).pop()}</div>
          <div className="truncate" title={last.assets}>资产清单：{last.assets.split(/[\\/]/).pop()}</div>
        </div>
      ) : null}
    </Card>
  );
}
