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
        placeholder="一句话写清：谁、想干什么、阻力是什么"
      />
      {/* 总策划案：故事梗概 + 核心卖点 */}
      <div className="space-y-1.5 border-t border-white/5 pt-2">
        <span className="text-micro font-medium text-ink-300">核心卖点与爽点结构</span>
        <Textarea
          rows={3}
          className="text-micro leading-5"
          value={sellingDraft}
          onChange={(e) => onSellingChange(e.target.value)}
          placeholder="卖点、爽点、每集升级点"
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