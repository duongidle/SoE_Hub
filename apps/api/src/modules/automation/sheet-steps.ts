import { isAppError } from "@soe/shared";
import type { SheetCell } from "../workspace/google/client";
import { resolveTemplate, resolveValue, type ValueSpec } from "./expressions";
import { StepError } from "./step-error";
import type { StepEnv, StepFn } from "./steps";
import {
  assertColumns, CellError, colLetters, findRows, lastColumn, loadSource, openSheet, readHeader, readRow, reasonOf, rowObject, rowOfRange, sheetConfig, SOURCE_FORBIDDEN, SOURCE_GONE, sourceUsable, toCell,
  type CellKind, type Sheet, type SheetHeader,
} from "./sheet";

/**
 * The three Google Sheet steps (design module13 16.3): look a row up, add one, change one. A column is named as in row 1; the tab is named by its id. The file is a saved source of the SAME scope as the
 * automation, read and written with the Google account of whoever picked it. A trial run reads for real and writes nothing (it hands back what it would have written, like the HTTP step).
 * Codes: the reason of the Google error is the code of the step error (`sheet_*`, `google_*`); the ones that a second try cannot change are in `NO_RETRY` of the runner, so a write that may or may not have
 * reached Google (`sheet_write_unknown`) is never repeated by itself.
 */

/** A Google error as a step error; anything else is not ours to hide. */
export function fromGoogle(e: unknown): unknown {
  if (e instanceof StepError) return e;
  if (isAppError(e)) return new StepError(reasonOf(e) ?? e.code, e.message, e.details);
  return e;
}

/** The source a step names, if the automation may use it: the check of the run (the same rule as saving and publishing). */
export async function usableSource(env: Pick<StepEnv, "db" | "auto">, sourceId: string) {
  const src = await loadSource(env.db, sourceId);
  if (!src) throw new StepError("sheet_source_gone", SOURCE_GONE);
  if (!sourceUsable(env.auto, src)) throw new StepError("sheet_source_forbidden", SOURCE_FORBIDDEN);
  return src;
}
export async function openFor(env: Pick<StepEnv, "db" | "auto">, cfg: { source_id: string; sheet_id: number }): Promise<{ sheet: Sheet; header: SheetHeader }> {
  const src = await usableSource(env, cfg.source_id);
  try {
    const sheet = await openSheet(env.db, sheetConfig(), src, cfg.sheet_id);
    return { sheet, header: await readHeader(sheet) };
  } catch (e) {
    throw fromGoogle(e);
  }
}
const where = (s: Sheet): string => `${s.src.name} / ${s.tab.title}`;

function wanted(env: StepEnv, raw: unknown): string {
  const v = resolveTemplate(String(raw ?? ""), env.data).value;
  if (v === null || v === undefined || String(v).trim() === "") throw new StepError("missing_value", "Giá trị cần tìm đang trống.");
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
type Spec = ValueSpec & { as?: CellKind };
/** The cells to write: column name -> cell, and what each looks like to a person (an apostrophe in front of text is not shown). */
function cellsOf(env: StepEnv, header: SheetHeader, values: Record<string, Spec>): { pos: Map<string, number>; cells: Map<string, SheetCell>; shown: Record<string, SheetCell> } {
  const names = Object.keys(values);
  try {
    assertColumns(header, names);
  } catch (e) {
    throw fromGoogle(e);
  }
  const pos = new Map<string, number>();
  const cells = new Map<string, SheetCell>();
  const shown: Record<string, SheetCell> = {};
  for (const name of names) {
    const spec = values[name]!;
    const r = resolveValue(spec, env.data, env.now);
    if (!r.ok) throw new StepError("formula_error", `Ô "${name}": ${r.error.message}`, r.error);
    let cell: SheetCell;
    try {
      cell = toCell(r.value, spec.as);
    } catch (e) {
      if (e instanceof CellError) throw new StepError("invalid_value", `Ô "${name}" ${e.message}.`);
      throw e;
    }
    pos.set(name, header.index.get(name.trim())!);
    cells.set(name, cell);
    shown[name.trim()] = typeof cell === "string" && cell.startsWith("'") ? cell.slice(1) : cell === "" ? null : cell;
  }
  return { pos, cells, shown };
}

const findOne: StepFn = async (env, _node, cfg) => {
  const c = cfg as { source_id: string; sheet_id: number; column: string; value: string };
  const value = wanted(env, c.value);
  const { sheet, header } = await openFor(env, c);
  try {
    const rows = await findRows(sheet, header, c.column, value);
    const first = rows[0];
    return {
      input: { sheet: where(sheet), column: c.column, value },
      output: { found: rows.length > 0, count: rows.length, row_number: first ?? null, row: first ? rowObject(header, await readRow(sheet, header, first)) : null },
    };
  } catch (e) {
    throw fromGoogle(e);
  }
};

const createRow: StepFn = async (env, _node, cfg) => {
  const c = cfg as { source_id: string; sheet_id: number; values: Record<string, Spec> };
  const { sheet, header } = await openFor(env, c);
  const { pos, cells, shown } = cellsOf(env, header, c.values);
  const width = Math.max(...pos.values()) + 1;
  const row: SheetCell[] = Array.from({ length: width }, () => "");
  for (const [name, cell] of cells) row[pos.get(name)!] = cell;
  const input = { sheet: where(sheet), values: shown };
  if (env.mode === "test") return { input, output: { row_number: null, row: shown, sample: true } };
  try {
    const r = await sheet.api.sheetAppend(sheet.token, sheet.src.fileId, `${sheet.q}!A1:${colLetters(width)}1`, [row]);
    return { input, output: { row_number: rowOfRange(r.updatedRange), row: shown } };
  } catch (e) {
    throw fromGoogle(e);
  }
};

const updateRow: StepFn = async (env, _node, cfg) => {
  const c = cfg as { source_id: string; sheet_id: number; column: string; value: string; values: Record<string, Spec> };
  const value = wanted(env, c.value);
  const { sheet, header } = await openFor(env, c);
  const { pos, cells, shown } = cellsOf(env, header, c.values);
  const input = { sheet: where(sheet), column: c.column, value, values: shown };
  try {
    const rows = await findRows(sheet, header, c.column, value);
    if (rows.length === 0) throw new StepError("sheet_not_found", `Không thấy dòng nào có "${c.column}" là "${value}".`);
    if (rows.length > 1) throw new StepError("sheet_ambiguous", `Có ${rows.length} dòng có "${c.column}" là "${value}". Không sửa dòng nào.`, { count: rows.length });
    const n = rows[0]!;
    const row = { ...rowObject(header, await readRow(sheet, header, n)), ...shown };
    if (env.mode === "test") return { input, output: { row_number: n, row, sample: true } };
    await sheet.api.sheetWrite(sheet.token, sheet.src.fileId, [...cells].map(([name, cell]) => ({ range: `${sheet.q}!${colLetters(pos.get(name)! + 1)}${n}`, values: [[cell]] })));
    return { input, output: { row_number: n, row } };
  } catch (e) {
    throw fromGoogle(e);
  }
};

/**
 * The first row of the trigger "Có dòng mới" for a trial run: the last row there is (design 8.5); a string = nothing to try with. A real run gets the row the poll found in `trigger.data`.
 */
export async function lastRowSample(env: Pick<StepEnv, "db" | "auto">, cfg: { source_id: string; sheet_id: number }): Promise<{ row_number: number; row: Record<string, SheetCell> } | string> {
  const { sheet, header } = await openFor(env, cfg);
  try {
    const [all] = await sheet.api.sheetRead(sheet.token, sheet.src.fileId, [`${sheet.q}!A2:${lastColumn(header)}20002`]);
    const rows = all ?? [];
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.some((x) => x !== "" && x !== null)) return { row_number: i + 2, row: rowObject(header, rows[i]!) };
    return "Trang tính chưa có dòng nào để chạy thử.";
  } catch (e) {
    throw fromGoogle(e);
  }
}

export const SHEET_STEP_FUNCTIONS: Record<string, StepFn> = {
  "sheet.row.find_one": findOne,
  "sheet.row.create": createRow,
  "sheet.row.update": updateRow,
};
