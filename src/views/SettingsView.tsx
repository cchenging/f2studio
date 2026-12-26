/**
 * 设置页入口（spec §3：≤60 行，只做挂载转发）。
 * 逻辑在 `./settings/useSettings`，结构在 `./settings/SettingsShell`，四组内容各自一个面板。
 */
import { SettingsShell } from "./settings/SettingsShell";
import { useSettings } from "./settings/useSettings";

export function SettingsView({ onClose }: { onClose: () => void }) {
  const settings = useSettings();
  return <SettingsShell s={settings} onClose={onClose} />;
}
