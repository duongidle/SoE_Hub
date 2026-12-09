import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { notify } from "@/components/ui/toast";
import { errorMessage } from "@/components/ui/form";
import { put, useListOrder, WS } from "../api";
import type { ListOrder } from "../types";

const NONE = "none";
const sectionOf = (key: string): string | null => (key === NONE ? null : key);
const keyOf = (id: string | null): string => id ?? NONE;

/**
 * The order a person set by dragging inside a group of Danh sách (design 9.4, "thứ tự xếp riêng của người xem"). It lives on the server
 * (`workspace.list.order.get|set`, one array per person, list and group), so it follows the person to every device. `group` is a section id, or "none".
 * A change shows at once and is sent; when the server refuses, the screen goes back to what the server holds.
 */
export function useServerOrder(listId: string): { get: (group: string) => string[]; set: (group: string, ids: string[]) => void } {
  const qc = useQueryClient();
  const q = useListOrder(listId);
  const byGroup = useMemo(() => new Map((q.data?.orders ?? []).map((o) => [keyOf(o.section_id), o.task_ids] as const)), [q.data]);
  const get = useCallback((group: string) => byGroup.get(group) ?? [], [byGroup]);
  const set = useCallback((group: string, ids: string[]) => {
    const key = [WS, "list-order", listId];
    qc.setQueryData<ListOrder>(key, (cur) => {
      const rest = (cur?.orders ?? []).filter((o) => keyOf(o.section_id) !== group);
      return { list_id: listId, orders: [...rest, { section_id: sectionOf(group), task_ids: ids, updated_at: new Date().toISOString() }] };
    });
    put<ListOrder>(`/workspace/lists/${listId}/order`, { task_ids: ids, section_id: sectionOf(group) }).then(
      (r) => qc.setQueryData(key, r),
      (e: unknown) => { notify.error(errorMessage(e)); void qc.invalidateQueries({ queryKey: key }); },
    );
  }, [qc, listId]);
  return { get, set };
}
