import type { BulkResult, Task } from "./types";

/** Pure rules of selecting several tasks and changing them together (design 9.4, `workspace.task.bulk_update`). */
export const BULK_MAX = 200;

export function chunk<T>(a: readonly T[], n = BULK_MAX): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
}

/** The ids between `anchor` and `to` in the order the screen shows them (both ends in); with no anchor in view, only `to`. */
export function rangeIds(order: readonly string[], anchor: string | null, to: string): string[] {
  const b = order.indexOf(to);
  const a = anchor ? order.indexOf(anchor) : -1;
  if (b < 0) return [to];
  if (a < 0) return [to];
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** One answer from many calls (a selection over 200 tasks goes in several). */
export function mergeResults(parts: readonly BulkResult[]): BulkResult {
  return { ok: parts.reduce((n, p) => n + p.ok, 0), failed: parts.reduce((n, p) => n + p.failed, 0), results: parts.flatMap((p) => p.results) };
}

export interface BulkFailure { id: string; name: string; message: string }
export function failuresOf(r: BulkResult, nameOf: (id: string) => string | undefined): BulkFailure[] {
  return r.results.filter((x) => !x.ok).map((x) => ({ id: x.id, name: nameOf(x.id) ?? "Việc", message: x.error?.message ?? "Không đổi được." }));
}

/** What the person is told after a change of many: all worked, none worked, or some. */
export function summaryText(r: BulkResult): string {
  const total = r.ok + r.failed;
  if (r.failed === 0) return total === 1 ? "Đã sửa 1 việc." : `Đã sửa ${r.ok} việc.`;
  if (r.ok === 0) return total === 1 ? "Không sửa được việc này." : `Không sửa được việc nào (${r.failed}).`;
  return `Sửa được ${r.ok} trên ${total} việc; ${r.failed} việc không đổi được.`;
}

/** Why the deadline of these tasks cannot be changed by this person (only the one who gave a task changes its deadline; the others ask), or null. */
export function dueBlock(tasks: readonly Pick<Task, "assigner_id">[], me: string): string | null {
  return tasks.length > 0 && tasks.some((t) => t.assigner_id !== me) ? "Chỉ người giao đổi được thời hạn; người nhận dùng Xin dời hạn." : null;
}

/** The ids that stay selected after a change: the ones that failed, so the person can look at them and try again. */
export const stillSelected = (r: BulkResult): string[] => r.results.filter((x) => !x.ok).map((x) => x.id);

export const BULK_STATUS: { value: "todo" | "doing" | "done" | "wont_do" | "reopen"; label: string }[] = [
  { value: "todo", label: "Cần làm" }, { value: "doing", label: "Đang làm" }, { value: "done", label: "Xong" }, { value: "wont_do", label: "Không làm" }, { value: "reopen", label: "Mở lại" },
];

/** Moves one view up or down among `ids`. */
export function movedIds(ids: readonly string[], id: string, by: -1 | 1): string[] | null {
  const i = ids.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const n = [...ids];
  [n[i], n[j]] = [n[j]!, n[i]!];
  return n;
}
