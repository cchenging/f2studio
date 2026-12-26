import { Card, Field, SaveBadge } from "../ui";
import { Pick } from "./Pick";
import { STYLE_PRESETS, WORLD_PRESETS } from "./presets";

/** 风格与世界观模板预设卡：点一下写入 / 追加，不直接落库。 */
export function SettingPresets({
  statusKey,
  styleDraft,
  draft,
  onPickStyle,
  onAppendWorld,
}: {
  statusKey?: string;
  styleDraft: string;
  draft: string;
  onPickStyle: (v: string) => void;
  onAppendWorld: (v: string) => void;
}) {
  return (
      <Card className="space-y-2.5 p-3">
        <Field label="画面风格" hint="点一下写入项目画风前缀，出图与生视频都按它走">
          <div className="flex flex-wrap gap-1.5">
            {STYLE_PRESETS.map((v) => (
              <Pick key={v} label={v} active={styleDraft.trim() === v} onClick={() => void onPickStyle(v)} />
            ))}
            <SaveBadge statusKey={statusKey} />
          </div>
        </Field>
        <Field label="世界观模板" hint="点一个当起点，再让模型补人物与道具；点「设定入库」才算定下来">
          <div className="flex flex-wrap gap-1.5">
            {WORLD_PRESETS.map((v) => (
              <Pick
                key={v}
                label={v}
                active={draft.includes(v)}
                onClick={() => onAppendWorld(v)}
              />
            ))}
          </div>
        </Field>
      </Card>
  );
}
