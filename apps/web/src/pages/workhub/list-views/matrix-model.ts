import type { MatrixTask } from "../types";
import type { MatrixCellId } from "./drag-rules";

/** The tasks of each cell, in the order the server gave them (deadline first), narrowed to the ids the filters of the page let through (null = all). */
export function matrixCells(tasks: MatrixTask[], visible: ReadonlySet<string> | null): Record<MatrixCellId, MatrixTask[]> {
  const out: Record<MatrixCellId, MatrixTask[]> = { q1: [], q2: [], q3: [], q4: [] };
  for (const t of tasks) if (!visible || visible.has(t.id)) out[t.cell].push(t);
  return out;
}
