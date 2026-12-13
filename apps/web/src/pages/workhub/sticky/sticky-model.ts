/** Sticky notes (module 10 mục 9.6): the shapes the server returns and the small rules of the look. */

export const COLORS = [
  { value: "yellow", label: "Vàng", box: "bg-warn-bg border-warn-border", head: "bg-warn-border", dot: "bg-warn-dot" },
  { value: "pink", label: "Hồng", box: "bg-bad-bg border-bad-border", head: "bg-bad-border", dot: "bg-bad-dot" },
  { value: "green", label: "Xanh lá", box: "bg-ok-bg border-ok-border", head: "bg-ok-border", dot: "bg-ok-dot" },
  { value: "blue", label: "Xanh dương", box: "bg-info-bg border-info-border", head: "bg-info-border", dot: "bg-info-dot" },
  { value: "purple", label: "Tím", box: "bg-ai-bg border-ai-border", head: "bg-ai-border", dot: "bg-ai-dot" },
  { value: "gray", label: "Xám", box: "bg-gray-bg border-gray-border", head: "bg-gray-border", dot: "bg-gray-dot" },
] as const;
export type StickyColor = (typeof COLORS)[number]["value"];
export const colorOf = (c: string) => COLORS.find((x) => x.value === c) ?? COLORS[0];

export interface ChecklistItem { index: number; text: string; checked: boolean }
export type StickyTask =
  | { state: "ok"; id: string; name: string; status: string; description_excerpt: string; checklist: ChecklistItem[]; can_tick: boolean }
  | { state: "unavailable" };
export interface Sticky {
  id: string;
  task_id: string | null;
  content: string;
  color: StickyColor;
  font_size: number;
  collapsed: boolean;
  x: number; y: number; w: number; h: number;
  position: number;
  version: number;
  task: StickyTask | null;
}

export const FONT_SIZES = [12, 14, 16, 18, 20, 24] as const;
/** The next size up (+1) or down (-1), staying inside the list. */
export function stepFont(cur: number, dir: 1 | -1): number {
  const i = FONT_SIZES.findIndex((s) => s >= cur);
  const at = i === -1 ? FONT_SIZES.length - 1 : i;
  return FONT_SIZES[Math.min(FONT_SIZES.length - 1, Math.max(0, at + dir))]!;
}

/** The name shown in the bar: the task, the first line of a free note, or a plain word. */
export function noteTitle(n: Pick<Sticky, "task" | "content">): string {
  if (n.task) return n.task.state === "ok" ? n.task.name : "Việc không còn xem được";
  const first = n.content.split("\n").find((l) => l.trim())?.trim();
  return first ? (first.length > 40 ? first.slice(0, 40) + "…" : first) : "Note trống";
}

/** The ticks left over: "2/5". */
export function checklistCount(items: ChecklistItem[]): string { return `${items.filter((i) => i.checked).length}/${items.length}`; }

/** The place and size the server takes (whole numbers; 120-1600 wide, 40-1600 high). A window folded to its bar is lower than 40: sent as it is, the server answers 400 validation_error. */
export const fitGeo = (g: { x: number; y: number; w: number; h: number }) => ({ x: Math.round(g.x), y: Math.round(g.y), w: Math.min(1600, Math.max(120, Math.round(g.w))), h: Math.min(1600, Math.max(40, Math.round(g.h))) });
