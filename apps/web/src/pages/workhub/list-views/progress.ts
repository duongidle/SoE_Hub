import { daysBetween, isOpenStatus } from "../model";
import type { SectionOut, Task } from "../types";

/** Progress (design 2.6): tasks Xong over all tasks that are not Huỷ or Không làm. Sub-tasks are not counted (they sit under their parent). */
export function progressOf(tasks: Pick<Task, "status" | "parent_id">[]): { done: number; total: number; pct: number } {
  const own = tasks.filter((t) => !t.parent_id && t.status !== "cancelled" && t.status !== "wont_do");
  const done = own.filter((t) => t.status === "done").length;
  return { done, total: own.length, pct: own.length ? Math.round((done / own.length) * 100) : 0 };
}

/** Days a section is late: its deadline passed while open tasks remain (design 2.4); 0 when it is not late. */
export function sectionLateDays(s: Pick<SectionOut, "due_date">, tasks: Pick<Task, "status" | "parent_id">[], today: string): number {
  if (!s.due_date || s.due_date >= today) return 0;
  return tasks.some((t) => !t.parent_id && isOpenStatus(t.status)) ? daysBetween(s.due_date, today) : 0;
}

export interface SectionGroup { key: string; section: SectionOut | null; rows: Task[] }

/** Top-level tasks split by section, in the order of the sections; "Không có nhóm" comes last (always present when the list has sections, so a task can be dropped back). */
export function splitBySection(sections: SectionOut[], rows: Task[]): SectionGroup[] {
  const top = rows.filter((r) => !r.parent_id);
  const out: SectionGroup[] = [...sections].sort((a, b) => a.position - b.position).map((s) => ({ key: s.id, section: s, rows: top.filter((r) => r.section_id === s.id) }));
  const known = new Set(sections.map((s) => s.id));
  const loose = top.filter((r) => !r.section_id || !known.has(r.section_id));
  if (sections.length === 0 || loose.length > 0 || out.length > 0) out.push({ key: "none", section: null, rows: loose });
  return out;
}
