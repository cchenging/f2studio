/**
 * 统一体检中心（D-04 / G-14）：分镜页、资产页、合成页、进入「拆镜头」前。
 *
 * 这是**唯一**允许渲染素材状态词的地方：词来自 lib/health/tokens.ts，清单来自
 * lib/health/report.ts 的 buildHealthItems，各界面只负责把数据喂进去。
 * 不允许再在别处写「草稿图 / 草案 / 参考待绑定 / 缺参考图 / 提示词过期」这类同义说法。
 *
 * 两种形态：
 * - `bar`：一行紧凑 chips（词 + 数量），点 chip 直接跳去修；
 * - `panel`：展开清单，每条一行「词 · 对象 · 成因 · 修复按钮」。
 */
import { Button } from "../ui";
import { cn } from "../../lib/utils";
import { groupHealth, type HealthItem } from "../../lib/health/report";
import type { HealthCode } from "../../lib/health/tokens";
import { ReasonChip } from "./UnavailableReason";

type Goto = "script" | "storyboard" | "assets" | "shoot" | "casting";

/** 统一跳转：App.tsx 监听 f2-goto，detail 会经 normalizeWorkspaceKey 归一旧 key */
export function gotoWorkspace(key: string) {
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: key }));
}

export function HealthCenter({
  items,
  variant = "panel",
  onFix,
  onGoto = gotoWorkspace,
  emptyText = "逐项都对上了，没有要修的地方",
  title = "体检",
  className,
}: {
  items: readonly HealthItem[];
  variant?: "bar" | "panel";
  /** 传了就用它处理修复点击（例如先切 tab 再定位），否则按词表 goto 跳工作区 */
  onFix?: (code: HealthCode, item?: HealthItem) => void;
  onGoto?: (key: string) => void;
  emptyText?: string;
  title?: string;
  className?: string;
}) {
  const groups = groupHealth(items);

  if (variant === "bar") {
    return (
      <div
        className={cn(
          "flex flex-wrap items-center gap-1.5 rounded-md border border-ink-800 bg-ink-950/40 px-2 py-1.5",
          className,
        )}
      >
        <span className="mr-1 text-micro font-medium tracking-wider text-ink-500">{title}</span>
        {groups.length === 0 ? (
          <span className="text-micro text-emerald-300">{emptyText}</span>
        ) : (
          groups.map((g) => (
            <ReasonChip
              key={g.code}
              code={g.code}
              items={g.items}
              fix={onFix ? () => onFix(g.code, g.items[0]) : () => onGoto(g.goto)}
              label={
                <>
                  <span>{g.word}</span>
                  <span className="text-ink-400">{g.count}</span>
                </>
              }
              className="px-2 py-1 text-micro"
            />
          ))
        )}
      </div>
    );
  }

  return (
    <div className={cn("space-y-1.5 rounded-md border border-ink-800 bg-ink-950/40 px-2 py-1.5", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-micro font-medium tracking-wider text-ink-500">{title}</span>
        {groups.length === 0 ? <span className="text-micro text-emerald-300">{emptyText}</span> : null}
        {groups.map((g) => (
          <ReasonChip
            key={g.code}
            code={g.code}
            items={g.items}
            fix={onFix ? () => onFix(g.code, g.items[0]) : () => onGoto(g.goto)}
            label={`${g.word} ${g.count}`}
            className="px-1.5 py-0.5 text-micro"
          />
        ))}
      </div>
      {groups.map((g) => (
        <div key={g.code} className="space-y-1 border-t border-ink-800 pt-1.5">
          <div className="flex items-center gap-2">
            <span className="text-micro text-ink-200">{g.word}</span>
            <span className="text-micro text-ink-500">{g.count} 项</span>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto h-6 px-1.5 text-micro"
              onClick={() => (onFix ? onFix(g.code, g.items[0]) : onGoto(g.goto))}
            >
              {g.fix}
            </Button>
          </div>
          <ul className="space-y-0.5">
            {g.items.slice(0, 8).map((it, i) => (
              <li key={`${it.code}-${it.object}-${i}`} className="break-words text-micro leading-5 text-ink-500">
                <span className="text-ink-300">{it.object}</span> · {it.detail}
              </li>
            ))}
            {g.items.length > 8 ? (
              <li className="text-micro text-ink-600">另有 {g.items.length - 8} 项同类问题（同上口径）</li>
            ) : null}
          </ul>
        </div>
      ))}
    </div>
  );
}

export type HealthCenterProps = {
  items: readonly HealthItem[];
  variant?: "bar" | "panel";
};