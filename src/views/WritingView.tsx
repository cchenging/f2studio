/**
 * 编剧部（项目级工作台）：两个 tab 合并了原来的「筹备」页与「剧本」页。
 *
 * - Tab A「立项与规划」＝AI 起题（项目配置页常驻卡）→ 分集规划（含建集）；设定已迁到「项目设定」。
 *   逻辑整段搬运自原 src/views/PrepView.tsx（该文件已于 2026-12-16 删除，内容只此一份）。
 * - Tab B「剧本正文」＝原 ScriptView 全部能力：页内选集、大纲、正文编辑、剧本体检、AI 修改台账、
 *   定稿锁（episode.status="locked"，见 lib/episodeLock.ts）、批量执行。整段搬运自原 src/views/ScriptView.tsx（已删除）。
 *
 * 首屏即操作区：有未定稿的集默认落「剧本正文」，否则落「立项与设定」；
 * 外壳（开工清单）带 f2studio.prepStep 跳进来时强制落「立项与设定」对应步。
 * 定稿后提示「下一步：角色与场景」，用 f2-goto 跳 casting。
 */
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { isLocked } from "../lib/episodeLock";
import { readPrepStepRequest, type Step } from "../lib/writing/shared";
import { useApp } from "../store";
import { Button } from "../components/ui";
import { EpisodeManageModal } from "./writing/sections/EpisodeManageModal";
import { PrepSection } from "./writing/sections/PrepSection";
import { ScriptSection } from "./writing/sections/ScriptSection";

export { EpisodeManageModal };

function gotoCasting() {
  window.dispatchEvent(new CustomEvent("f2-goto", { detail: "casting" }));
}

export function WritingView({ initialTab }: { initialTab?: "setup" | "script" } = {}) {
  const { episodes } = useApp();

  const [tab, setTab] = useState<"setup" | "script">(initialTab ?? "setup");
  /** 外壳「去建集」带 f2studio.prepStep 跳进来：只读一次（read 内部即清除），并强制落 Tab A 对应步 */
  const [prepStep] = useState<Step | null>(() => readPrepStepRequest());
  const forcedPrep = useRef(prepStep !== null || initialTab !== undefined);

  /** 外部（项目内流程标签：项目配置 / 剧本创作）切换时同步落位 */
  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  /** 首屏自动落位只在第一次拿到非空集表时决定一次，之后不再自动切换（不打断正在写字的用户） */
  const [tabDecided, setTabDecided] = useState(false);
  useEffect(() => {
    if (tabDecided || forcedPrep.current) return;
    if (episodes.length === 0) return;
    setTabDecided(true);
    setTab(episodes.some((e) => !isLocked(e)) ? "script" : "setup");
  }, [tabDecided, episodes]);

  /** Tab B → 角色与场景的衔接提示：定稿即亮，可关 */
  const [castingHint, setCastingHint] = useState(false);
  const handleLockChange = (locked: boolean) => setCastingHint(locked);

  return (
    <div className="space-y-3">
      {/* 页名与页内切换一律交给顶栏流程条（项目配置 / 剧本创作两格），这里不再写第二套 */}
      <div className="flex flex-wrap items-center gap-2">
        {castingHint ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-emerald-950/25 px-3 py-1 text-micro text-emerald-300">
            <Check size={13} />
            <span className="font-medium">本集剧本已定稿</span>
            <span className="text-emerald-400/90">下一步：角色与场景</span>
            <Button size="sm" variant="primary" title="带当前项目跳到角色与场景" onClick={gotoCasting}>
              去角色与场景 <ArrowRight size={12} />
            </Button>
            <Button size="sm" variant="ghost" title="收起这条提示" onClick={() => setCastingHint(false)}>
              知道了
            </Button>
          </div>
        ) : null}
      </div>

      {/* 两个 tab 都保持挂载、用 hidden 切换：Tab B 里没保存的正文在换 tab 时不丢 */}
      <div className={tab === "setup" ? "" : "hidden"}>
        <PrepSection initialStep={prepStep} onGotoScript={() => setTab("script")} />
      </div>
      <div className={tab === "script" ? "" : "hidden"}>
        <ScriptSection onGotoPrep={() => setTab("setup")} onLockChange={handleLockChange} />
      </div>
    </div>
  );
}
