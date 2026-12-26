/**
 * 任务台账 tab · 空态（无任何记录 / 筛选后为空 两种口径）。
 */
import { Button, EmptyState } from "../../../../components/ui";
import type { JobsTableProps } from "./types";

export function JobsEmpty({
  scopedRows,
  filter,
  onFilter,
}: Pick<JobsTableProps, "scopedRows" | "filter" | "onFilter">) {
  if (scopedRows.length === 0) {
    return (
      <EmptyState
        title="还没有任务记录"
        desc="在「视频生成」执行出图 / 视频 / 配音后，任务会出现在这里"
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "shoot" }))}
            >
              去视频生成
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => window.dispatchEvent(new CustomEvent("f2-goto", { detail: "storyboard" }))}
            >
              去分镜制作
            </Button>
          </div>
        }
      />
    );
  }

  /* 有记录但当前筛选为空：明确说是筛选滤掉了，别让用户以为任务丢了 */
  return (
    <EmptyState
      title={filter === "problem" ? "当前范围内没有需处理的记录" : "当前筛选下没有记录"}
      desc={
        filter === "problem"
          ? "出图 / 视频 / 配音 / 合成任务全部正常。切到「全部」可以看完整历史。"
          : "切到「全部」查看当前范围的全部任务记录。"
      }
      action={
        <Button size="sm" variant="outline" onClick={() => onFilter("all")}>
          查看全部 {scopedRows.length} 条
        </Button>
      }
    />
  );
}