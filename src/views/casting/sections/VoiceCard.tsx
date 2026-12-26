// 抽屉·音色卡：音色名 / 语速 / 情绪基线 + 保存与试听。状态由父层注入。
// P3 拆分自 views/CastingView.tsx，只移动不改逻辑。
import { Button, Card, Field, Input } from "../../../components/ui";
import { SubmitForecast } from "../../../components/SubmitForecast";

export type VoiceCardProps = {
  voiceName: string;
  voiceRate: string;
  voiceEmotion: string;
  voicePitch: string;
  voiceBusy: boolean;
  voiceMsg: string;
  onName: (v: string) => void;
  onRate: (v: string) => void;
  onEmotion: (v: string) => void;
  onPitch: (v: string) => void;
  onSave: () => void;
  onPreview: () => void;
};

export function VoiceCard(p: VoiceCardProps) {
  return (
    <Card className="space-y-2 p-3">
      <div className="pb-2 text-body font-semibold text-ink-100">音色</div>
      <div className="grid grid-cols-4 gap-1.5">
        <Field label="音色名">
          <Input className="text-micro" value={p.voiceName} placeholder="如 yixiaoling" onChange={(e) => p.onName(e.target.value)} />
        </Field>
        <Field label="语速">
          <Input className="text-micro" inputMode="decimal" value={p.voiceRate} onChange={(e) => p.onRate(e.target.value)} />
        </Field>
        <Field label="情绪基线">
          <Input className="text-micro" value={p.voiceEmotion} placeholder="如 平静" onChange={(e) => p.onEmotion(e.target.value)} />
        </Field>
        <Field label="音高">
          <Input
            className="text-micro"
            inputMode="decimal"
            value={p.voicePitch}
            placeholder="0（半音）"
            data-voice-pitch
            onChange={(e) => p.onPitch(e.target.value)}
          />
        </Field>
      </div>
      <SubmitForecast kind="tts" tasks={p.voiceBusy ? null : 1} unit="次" note="试听会合成一句固定样例台词" />
      <div className="flex gap-1.5">
        <Button size="sm" variant="primary" disabled={p.voiceBusy} title="保存为该角色采用的音色" onClick={p.onSave}>
          保存音色
        </Button>
        <Button size="sm" variant="outline" disabled={p.voiceBusy} title="用一句固定样例台词合成，不写镜头" onClick={p.onPreview}>
          试听
        </Button>
      </div>
      {p.voiceMsg ? <div className="break-all text-micro leading-4 text-ink-400">{p.voiceMsg}</div> : null}
      <p className="text-micro text-ink-600" data-voice-expr-note>
        语速本地后处理生效；情绪/音高仅在该语音通道明确支持时下发，不支持时界面会明确提示「仅记录、不下发」
      </p>
    </Card>
  );
}