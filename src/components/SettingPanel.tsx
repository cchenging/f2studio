/**
 * 项目级设定面板（2026-12-16 由「项目配置 · ② 设定」整块搬来，改供「角色与场景」页使用）
 *
 * 归属理由：设定产出的是人物 / 道具 / 场景三类资产，消费方就是角色与场景页；
 * 留在项目配置页会导致「设定了却看不到人」的断层。
 *
 * 口径不变：
 * - 生成即入库（autoSetting），失败把模型原文灌进文本框，手改后可用「设定入库」重试；
 * - 「设定入库」优先解析文本框当前内容，解析不出结构化设定时只存世界观文本并明说原因；
 * - 写 world 前留一条 working_changes 台账（world 字段，可回滚）。
 *
 * 2026-12-22 P3 拆分：逻辑进 setting/useSettingPanel.ts，渲染进 setting/ 四个 section。
 */
import { SettingDraftPanel } from "./setting/SettingDraftPanel";
import { SettingParsePanel } from "./setting/SettingParsePanel";
import { SettingPresets } from "./setting/SettingPresets";
import { SettingToolbar } from "./setting/SettingToolbar";
import { useSettingPanel } from "./setting/useSettingPanel";

export function SettingPanel({ className }: { className?: string }) {
  const s = useSettingPanel();
  return (
    <div className={`space-y-3 ${className ?? ""}`}>
      <SettingToolbar
        statusKey={s.projectId ? `project:${s.projectId}:world` : undefined}
        busy={s.busy}
        blocked={s.blocked}
        ready={s.ready}
        parsed={s.parsed}
        draft={s.draft}
        onAutoSetting={s.autoSetting}
        onSaveSetting={s.saveSetting}
      />

      <SettingPresets
        statusKey={s.projectId ? `project:${s.projectId}:style_prompt` : undefined}
        styleDraft={s.styleDraft}
        draft={s.draft}
        onPickStyle={s.pickStyle}
        onAppendWorld={s.appendWorld}
      />

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <SettingDraftPanel draft={s.draft} onChange={s.setDraft} />
        <SettingParsePanel parsed={s.parsed} />
      </div>
    </div>
  );
}
