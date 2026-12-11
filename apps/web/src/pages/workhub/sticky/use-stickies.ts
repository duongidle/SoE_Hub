import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { errorMessage } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { post, useAct, WS } from "../api";
import { canFloat, openFloat, pipApi, preopen } from "../floating";
import type { ChecklistItem, Sticky, StickyColor } from "./sticky-model";

const KEY = [WS, "stickies"] as const;

/** All my notes, in my order. A note on a task I no longer see comes back as `unavailable` (the server hides the name). */
export function useStickies() {
  return useQuery({ queryKey: KEY, staleTime: 15_000, queryFn: async () => (await api<{ items: Sticky[] }>("GET", "/workspace/stickies")).items });
}

export interface StickyPatch { content?: string; color?: StickyColor; font_size?: number; collapsed?: boolean; x?: number; y?: number; w?: number; h?: number }

export function useStickyActions() {
  const act = useAct();
  const qc = useQueryClient();
  return {
    create: (b: { task_id?: string; content?: string }) => act(() => post<Sticky>("/workspace/stickies", b)),
    /** A change of look or place: the notes are read again, the other screens are left alone. */
    /** Gives back whether the server took it (the text of a note stays on screen when it did not). */
    update: async (id: string, p: StickyPatch): Promise<boolean> => {
      let ok = true;
      try { await api("PATCH", `/workspace/stickies/${id}`, p); } catch (e) { ok = false; notify.error(errorMessage(e)); }
      await qc.invalidateQueries({ queryKey: KEY });
      return ok;
    },
    remove: (id: string) => act(() => api("DELETE", `/workspace/stickies/${id}`)),
    /** Ticks one line of the task's checklist (the task's own rules apply: an item that changed under the person is refused). */
    tick: (taskId: string, item: ChecklistItem, checked: boolean) => act(() => post(`/workspace/tasks/${taskId}/checklist`, { index: item.index, checked, text: item.text })),
  };
}

/** "Mở thành Sticky note" from a task: makes the note (or finds the one it already has) and shows it, floating where the browser can, else on the Sticky screen. */
export function useOpenSticky() {
  const a = useStickyActions();
  const nav = useNavigate();
  return async (taskId: string) => {
    // The window is asked for now, in the click, before the note is made: after the await the click no longer counts.
    const pre = canFloat() ? preopen(!!pipApi(), "ws-float-sticky-new") : undefined;
    const n = await a.create({ task_id: taskId });
    if (!n) { pre?.p.then((w) => w.close(), () => undefined); return; }
    if (pre) { openFloat({ key: `sticky:${n.id}`, kind: "sticky", stickyId: n.id, pre }); notify.ok("Đã mở Sticky note."); }
    else void nav({ href: "/workhub?v=sticky" });
  };
}
