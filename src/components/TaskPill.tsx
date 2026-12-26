/** 右上角「消息中心」（原任务胶囊）。装配层：状态在 useTaskPill，浮层与行在 taskPill/sections。 */
/**
 * 右上角「消息中心」（原任务胶囊）。
 *
 * 入口只留一个铃铛 + 数字角标；角标数 = 待确认 / 失败里「还没读过」的条数：
 * 点某条即标已读、减 1，头部「全部已读」一键清零，已读状态落 localStorage。
 * 只有跑着的任务、没有未读时，角标位换成呼吸白点。
 *
 * 一条消息必须能自证「这是哪一集、哪个项目、哪个镜头或哪个人物、哪张图」——
 * 所以每行是「真实缩略图 + 两行文字」，不是一个小图标加一串 id 尾巴：
 *   第一行：目标（人物 · 陈小满 / 第 4 镜 / 整集合成）+ 状态词
 *   第二行：项目 · 第 2 集 标题 · 目标
 *   第三行：任务类型 · 真实耗时（秒级）· 时刻，动作（取消 / 重试）在右端
 * 归属字段全部来自后端 task_list 的 ctx_* 计算结果，取不到就是空，不猜。
 *
 * 进度口径（诚实边界）：job 表没有上游进度字段。
 *   执行中 → 卡片式细条 + 逐秒走字，宽度按同类历史均值折算、封顶 96%；
 *   G-11 起按同类历史均值补「还需 X」/「已超均值」估算；
 *   完成 → 只给「耗时 38s」，**不给 100%，也不给任何百分比数字**。
 */
import { useTaskPill } from "./taskPill/useTaskPill";
import { BellButton } from "./taskPill/sections/BellButton";
import { MessagePanel } from "./taskPill/sections/MessagePanel";

export function TaskPill({ onGoto, onGotoReview }: { onGoto: () => void; onGotoReview: () => void }) {
  const pill = useTaskPill();
  return (
    <div ref={pill.boxRef} className="relative">
      <BellButton
        open={pill.open}
        unread={pill.unread}
        running={pill.stats.running}
        queued={pill.stats.queued}
        onToggle={() => pill.setOpen((o) => !o)}
      />
      {pill.open ? (
        <MessagePanel
          stats={pill.stats}
          unread={pill.unread}
          tip={pill.tip}
          feed={pill.feed}
          seen={pill.seen}
          busy={pill.busy}
          now={pill.now}
          avgSec={pill.avgSec}
          onClose={() => pill.setOpen(false)}
          onMarkAllRead={pill.markAllRead}
          onMarkRead={pill.markRead}
          onCancel={pill.cancelOne}
          onRetry={pill.retryOne}
          onGoto={onGoto}
          onGotoReview={onGotoReview}
        />
      ) : null}
    </div>
  );
}
