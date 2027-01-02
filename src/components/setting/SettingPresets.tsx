import { Card, Field, SaveBadge } from "../ui";
import { Pick } from "./Pick";
import { WORLD_PRESETS } from "./presets";

/** 世界观模板预设卡：点一下追加文本，不直接落库（画面风格已在项目设定页风格库，不重复） */
export function SettingPresets({
  statusKey,
  draft,
  onAppendWorld,
}: {
  statusKey?: string;
  draft: string;
  onAppendWorld: (v: string) => void;
}) {
  return (
    <Card className="space-y-2.5 p-3">
      <Field label="世界观模板" hint="点选后补全，再入库">
        <div className="flex flex-wrap gap-1.5">
          {WORLD_PRESETS.map((v) => (
            <Pick
              key={v}
              label={v}
              active={draft.includes(v)}
              onClick={() => onAppendWorld(v)}
            />
          ))}
          <SaveBadge statusKey={statusKey} />
        </div>
      </Field>
    </Card>
  );
}
