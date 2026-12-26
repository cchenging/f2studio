/** 已有配音：音频播放器 + 时长；G-20 追加逐句分轨清单、表达参数状态与口型时间码 */
import { assetUrl, type Shot } from "../../../../lib/api";
import {
  expressionStatusText,
  expressionTone,
  lipSyncText,
  parseVoiceTracks,
  trackTitle,
  trackVoiceText,
} from "../../../../lib/voiceExpression";
import { Row } from "../Row";

export function VoiceRow({ shot }: { shot: Shot }) {
  const doc = parseVoiceTracks(shot.audio_tracks);
  const tracks = doc?.tracks ?? [];
  const exprText = expressionStatusText(doc?.expression);
  const tone = expressionTone(doc?.expression);
  return (
    <>
      {String(shot.audio_path ?? "").trim() ? (
        <Row label="配音">
          <audio controls preload="none" src={assetUrl(shot.audio_path)} className="h-8 max-w-[260px]" />
          <span className="text-note tabular-nums text-ink-500">
            {shot.audio_duration ? `${Number(shot.audio_duration).toFixed(1)}s` : "—"}
          </span>
        </Row>
      ) : null}

      {doc ? (
        <Row label="对白分轨" hint="多角色台词按角色自动逐句合成，每段独立可试听；表达参数不支持时明确提示">
          <div className="min-w-0 flex-1 space-y-1" data-voice-track-panel data-voice-track-count={tracks.length}>
            <div
              className={tone === "ok" ? "text-micro text-emerald-300" : "text-micro text-amber-300"}
              data-voice-expression
              data-voice-expression-enabled={doc.expression?.enabled ? "1" : "0"}
              title={doc.expression?.note ?? exprText}
            >
              {exprText}
            </div>
            {tracks.map((t) => (
              <div
                key={`${t.index}-${t.path ?? ""}`}
                className="flex min-w-0 flex-wrap items-center gap-1 rounded border border-ink-800 bg-ink-950/50 px-1.5 py-1"
                data-voice-track
                data-voice-track-index={t.index}
                data-voice-track-speaker={String(t.speaker ?? "")}
                data-voice-track-voice={String(t.voice ?? "")}
                data-voice-track-time={`${t.start_sec ?? 0}-${t.end_sec ?? 0}`}
                data-voice-track-path={String(t.path ?? "")}
              >
                <span className="text-note text-ink-200" data-voice-track-title>{trackTitle(t)}</span>
                <span className="text-micro text-ink-500" data-voice-track-params>{trackVoiceText(t)}</span>
                {t.path ? (
                  <audio controls preload="none" src={assetUrl(t.path)} className="h-7 max-w-[190px]" data-voice-track-audio />
                ) : null}
                <span className="max-w-full truncate text-micro text-ink-400" title={t.text} data-voice-track-text>
                  {t.text}
                </span>
              </div>
            ))}
            <div className="text-micro text-ink-600" data-voice-lip>
              {lipSyncText(doc)}
              {doc.mixed ? ` · 已拼接为单条配音（分轨 ${tracks.length} 段）` : " · 单段配音"}
            </div>
          </div>
        </Row>
      ) : null}
    </>
  );
}
