import { Film, Plus, Wand2 } from "lucide-react";
import { assetUrl } from "../../lib/api";
import { Button } from "../ui";
import { ShotWorkbench } from "./ShotWorkbench";
import { ShotCard } from "./ShotCard";
import { ShotControls } from "./ShotControls";
import { ShotDrawer } from "./ShotDrawer";
import { ShotGrid } from "./ShotGrid";
import { ACTIONS, actionLabel } from "../../lib/actions";

/** 分镜列表区（从 StoryboardView 外提）：空态 / 行卡片视图 / 网格 + 抽屉视图。 */
export interface ShotListAreaProps {
  shots: any;
  view: any;
  episode: any;
  chars: any;
  /** 项目道具：分镜卡手动补绑 */
  propsList?: { id: string; name: string }[];
  selId: any;
  setSelId: any;
  imgBusy: any;
  badgesOf: any;
  submitImageTask: any;
  setEditing: any;
  submitVideoTask: any;
  /** 2026-12-28 用户拍板：工作台生视频免确认直提（后台写回提示词），不经预览弹窗 */
  onGenVideo?: (s: any) => void;
  /** 已有视频的镜头 → 打开视频预览弹窗 */
  setVideoOpen?: (v: { src: string; title: string; shotId?: string; indexNo?: number } | null) => void;
  move: any;
  removeShot: any;
  patchShot: any;
  openCast: any;
  drawerShot: any;
  drawerIdx: any;
  setDrawerShotId: any;
  blankShot: any;
  setView: any;
  canAutoSplit?: boolean;
  onAutoSplit?: () => void;
  onGoScript?: () => void;
}

export function ShotListArea(props: ShotListAreaProps) {
  const {
    shots,
    view,
    episode,
    chars,
  propsList,
    selId,
    setSelId,
    imgBusy,
    badgesOf,
    submitImageTask,
    setEditing,
    submitVideoTask,
    onGenVideo,
  setVideoOpen,
    move,
    removeShot,
    patchShot,
    openCast,
    drawerShot,
    drawerIdx,
    setDrawerShotId,
    blankShot,
    setView,
    canAutoSplit,
    onAutoSplit,
    onGoScript,
  } = props;

  return (
    <>
      {view === "workbench" && shots.length > 0 ? (
        <ShotWorkbench
          shots={shots}
          selId={selId}
          setSelId={setSelId}
          episode={episode}
          chars={chars}
          propsList={propsList}
          imgBusy={imgBusy}
          submitImageTask={submitImageTask}
          submitVideoTask={submitVideoTask}
          onGenVideo={onGenVideo}
          setVideoOpen={setVideoOpen}
          setEditing={setEditing}
          patchShot={patchShot}
          openCast={openCast}
          move={move}
          removeShot={removeShot}
        />
      ) : null}
  {shots.length === 0 ? (
    <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-ink-700 bg-ink-950/20 px-6 py-12">
      {/* 虚线 9:16 剪影 */}
      <div className="mb-4 flex h-[192px] w-[108px] items-center justify-center rounded-md border border-dashed border-ink-700 bg-ink-900/40">
        <Film size={22} className="text-ink-600" />
      </div>
      <div className="text-body font-medium text-ink-200">这一集还没有镜头</div>
      <div className="mt-1 max-w-[460px] text-center text-note leading-5 text-ink-500">
        单镜目标 1.5-8 秒；超过 8 秒的连续动作要拆成两个镜头。可以先让 AI 按剧本拆，也可以手动加镜。
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Button
          variant="primary"
          disabled={!canAutoSplit}
          onClick={() => onAutoSplit?.()}
        >
          <Wand2 size={14} /> {ACTIONS.autoShot.label}
        </Button>
        <Button onClick={() => setEditing(blankShot(episode.id, 1))}>
          <Plus size={14} /> 手动加镜
        </Button>
      </div>
      {!canAutoSplit ? (
        <div className="mt-2 text-micro text-amber-400/90">
          剧本正文为空，AI 拆镜得不到镜头。
          <button className="ml-1 underline" onClick={() => onGoScript?.()}>
            去剧本页补正文
          </button>
        </div>
      ) : null}
    </div>
  ) : view === "table" ? (
    <div className="space-y-2.5">
      {shots.map((s: any, i: any) => (
        <div key={s.id} id={`shot-${s.id}`}>
          <ShotCard
            shot={s}
            index={i}
            episode={episode}
            badges={badgesOf(s, episode)}
            focused={selId === s.id}
            recasting={!!imgBusy[String(s.id)]}
            onRecast={() => submitImageTask(s)}
            onAdvanced={() => setEditing(s)}
            onGenerateVideo={() => submitVideoTask(s)}
            onPlayVideo={
              String(s.video_path ?? "").trim() && setVideoOpen
                ? () =>
                    setVideoOpen({
                      src: assetUrl(s.video_path),
                      title: `镜头 ${String(s.index_no)} · 视频预览`,
                      shotId: String(s.id),
                      indexNo: Number(s.index_no),
                    })
                : undefined
            }
            menu={
              <details className="relative">
                <summary
                  className="f2-focus list-none cursor-pointer rounded px-1 text-body leading-none text-ink-400 hover:text-ink-200"
                  title="更多操作：上移 / 下移 / 删除本镜"
                >
                  ⋮
                </summary>
                <div className="absolute right-0 z-20 mt-1 w-28 rounded-md border border-ink-700 bg-ink-900 py-1 text-note shadow-xl">
                  <button
                    type="button"
                    className="block w-full px-2 py-1 text-left hover:bg-ink-850"
                    onClick={() => void move(s, -1)}
                  >
                    上移
                  </button>
                  <button
                    type="button"
                    className="block w-full px-2 py-1 text-left hover:bg-ink-850"
                    onClick={() => void move(s, 1)}
                  >
                    下移
                  </button>
                  <button
                    type="button"
                    className="block w-full px-2 py-1 text-left text-red-400 hover:bg-ink-850"
                    onClick={() => void removeShot(s)}
                  >
                    删除本镜
                  </button>
                </div>
              </details>
            }
          >
            <ShotControls
              shot={s}
              index={i}
              shots={shots}
              characters={chars}
                propOptions={propsList}
              onPatch={(patch) => void patchShot(s, patch)}
              onOpenAssets={() => openCast(s)}
            />
          </ShotCard>
        </div>
      ))}
    </div>
  ) : view === "grid" ? (
    <>
      <ShotGrid
        shots={shots}
        focusId={selId}
        busyIds={imgBusy}
        badgesOf={(x) => badgesOf(x, episode)}
        onOpen={(x) => setDrawerShotId(String(x.id))}
        onFocus={(x) => setSelId(x.id)}
      />
      <ShotDrawer
        open={!!drawerShot}
        shot={drawerShot}
        index={drawerIdx}
        episode={episode}
        badges={drawerShot ? badgesOf(drawerShot, episode) : []}
        onClose={() => setDrawerShotId("")}
        onAdvanced={() => {
          if (drawerShot) setEditing(drawerShot);
        }}
      >
        {drawerShot ? (
          <ShotControls
            shot={drawerShot}
            index={drawerIdx}
            shots={shots}
            characters={chars}
                propOptions={propsList}
            onPatch={(patch) => void patchShot(drawerShot, patch)}
            onOpenAssets={() => openCast(drawerShot)}
          />
        ) : null}
      </ShotDrawer>
    </>
  ) : null}

    </>
  );
}
