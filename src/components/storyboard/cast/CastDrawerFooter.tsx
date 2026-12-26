import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "../../ui";

/** 抽屉底部：关闭 / 重新读取。 */
export function CastDrawerFooter({
  castAct,
  castBusy,
  castFocus,
  closeCast,
  loadCastAgg,
}: {
  castAct: any;
  castBusy: any;
  castFocus: any;
  closeCast: any;
  loadCastAgg: any;
}) {
  return (
      <>
        <Button variant="ghost" disabled={!!castAct} onClick={closeCast}>
          关闭
        </Button>
        <Button variant="ghost" disabled={castBusy || !!castAct} onClick={() => void loadCastAgg(castFocus)}>
          {castBusy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} 重新读取
        </Button>
      </>
  );
}
