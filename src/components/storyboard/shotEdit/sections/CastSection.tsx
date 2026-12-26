/** ④b 角色定妆（P7-3）：入口在这里，抽屉里做具体操作 */
import { Users } from "lucide-react";
import { Button, toast } from "../../../ui";
import { ACTIONS } from "../../../../lib/actions";
import type { Shot } from "../../../../lib/api";

export function CastSection({
  editing,
  shots,
  openCast,
}: {
  editing: Partial<Shot> | null;
  shots: Shot[];
  openCast: (s: Shot) => void;
}) {
  return (
        <section className="space-y-2">
          <h4 className="text-micro font-medium tracking-wider text-ink-500">角色参考图</h4>
          <div className="flex flex-wrap items-center gap-2 text-micro leading-5">
            <Button
              size="sm"
              variant="ghost"
              disabled={!editing?.id}
              onClick={() => {
                const s = editing?.id ? shots.find((x) => String(x.id) === String(editing.id)) : undefined;
                if (!s) {
                  toast({ text: "先保存镜头，再打开定妆抽屉", tone: "warn" });
                  return;
                }
                openCast(s);
              }}
              title={
                editing?.id
                  ? "打开定妆抽屉：角色就绪灯 / 参考图状态 / 照片墙 / 参考集预览，就地补提示词、出三视图、选图设为参考图"
                  : "先保存镜头（新镜头还没有 id）"
              }
            >
              <Users size={12} /> {ACTIONS.cast.label}
            </Button>
            <span className="text-ink-500">
              出图前先看这里的「参考集预览」：参考集为空的镜头出的图会被标「图为草案」，不进合成。
            </span>
          </div>
        </section>
  );
}
