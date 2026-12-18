import type { MatrixTask } from "../types";
import { decideMatrixDrop, type MatrixCellId, type MatrixDrop } from "./drag-rules";

/** The tasks of each cell, in the order the server gave them (deadline first), narrowed to the ids the filters of the page let through (null = all). */
export function matrixCells(tasks: MatrixTask[], visible: ReadonlySet<string> | null): Record<MatrixCellId, MatrixTask[]> {
  const out: Record<MatrixCellId, MatrixTask[]> = { q1: [], q2: [], q3: [], q4: [] };
  for (const t of tasks) if (!visible || visible.has(t.id)) out[t.cell].push(t);
  return out;
}

const dm = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** What a drop would do, in words (the cell shows it while a card is dragged); a drop that would be refused says why. Read from `decideMatrixDrop`, so it never differs from what the drop does. */
export function dropHint(d: MatrixDrop): { ok: boolean; text: string } {
  if (d.kind === "none") return { ok: false, text: "" };
  if (d.kind === "deny") return { ok: false, text: d.reason };
  const parts: string[] = [];
  if (d.priority) parts.push(d.priority === "high" ? "đổi ưu tiên thành Cao" : "hạ ưu tiên xuống Trung bình");
  if (d.due_date) parts.push(`đổi thời hạn sang ${dm(d.due_date)}`);
  else if (d.urgent !== undefined) parts.push(d.urgent ? "xếp vào Gấp, chỉ mình bạn thấy, thời hạn không đổi" : "bỏ khỏi Gấp, chỉ mình bạn thấy, thời hạn không đổi");
  return { ok: true, text: `Thả vào đây: ${parts.join(", ")}` };
}

/** The hint of every cell for the card being dragged (null while nothing is dragged). */
export function dropHints(t: MatrixTask | null, me: string, today: string, urgentDays: number): Record<MatrixCellId, { ok: boolean; text: string }> | null {
  if (!t) return null;
  const out = {} as Record<MatrixCellId, { ok: boolean; text: string }>;
  for (const c of ["q1", "q2", "q3", "q4"] as const) out[c] = dropHint(decideMatrixDrop(t, { cell: t.cell, overridden: t.overridden }, c, me, today, urgentDays));
  return out;
}

/** Tint, number and the line of advice of each cell (the colour follows the meaning: red now, amber plan, blue quick, grey later). */
export const CELL_LOOK: Record<MatrixCellId, { no: string; hint: string; box: string; tag: string }> = {
  q1: { no: "I", hint: "Làm ngay", box: "bg-bad-bg/60", tag: "text-bad" },
  q2: { no: "II", hint: "Xếp lịch để làm", box: "bg-warn-bg/60", tag: "text-warn" },
  q3: { no: "III", hint: "Làm nhanh hoặc nhờ người khác", box: "bg-info-bg/60", tag: "text-info" },
  q4: { no: "IV", hint: "Để sau", box: "bg-workspace", tag: "text-gray" },
};

