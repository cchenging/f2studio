import { Loader2, Save, Sparkles } from "lucide-react";
import type { SettingPayload } from "../../lib/api";
import { Badge, Button, SaveBadge } from "../ui";

/** 顶部动作条：生成入库 / 设定入库 / 状态徽标 / 阻塞原因。 */
export function SettingToolbar({
  statusKey,
  busy,
  blocked,
  ready,
  parsed,
  draft,
  onAutoSetting,
  onSaveSetting,
}: {
  statusKey?: string;
  busy: "setting" | "save" | "";
  blocked: string;
  ready: boolean;
  parsed: SettingPayload | null;
  draft: string;
  onAutoSetting: () => void;
  onSaveSetting: () => void;
}) {
  return (
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          disabled={busy === "setting" || !!blocked}
          title={blocked || "生成设定（人物/道具/场景）并直接写入项目资产表"}
          onClick={() => void onAutoSetting()}
        >
          {busy === "setting" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          {busy === "setting" ? "生成中…" : "生成项目级设定并入库"}
        </Button>
        <Button
          disabled={busy === "save" || (!parsed && !draft.trim())}
          title={parsed || draft.trim() ? "把文本框内容按 JSON 解析后写入资产表" : "还没有设定文本：先生成，或直接把 JSON 粘到下方文本框"}
          onClick={() => void onSaveSetting()}
        >
          <Save size={14} /> 项目级设定入库
        </Button>
        <Badge tone={ready ? "ok" : "neutral"}>{ready ? "已有设定" : "待生成设定"}</Badge>
        <SaveBadge statusKey={statusKey} />
        <span className="text-micro text-ink-400">
          {blocked || (parsed ? "已解析出结构化设定，可在右侧核对" : draft.trim() ? "未解析：可手改下方 JSON 再入库" : "一次点完：成功自动入库，失败自动把原文填到下方")}
        </span>
      </div>
  );
}
