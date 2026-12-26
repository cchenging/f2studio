/**
 * 立项与设定页 · 「故事梗概 + 核心卖点」卡（总策划案）。
 */
import { Check, Save } from "lucide-react";
import { Badge, Button, Card, Textarea } from "../../../../components/ui";

export function PrepStoryCard({
  savedTopic,
  topicDraft,
  sellingDraft,
  hasTopic,
  busy,
  savedTopicStatus,
  onTopicChange,
  onSellingChange,
  onSaveStory,
}: {
  savedTopic: string;
  topicDraft: string;
  sellingDraft: string;
  hasTopic: boolean;
  busy: string;
  savedTopicStatus: string;
  onTopicChange: (v: string) => void;
  onSellingChange: (v: string) => void;
  onSaveStory: () => void;
}) {
  return (
    <Card className="space-y-2.5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-semibold text-ink-100">故事梗概</span>
        <span className="text-micro text-ink-500">开局冲突、主角要什么、最大阻力 —— 全剧分集大纲按它展开</span>
        <span className="ml-auto">
          {hasTopic ? (
            <Badge tone="ok">
              <Check size={11} className="mr-0.5" /> 已填写
            </Badge>
          ) : (
            <Badge tone="accent">待填写</Badge>
          )}
        </span>
      </div>
      <Textarea
        rows={5}
        className="text-body leading-6"
        value={topicDraft}
        onChange={(e) => onTopicChange(e.target.value)}
        placeholder="例：外卖员陈小满接到一单送往三千年前的订单，为了两百块配送费，他把麻辣烫端进了剑仙的洞府……"
      />
      {/* PRD 页面 2：故事梗概旁边的「核心卖点与爽点结构」，一起构成总策划案 */}
      <div className="space-y-1.5 border-t border-white/5 pt-2">
        <div className="flex items-center gap-2">
          <span className="text-micro font-medium text-ink-300">核心卖点与爽点结构</span>
          <span className="text-micro text-ink-600">卖给谁、爽在哪、每集怎么升级</span>
        </div>
        <Textarea
          rows={3}
          className="text-micro leading-5"
          value={sellingDraft}
          onChange={(e) => onSellingChange(e.target.value)}
          placeholder="例：① 身份反差（外卖员被当邪修）② 极限压力（订单倒计时）③ 每 3 集升级一次对手"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={savedTopic.trim() !== topicDraft.trim() && topicDraft.trim() ? "primary" : "outline"}
          disabled={busy === "save" || !topicDraft.trim()}
          title={topicDraft.trim() ? "把这段梗概存进项目（分集大纲与正文都按它生成）" : "先写内容再保存"}
          onClick={onSaveStory}
        >
          <Save size={14} /> 保存策划
        </Button>
        <span className="text-micro text-ink-500">{savedTopicStatus}</span>
      </div>
    </Card>
  );
}