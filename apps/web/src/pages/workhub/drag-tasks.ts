import { useCallback, type DragEvent } from "react";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { bulkUpdate, patch, put, useAct } from "./api";
import { chunk, mergeResults, summaryText } from "./bulk-model";
import type { FolderBrief, ListDetail } from "./types";

/** What a drag from the screen carries to the side bar (design 9.4): tasks to put in a list, or a list to put in a folder. A native drag, so it crosses the boxes of the screens. */
export const TASKS_MIME = "application/x-soe-tasks";
export const LIST_MIME = "application/x-soe-list";

export const carries = (e: DragEvent, mime: string): boolean => e.dataTransfer.types.includes(mime);

export function dragTasks(e: DragEvent, ids: readonly string[]): void {
  e.dataTransfer.setData(TASKS_MIME, JSON.stringify(ids));
  e.dataTransfer.setData("text/plain", `${ids.length} việc`);
  e.dataTransfer.effectAllowed = "move";
}
export function readIds(e: DragEvent): string[] {
  try { const v = JSON.parse(e.dataTransfer.getData(TASKS_MIME)) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
}

/** The drops of the side bar: tasks onto a list (the group is cleared), a list onto a folder. Each is the same write as the menu "Dời tới…"; the server checks the rights again. */
export function useSideDrops() {
  const act = useAct();
  const toList = useCallback(async (listId: string, ids: string[]) => {
    if (ids.length === 0) return;
    const parts = [];
    for (const c of chunk(ids)) {
      const r = await act(() => bulkUpdate({ ids: c, changes: { list_id: listId, section_id: null } }));
      if (!r) return;
      parts.push(r);
    }
    const all = mergeResults(parts);
    if (all.failed === 0) notify.ok(summaryText(all)); else notify.error(`${summaryText(all)} ${all.results.find((x) => !x.ok)?.error?.message ?? ""}`.trim());
  }, [act]);
  /** Tasks onto a tag of the side bar: the tag is added (a tag a task already has stays; the server caps the tags of a task). */
  const toTag = useCallback(async (tagId: string, ids: string[]) => {
    if (ids.length === 0) return;
    const parts = [];
    for (const c of chunk(ids)) {
      const r = await act(() => bulkUpdate({ ids: c, add_tag_ids: [tagId] }));
      if (!r) return;
      parts.push(r);
    }
    const all = mergeResults(parts);
    if (all.failed === 0) notify.ok(summaryText(all)); else notify.error(`${summaryText(all)} ${all.results.find((x) => !x.ok)?.error?.message ?? ""}`.trim());
  }, [act]);
  const toFolder = useCallback(async (listId: string, folder: FolderBrief) => {
    if (folder.list_ids.includes(listId)) return;
    const r = await act(async () => {
      if (folder.scope === "shared") {
        const d = await api<ListDetail>("GET", `/workspace/lists/${listId}`);
        return patch(`/workspace/lists/${listId}`, { folder_id: folder.id, version: d.version });
      }
      return put(`/workspace/lists/${listId}/personal-folder`, { folder_id: folder.id });
    });
    if (r) notify.ok("Đã đưa list vào thư mục.");
  }, [act]);
  return { toList, toTag, toFolder };
}
