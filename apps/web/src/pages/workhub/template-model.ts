import { addDays } from "./model";
import type { TemplateDetail, TplAssignee, TplChild, TplTask } from "./types";

export const ASSIGNEE_LABEL: Record<TplAssignee, string> = { applier: "Người áp mẫu", leading: "Leading của deal" };

/** "Ngày 0 + 3": the deadline of a sample task relative to day 0 (the earliest day of the list, or the day the template is applied). */
export const offsetText = (n: number | null): string => (n === null ? "Không có hạn" : n === 0 ? "Ngày 0" : n > 0 ? `Ngày 0 + ${n}` : `Ngày 0 − ${-n}`);

export interface PlanLine { name: string; child: boolean; due: string | null; assignee: TplAssignee | null; section: string | null; priority: string | null }

/** The tasks a template would make on `day0`, in order (a sub-task follows its parent). Only a preview: the server makes the real tasks and dates. */
export function planLines(p: TemplateDetail["payload"], day0: string): PlanLine[] {
  const due = (o: number | null) => (o === null ? null : addDays(day0, o));
  const out: PlanLine[] = [];
  for (const t of p.tasks) {
    out.push({ name: t.name, child: false, due: due(t.due_offset), assignee: t.assignee, section: t.section !== null ? (p.sections[t.section]?.name ?? null) : null, priority: t.priority });
    for (const k of t.children) out.push({ name: k.name, child: true, due: due(k.due_offset), assignee: k.assignee, section: null, priority: k.priority });
  }
  return out;
}

export const taskCount = (tasks: TplTask[]): number => tasks.reduce((n, t) => n + 1 + t.children.length, 0);

export const blankChild = (name: string): TplChild => ({ name, description: null, priority: null, approval: null, due_offset: null, assignee: null, estimate_min: null });
export const blankTask = (name: string): TplTask => ({ ...blankChild(name), section: null, children: [] });

/** Immutable edits of the sample tasks (the editor sends the whole list back). */
export const setTask = (tasks: TplTask[], i: number, patch: Partial<TplTask>): TplTask[] => tasks.map((t, k) => (k === i ? { ...t, ...patch } : t));
export const setChild = (tasks: TplTask[], i: number, j: number, patch: Partial<TplChild>): TplTask[] => tasks.map((t, k) => (k === i ? { ...t, children: t.children.map((c, m) => (m === j ? { ...c, ...patch } : c)) } : t));
export const removeTask = (tasks: TplTask[], i: number): TplTask[] => tasks.filter((_, k) => k !== i);
export const removeChild = (tasks: TplTask[], i: number, j: number): TplTask[] => tasks.map((t, k) => (k === i ? { ...t, children: t.children.filter((_, m) => m !== j) } : t));
export const addChild = (tasks: TplTask[], i: number, name: string): TplTask[] => tasks.map((t, k) => (k === i ? { ...t, children: [...t.children, blankChild(name)] } : t));

/** A sub-task may not be due after its parent (the server refuses it): the first sub-task that breaks the rule, or null. */
export function childAfterParent(tasks: TplTask[]): { task: number; child: number } | null {
  for (const [i, t] of tasks.entries()) {
    if (t.due_offset === null) continue;
    const j = t.children.findIndex((c) => c.due_offset !== null && c.due_offset > t.due_offset!);
    if (j >= 0) return { task: i, child: j };
  }
  return null;
}
