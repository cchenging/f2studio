/**
 * 技能包页 · 总说明卡：注入口径 + 当前阶段 + 只读纪律 + 目录路径。
 */
import { Copy, ShieldCheck, Sparkles } from "lucide-react";
import { Badge, Button, Card } from "../../../components/ui";
import { FLOW, STAGE_NOTE } from "../shared";

export function SkillsGuideCard({
  derivedStage,
  derivedWhy,
  flowIndex,
  dir,
  pathCopied,
  onCopyDir,
}: {
  derivedStage: string;
  derivedWhy: string;
  flowIndex: number;
  dir: string;
  pathCopied: boolean;
  onCopyDir: () => void;
}) {
  return (
    <Card className="space-y-2 px-3.5 py-3 text-micro leading-5">
      {/* 唯一一处总说明：实际注入口径 + 当前阶段 + 未接入阶段的界限，集中说清 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex items-center gap-1.5 text-ink-400">
          <ShieldCheck size={13} className="text-ember-400" />
          <span className="text-ink-300">每个阶段实际注入的提示词 = 通用铁律 + 阶段方法</span>
        </span>
        <span className="flex items-center gap-1.5">
          <Sparkles size={13} className="text-amber-400" />
          <span className="text-ink-400">本阶段实际注入：</span>
          <Badge tone="warn" className="font-mono text-micro">
            {derivedStage}
          </Badge>
          <span className="text-ink-200">{STAGE_NOTE[derivedStage] ?? derivedStage}</span>
          <span className="text-ink-500">
            （流程第 {flowIndex > 0 ? flowIndex : "-"}/{FLOW.length} 步 · 依据：{derivedWhy}）
          </span>
        </span>
      </div>
      <div className="pt-2 text-ink-500">
        列表中标黄 = 本阶段注入，其余为次级（改了不影响本次生成）。<span className="text-emerald-400/90">12 个阶段都有真实注入点</span>：出图 / 生视频经 prompt_build 以 <span className="font-mono text-micro text-ink-300">prompt_method</span> 注入，剧组窗口经 crew_intent 注入 —— 改 md 都会生效（需重启）。
      </div>
      {/* 只读纪律：后端 skills::stage_text 首次读取后进进程内缓存且不失效，
          所以改了 md 必须重启应用才生效——这句必须写在页面上，否则用户会以为改了没用 */}
      <div className="pt-2 text-ink-500">
        技能包是只读的：本页不提供在线编辑入口，改动请到技能包目录直接编辑 md。
        <span className="text-ink-200">改动需重启应用生效</span>
        （后端把每个阶段的提示词读进进程内缓存，改完 md 不会热加载）。
      </div>
      {/* 模型路径只在此处显示一次；重读 / 打开目录按钮只在 header 保留 */}
      <div className="flex min-w-0 items-center gap-2 pt-2">
        <span className="shrink-0 text-ink-500">技能包目录</span>
        <span
          className="min-w-0 max-w-[520px] truncate font-mono text-micro text-ink-500"
          title={dir ? `技能包目录（可复制）：${dir}` : ""}
        >
          {dir || "（未找到技能包目录）"}
        </span>
        <Button
          size="sm"
          variant="ghost"
          className="h-6 px-1.5 text-micro"
          onClick={onCopyDir}
          disabled={!dir}
          title={dir ? `复制目录：${dir}` : "还没读到技能包目录"}
        >
          <Copy size={11} />
          {pathCopied ? "已复制" : "复制路径"}
        </Button>
      </div>
    </Card>
  );
}