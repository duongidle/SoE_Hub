import { useCallback, useState } from "react";

/**
 * The order a person set by dragging inside a group of Danh sách (design 9.4: "thứ tự xếp riêng của người xem"). It is kept on this device,
 * per person and list, because the design has no table for it yet (a question for Opus, see module10-quyet-dinh-khi-code.md).
 */
export function useLocalOrder(me: string, listId: string): { get: (group: string) => string[]; set: (group: string, ids: string[]) => void } {
  const key = `workhub-order:${me}:${listId}`;
  const read = (): Record<string, string[]> => {
    try { return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, string[]>; } catch { return {}; }
  };
  const [all, setAll] = useState<Record<string, string[]>>(read);
  const get = useCallback((group: string) => all[group] ?? [], [all]);
  const set = useCallback((group: string, ids: string[]) => {
    setAll((cur) => {
      const next = { ...cur, [group]: ids.slice(-1000) };
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage may be blocked: the order then lasts until the page is closed */ }
      return next;
    });
  }, [key]);
  return { get, set };
}
