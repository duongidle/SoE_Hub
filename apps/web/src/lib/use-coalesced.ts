import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { notify } from "@/components/ui/toast";
import { errorMessage } from "@/components/ui/form";
import { coalescer, type Box } from "./coalesce";

/**
 * Trường một-bấm của một đối tượng: đổi ngay trên màn, gộp các lần bấm (xem `coalesce.ts`). Trả về [giá trị đang hiện, đặt giá trị].
 * `scope` = mã đối tượng (các trường của cùng đối tượng dùng chung hàng đợi và version); `write` gửi một giá trị với version cho trước.
 * Sau cả loạt chỉ gọi `refresh` MỘT lần (làm tươi đúng phần cần).
 */
export function useCoalesced<V>(scope: string, field: string, server: V, version: number, write: (value: V, version: number) => Promise<{ version: number }>, refresh: () => Promise<unknown>): [V, (v: V) => void] {
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });
  const box = useSyncExternalStore(
    useCallback((fn) => coalescer.subscribe(scope, fn), [scope]),
    () => coalescer.shown<V>(scope, field) as Box<V> | undefined,
  );
  const set = useCallback(
    (v: V) =>
      coalescer.set(
        scope,
        field,
        v,
        { saved: server, version, write },
        {
          finish: () => refreshRef.current(),
          onError: (e) => notify.error(errorMessage(e)),
          settleMs: 400,
        },
      ),
    [scope, field, server, version, write],
  );
  return [box ? box.v : server, set];
}
