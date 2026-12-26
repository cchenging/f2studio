import { Loader2, Upload } from "lucide-react";
import { assetUrl } from "../../../lib/api";
import { Button, Thumb } from "../../ui";

/** 抽屉段二：视角条与就地动作（补视角 / 上传实拍 / 换基准）。 */
export function DrawerViewBar({
  canGen,
  viewBusy,
  viewGroups,
  baseLabel,
  addView,
  adoptPhoto,
  uploadStill,
}: {
  canGen: boolean;
  viewBusy: any;
  viewGroups: any;
  baseLabel: any;
  addView: any;
  adoptPhoto: any;
  uploadStill: any;
}) {
  return (
    <>
              {canGen ? (
                <div className="mt-4 border-t border-white/8 pt-4">
                  <div className="flex items-center gap-2">
                    <span className="text-micro font-medium text-ink-300">视角</span>
                    {baseLabel ? <span className="text-micro text-ink-500">基准：{baseLabel}</span> : null}
                    <span className="min-w-2 flex-1" />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-micro"
                      disabled={viewBusy}
                      onClick={() => void addView()}
                    >
                      {viewBusy ? <Loader2 size={13} /> : null}
                      补视角
                    </Button>
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-micro" onClick={() => void uploadStill()}>
                      <Upload size={13} />
                      上传实拍图
                    </Button>
                  </div>

                  <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                    {viewGroups.map((g: any) => {
                      const first = g.items[0];
                      return (
                        <div key={g.key} className="w-[56px] shrink-0">
                          {first ? (
                            <button
                              type="button"
                              title={`把「${g.label}」设为参考图基准`}
                              onClick={() => void adoptPhoto(first.id)}
                              className="f2-focus block overflow-hidden rounded-ctl ring-1 ring-white/0 transition-colors hover:ring-white/20"
                            >
                              <Thumb
                                src={assetUrl(first.path)}
                                width={56}
                                height={56}
                                rounded="rounded-ctl"
                                className="h-14 w-14"
                                placeholder=""
                              />
                            </button>
                          ) : (
                            <div className="flex h-14 w-14 items-center justify-center rounded-ctl border border-dashed border-white/12 text-micro text-ink-600">
                              空
                            </div>
                          )}
                          <div className="mt-1 truncate text-center text-micro text-ink-500">{g.label}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
    </>
  );
}
