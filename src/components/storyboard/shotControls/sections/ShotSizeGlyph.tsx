/** ShotSizeGlyph：景别/机位/运镜的迷你示意图（SVG 手绘，无外部素材）。
 *  2026-12-28 用户拍板：镜头信息紧凑网格 + 选择时浮现示意小图，让小白一眼看懂「近景大概什么样」。 */

/** 9:16 竖幅小画框里画一个「人」的简笔：头 + 肩身；scale 控制人物大小表达景别。 */
function Person({ cx, cy, s, opacity = 1 }: { cx: number; cy: number; s: number; opacity?: number }) {
  const headR = 6 * s;
  const bodyH = 16 * s;
  const shoulderW = 16 * s;
  return (
    <g opacity={opacity} stroke="currentColor" strokeWidth={Math.max(1, 1.4 * Math.min(s, 1.6))} fill="none" strokeLinecap="round">
      <circle cx={cx} cy={cy - bodyH / 2 - headR} r={headR} />
      <path d={`M ${cx - shoulderW / 2} ${cy + bodyH / 2} Q ${cx - shoulderW / 2} ${cy - bodyH / 2} ${cx} ${cy - bodyH / 2} Q ${cx + shoulderW / 2} ${cy - bodyH / 2} ${cx + shoulderW / 2} ${cy + bodyH / 2}`} />
    </g>
  );
}

/** 景别示意：人物在画框里的大小 = 景别 */
const SIZE_S: Record<string, number> = {
  大远景: 0.28, 远景: 0.4, 全景: 0.62, 中景: 0.95, 近景: 1.5, 特写: 2.3, 大特写: 3.2,
};

export function SizeGlyph({ size }: { size: string }) {
  const s = SIZE_S[size] ?? 0.95;
  return (
    <svg viewBox="0 0 64 64" className="h-full w-full text-ink-300">
      <rect x="14" y="4" width="36" height="56" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" />
      <Person cx={32} cy={size === "特写" || size === "大特写" ? 30 : 36} s={s} />
      {size === "大特写" ? <circle cx="32" cy="26" r="12" fill="none" stroke="currentColor" strokeOpacity="0.5" strokeDasharray="2 3" /> : null}
    </svg>
  );
}

/** 机位示意：小人眼睛相对被摄体的位置/角度 */
export function CameraPosGlyph({ pos }: { pos: string }) {
  return (
    <svg viewBox="0 0 64 64" className="h-full w-full text-ink-300">
      <Person cx={32} cy={40} s={0.9} opacity={0.9} />
      {(() => {
        switch (pos) {
          case "平视侧面":
            return <circle cx="52" cy="24" r="3.4" fill="currentColor" />;
          case "过肩":
            return (
              <g>
                <Person cx={14} cy={46} s={1.5} opacity={0.4} />
                <circle cx="52" cy="24" r="3.4" fill="currentColor" />
              </g>
            );
          case "主观视角":
            return (
              <g>
                <circle cx="24" cy="12" r="2.4" fill="currentColor" opacity="0.7" />
                <circle cx="40" cy="12" r="2.4" fill="currentColor" opacity="0.7" />
              </g>
            );
          case "背面":
            return <circle cx="32" cy="12" r="3.4" fill="currentColor" opacity="0.8" />;
          case "俯拍":
          case "高角度":
            return (
              <g>
                <circle cx="46" cy="10" r="3.4" fill="currentColor" />
                <path d="M 44 14 L 34 34 M 48 14 L 38 36" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 2" fill="none" />
              </g>
            );
          case "仰拍":
          case "低角度":
            return (
              <g>
                <circle cx="16" cy="56" r="3.4" fill="currentColor" />
                <path d="M 18 52 L 28 36 M 14 52 L 26 38" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 2" fill="none" />
              </g>
            );
          default:
            return <circle cx="52" cy="26" r="3.4" fill="currentColor" />;
        }
      })()}
    </svg>
  );
}

/** 运镜示意：画框 + 运动箭头 */
export function CameraMoveGlyph({ move }: { move: string }) {
  const arrow = (d: string) => <path d={d} stroke="currentColor" strokeWidth="1.8" fill="none" markerEnd="url(#arr)" strokeLinecap="round" />;
  return (
    <svg viewBox="0 0 64 64" className="h-full w-full text-ink-300">
      <defs>
        <marker id="arr" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" />
        </marker>
      </defs>
      <rect x="14" y="10" width="36" height="44" rx="3" fill="none" stroke="currentColor" strokeOpacity="0.35" />
      <Person cx={32} cy={36} s={0.7} />
      {move === "推" ? arrow("M 32 54 L 32 44 M 24 54 L 28 46 M 40 54 L 36 46") : null}
      {move === "拉" ? arrow("M 32 44 L 32 54 M 24 46 L 28 54 M 40 46 L 36 54") : null}
      {move === "摇" ? arrow("M 18 32 Q 32 22 46 32") : null}
      {move === "移" ? arrow("M 18 58 L 46 58") : null}
      {move === "跟" ? arrow("M 46 58 L 20 58") : null}
      {move === "升降" ? arrow("M 56 20 L 56 46 M 52 24 L 56 18 L 60 24 M 52 42 L 56 48 L 60 42") : null}
      {move === "固定" ? <circle cx="32" cy="32" r="2.6" fill="currentColor" opacity="0.6" /> : null}
    </svg>
  );
}
