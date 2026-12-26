import { Loader2, Sparkles, Trash2 } from "lucide-react";
import { cn } from "../../../lib/utils";
import { Button, Field, Textarea } from "../../ui";
import { ACTIONS, actionLabel } from "../../../lib/actions";
import { VIDEO_TAGS, type LiteKind, type LiteRow } from "../shared";

/** 抽屉段三：编辑与操作（视频归类 / 描述与提示词 / 出图）。 */
export function DrawerEdit({
  openRow,
  kind,
  busy,
  draft,
  setDraft,
  confirmDel,
  setConfirmDel,
  descLabel,
  genOne,
  removeItem,
  removeVideo,
  setVideoTag,
}: {
  openRow: LiteRow;
  kind: LiteKind;
  busy: any;
  draft: any;
  setDraft: any;
  confirmDel: any;
  setConfirmDel: any;
  descLabel: string;
  genOne: any;
  removeItem: any;
  removeVideo: any;
  setVideoTag: any;
}) {
  return (
    <>
              <div className="mt-4 border-t border-white/8 pt-4">
                {kind === "video" ? (
                  <>
                    <Field label="备注">
                      <Textarea
                        rows={3}
                        value={draft.desc}
                        placeholder="这条参考拍的是什么、用在哪类镜头"
                        onChange={(e) => setDraft((d: any) => ({ ...d, desc: e.target.value }))}
                      />
                    </Field>
                    <div className="mt-3">
                      <span className="block text-micro font-medium text-ink-300">归类</span>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {VIDEO_TAGS.map((t: any) => {
                          const on = openRow.tags.split(/[,，\s]+/).includes(t.key);
                          return (
                            <button
                              key={t.key}
                              type="button"
                              onClick={() => void setVideoTag(t.key)}
                              className={cn(
                                "f2-focus h-7 rounded-ctl px-2 text-micro transition-colors",
                                on ? "bg-ember-500 text-ink-950" : "bg-ink-850 text-ink-300 hover:bg-ink-800 hover:text-ink-100",
                              )}
                            >
                              {t.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="mt-4 flex items-center gap-2">
                      <Button variant="danger" size="sm" className="h-8 px-2 text-micro" onClick={() => void removeVideo()}>
                        <Trash2 size={13} />
                        {confirmDel ? "确认删除" : "删除"}
                      </Button>
                      {confirmDel ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDel(false)}
                          className="f2-focus h-8 px-2 text-micro text-ink-400 hover:text-ink-100"
                        >
                          取消
                        </button>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="mb-3 flex items-center gap-2">
                      <Button
                        variant="danger"
                        size="sm"
                        className="h-8 px-2 text-micro"
                        onClick={() => void removeItem()}
                      >
                        <Trash2 size={13} />
                        {confirmDel ? "确认删除" : "删除这个资产"}
                      </Button>
                      {confirmDel ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDel(false)}
                          className="f2-focus h-8 px-2 text-micro text-ink-400 hover:text-ink-100"
                        >
                          取消
                        </button>
                      ) : null}
                    </div>
                    <Field label={descLabel}>
                      <Textarea
                        rows={3}
                        value={draft.desc}
                        placeholder={kind === "location" ? "这是什么地方、什么光线、什么气氛" : "这个道具长什么样、在剧里干什么用"}
                        onChange={(e) => setDraft((d: any) => ({ ...d, desc: e.target.value }))}
                      />
                    </Field>
                    <div className="mt-3">
                      <Field label="提示词" hint="出图时的画面基准，改完自动保存">
                        <Textarea
                          rows={5}
                          value={draft.prompt}
                          placeholder="外观、材质、色彩、构图等稳定不变的描述"
                          onChange={(e) => setDraft((d: any) => ({ ...d, prompt: e.target.value }))}
                        />
                      </Field>
                      <p className="mt-1 text-micro leading-4 text-ink-500">
                        提示词缺 → 补提示词后可出图；设定（appearance）只作为补提示词的原料
                      </p>
                    </div>
                    <div className="mt-4">
                      <Button
                        variant="primary"
                        size="sm"
                        className="h-8 px-3 text-body"
                        disabled={busy}
                        onClick={() => void genOne(openRow.id)}
                      >
                        {busy ? <Loader2 size={13} /> : <Sparkles size={13} />}
                        {!openRow.anchorReady ? `先${ACTIONS.fillPrompt.label}再${ACTIONS.genImage.label}` : openRow.ready ? actionLabel("genImage", "regen") : ACTIONS.genImage.label}
                      </Button>
                    </div>
                  </>
                )}
              </div>
    </>
  );
}
