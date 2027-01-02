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
          title={blocked || "生成设定并写入资产表"}
          onClick={() => void onAutoSetting()}
        >
          {busy === "setting" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          {busy === "setting" ? "生成中…" : "AI 生成设定"}
        </Button>
        <Button
          disabled={busy === "save" || (!parsed && !draft.trim())}
          title={parsed || draft.trim() ? "按 JSON 解析并写入资产表" : "还没有设定文本"}
          onClick={() => void onSaveSetting()}
        >
          <Save size={14} /> 按文本入库
        </Button>
        <Badge tone={ready ? "ok" : "neutral"}>{ready ? "已有设定" : "待生成设定"}</Badge>
        <SaveBadge statusKey={statusKey} />
        <span className="text-micro text-ink-400">
          {blocked || (parsed ? "已解析，可核对" : draft.trim() ? "未解析，可手改 JSON 后再入库" : "生成失败会自动把原文填到下方")}
        </span>
      </div>
  );
}
