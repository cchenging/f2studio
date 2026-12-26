/**
 * 常驻状态位（设置页 §6「改完不知道生效没有」）：
 * 三种状态固定占位，不靠 toast 一闪而过 —— 已保存·立即生效 / 已保存·下次生成生效 / 保存失败：原因。
 */
export function SaveState({
  saved,
  error,
  immediate = true,
}: {
  saved: boolean;
  error?: string;
  /** false = 这次改动要等下一次生成才生效（技能分配就是这种） */
  immediate?: boolean;
}) {
  if (error) {
    return (
      <span className="text-micro leading-4 tabular-nums text-red-400" title={error}>
        保存失败：{error}
      </span>
    );
  }
  if (!saved) {
    return <span className="text-micro leading-4 tabular-nums text-ink-600">未改动</span>;
  }
  return (
    <span className="text-micro leading-4 tabular-nums text-emerald-400/90">
      已保存 · {immediate ? "立即生效" : "下次生成生效"}
    </span>
  );
}
