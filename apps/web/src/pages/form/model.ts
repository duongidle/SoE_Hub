// Form configuration `soe-form/1` as the web sees it, and the pure helpers shared by the editor and the filler (design module7 2, 8).
import { apiList } from "@/lib/api";
import type { TaskOptions } from "./task-options-model";

export type Cond = { field: string; op: string; value?: unknown } | { and: Cond[] } | { or: Cond[] };
export interface Opt { id?: string; label: string }
export interface Rubric { id: string; label: string; min: number; max: number; weight: number; floor?: number }
export interface Block {
  id: string;
  type: "question" | "heading" | "text" | "image" | "divider" | "page_break" | "group" | "row" | "result";
  [k: string]: unknown;
}
/** A row (7S-1): 2 or 3 columns side by side, each a list of blocks. `ratio` only for two columns; none means equal. */
export type RowRatio = "1-1" | "1-2" | "2-1";
export interface RowColumn { id: string; blocks: Block[] }
export interface Question extends Block {
  type: "question";
  input: string;
  label: string;
  description?: string;
  hint?: string;
  required?: boolean;
  default?: unknown;
  column_id?: string | null;
  param?: string;
  hidden?: boolean;
  show_if?: Cond;
  options?: Opt[];
  reveal?: Record<string, string[]>;
  scale?: { min: number; max: number; min_label?: string; max_label?: string };
  answer?: unknown;
  points?: number;
  partial?: boolean;
  match_accents?: boolean;
  rubric?: Rubric[];
  /** Data sources (7S-3): the choices come from field `key` of a source; the answer is filled from the result the person chose; the question only feeds a source and is not saved. */
  options_from?: { source_id: string; key: string };
  autofill?: { source_id: string; key: string; locked?: boolean };
  param_only?: boolean;
}
export interface Quiz { enabled: boolean; scale: "100" | "raw"; pass?: { type: "points" | "percent"; value: number } | null; max_attempts: number; show: "none" | "score" | "score_answers" }
export interface Appearance { cover?: string; logo?: string; accent?: string; width?: "narrow" | "medium" | "wide"; thank_you?: { text?: string; redirect_url?: string; again?: boolean } }
/** A game only: the look and the background music (apps/web/src/pages/game/music.ts). */
export interface GameConfig { theme?: string; music?: Record<string, unknown>; access?: string; fields?: { key: string; label?: string; required: boolean }[] }
export interface FormConfig { schema?: string; title: string; description: string; appearance: Appearance; quiz?: Quiz; game?: GameConfig; blocks: Block[]; sources?: SourceDef[] }

// ---------- data sources (7S-2 server, 7S-3 web) ----------
export type SourceRunMode = "auto" | "button";
export interface SourceFieldDef { key: string; label: string; /** datahub: the key of the column (the editor only) */ column_id?: string; /** internal: the path of the API field (the editor only) */ path?: string; /** external: the type of the value */ type?: string }
export interface SourceParam { question_id?: string; column_id?: string; op?: string; name?: string; value?: string | number | boolean; required?: boolean }
export interface SourceDef {
  id: string; name: string; kind: "datahub" | "internal" | "external"; limit?: number; run?: SourceRunMode;
  /** external: the address (https), GET or POST, the URL query and headers as rows, the JSON body, where the list is, which field identifies a result, the key kept by the server. */
  url?: string; method?: "GET" | "POST"; query?: { name: string; value: string }[]; headers?: { name: string; value: string }[]; body?: Record<string, unknown> | unknown[]; list_path?: string; id_path?: string; credential_id?: string;
  table_id?: string | null; fixed?: unknown; params: SourceParam[]; sort?: { column_id: string; dir: "asc" | "desc" }[]; operation?: string; fields: SourceFieldDef[];
}
/** A block of results of a source (design module7 7S). Display and mode are the four kinds the person picks: table, cards, list, one result. */
export interface ResultBlock extends Block {
  type: "result";
  source_id: string;
  mode?: "repeat" | "single";
  display?: "table" | "cards" | "list";
  fields?: { key: string; label?: string; hide_empty?: boolean }[];
  title_key?: string;
  per_row?: number;
  select?: boolean;
  detail_keys?: string[];
  idle_text?: string;
  empty_text?: string;
  variants?: { key: string; items: { value: string; bg?: string; border?: string; color?: string }[] };
}

export const ACCENTS: Record<string, { label: string; hex: string }> = {
  blue: { label: "Xanh dương", hex: "#2563eb" },
  green: { label: "Xanh lá", hex: "#15803d" },
  orange: { label: "Cam", hex: "#c2410c" },
  purple: { label: "Tím", hex: "#7e22ce" },
  red: { label: "Đỏ", hex: "#b91c1c" },
  slate: { label: "Xám đen", hex: "#334155" },
};
export const WIDTHS = { narrow: "max-w-md", medium: "max-w-2xl", wide: "max-w-4xl" } as const;

export const QUESTION_KINDS: { input: string; label: string }[] = [
  { input: "text", label: "Văn bản ngắn" },
  { input: "long_text", label: "Văn bản dài" },
  { input: "number", label: "Số" },
  { input: "currency", label: "Tiền" },
  { input: "percent", label: "Phần trăm" },
  { input: "date", label: "Ngày" },
  { input: "datetime", label: "Ngày giờ" },
  { input: "checkbox", label: "Hộp tích" },
  { input: "rating", label: "Đánh giá sao" },
  { input: "scale", label: "Thang điểm" },
  { input: "single_select", label: "Một lựa chọn" },
  { input: "multi_select", label: "Nhiều lựa chọn" },
  { input: "email", label: "Email" },
  { input: "phone", label: "Điện thoại" },
  { input: "url", label: "Đường dẫn" },
  { input: "attachment", label: "Đính kèm" },
  { input: "user", label: "Người dùng" },
  { input: "relation", label: "Liên kết dòng" },
];
export const kindLabel = (input: string) => QUESTION_KINDS.find((k) => k.input === input)?.label ?? input;
export const isSelect = (input: string) => input === "single_select" || input === "multi_select";
export const isNumeric = (input: string) => ["number", "currency", "percent", "rating", "scale"].includes(input);

/** Operators offered for a question, by its kind (design module7 2.4). */
export function opsFor(input: string): { op: string; label: string; noValue?: boolean }[] {
  const empty = [{ op: "is_empty", label: "để trống", noValue: true }, { op: "is_not_empty", label: "đã điền", noValue: true }];
  if (isSelect(input)) return [{ op: "eq", label: "là" }, { op: "neq", label: "không là" }, ...(input === "multi_select" ? [{ op: "contains", label: "có chứa" }] : []), ...empty];
  if (isNumeric(input)) return [{ op: "eq", label: "bằng" }, { op: "neq", label: "khác" }, { op: "gt", label: "lớn hơn" }, { op: "gte", label: "từ" }, { op: "lt", label: "nhỏ hơn" }, { op: "lte", label: "tối đa" }, ...empty];
  if (input === "checkbox") return [{ op: "eq", label: "là" }];
  return [{ op: "eq", label: "bằng" }, { op: "neq", label: "khác" }, { op: "contains", label: "có chứa" }, ...empty];
}

export const rid = (p = "b") => `${p}${Math.random().toString(36).slice(2, 8)}`;

// ---------- tree helpers ----------
export const rowColumns = (b: Block): RowColumn[] => ((b as unknown as { columns?: RowColumn[] }).columns ?? []);
/**
 * The ONE place of the web that knows which blocks hold blocks (same as `childLists` of the server config): a group has one list, a row one per column,
 * the left column first. Reading order, the outline, conditions ("a question before") and the filler all follow it.
 */
export function childLists(b: Block): Block[][] {
  if (b.type === "group") return [((b as unknown as { blocks?: Block[] }).blocks) ?? []];
  if (b.type === "row") return rowColumns(b).map((c) => c.blocks ?? []);
  return [];
}
/** A copy of the block with each list of children replaced by `fn(list)`. */
export function mapChildLists(b: Block, fn: (list: Block[]) => Block[]): Block {
  if (b.type === "group") return { ...b, blocks: fn(childLists(b)[0]!) } as Block;
  if (b.type === "row") return { ...b, columns: rowColumns(b).map((c) => ({ ...c, blocks: fn(c.blocks ?? []) })) } as Block;
  return b;
}
/** `parent` holds the block directly (a group or a row); `group` is the nearest group above (a row has no title or condition); `col` is the column index when the parent is a row. */
export interface Flat { block: Block; parent: Block | null; group: Block | null; index: number; col?: number }
export function flat(blocks: Block[]): Flat[] {
  const out: Flat[] = [];
  const walk = (list: Block[], parent: Block | null, group: Block | null, col?: number) => list.forEach((b, i) => {
    out.push({ block: b, parent, group, index: i, ...(col !== undefined ? { col } : {}) });
    childLists(b).forEach((l, j) => walk(l, b, b.type === "group" ? b : group, b.type === "row" ? j : undefined));
  });
  walk(blocks, null, null);
  return out;
}
export const questions = (cfg: FormConfig): Question[] => flat(cfg.blocks).filter((f) => f.block.type === "question").map((f) => f.block as Question);

export function mapBlocks(blocks: Block[], fn: (b: Block) => Block | null): Block[] {
  const out: Block[] = [];
  for (const b of blocks) {
    const r = fn(b);
    if (!r) continue;
    out.push(mapChildLists(r, (l) => mapBlocks(l, fn)));
  }
  return out;
}

// ---------- rows (7S-1) ----------
/** What a row may hold: not a row, a group or a page break (server: `ColumnChild`). */
export const COLUMN_TYPES: readonly string[] = ["question", "heading", "text", "image", "divider", "result"];
export const columnable = (b: Block) => COLUMN_TYPES.includes(b.type);
export const MAX_COLUMNS = 3;
/** The three steps of the bar between two columns, from the left column narrow to wide: 1/3 - 2/3, equal, 2/3 - 1/3. */
export const RATIO_STEPS: RowRatio[] = ["1-2", "1-1", "2-1"];
export const ratioOf = (b: Block): RowRatio => { const r = (b as { ratio?: unknown }).ratio; return r === "1-2" || r === "2-1" ? r : "1-1"; };
/** CSS `grid-template-columns` of a row with `n` columns showing (a ratio only counts for two). */
export const rowTemplate = (n: number, ratio: RowRatio = "1-1"): string => (n === 2 ? (ratio === "1-2" ? "minmax(0,1fr) minmax(0,2fr)" : ratio === "2-1" ? "minmax(0,2fr) minmax(0,1fr)" : "repeat(2,minmax(0,1fr))") : `repeat(${n},minmax(0,1fr))`);
/**
 * The one rule that keeps rows tidy: a column with no block goes, a row with no column goes, a row with one column becomes plain blocks
 * (in the place of the row), and the ratio only stays on a row of two. Every editing function ends with it.
 */
export function normalizeRows(blocks: Block[]): Block[] {
  return blocks.flatMap((b): Block[] => {
    if (b.type === "group") return [mapChildLists(b, normalizeRows)];
    if (b.type !== "row") return [b];
    const cols = rowColumns(b).filter((c) => (c.blocks ?? []).length > 0);
    if (cols.length <= 1) return cols[0]?.blocks ?? [];
    const { ratio, ...rest } = b as unknown as Record<string, unknown>;
    return [{ ...rest, columns: cols, ...(cols.length === 2 && ratio ? { ratio } : {}) } as unknown as Block];
  });
}
const prune = (blocks: Block[]): Block[] => blocks.flatMap((b): Block[] => {
  if (b.type === "group") return [mapChildLists(b, prune)];
  if (b.type !== "row") return [b];
  const cols = rowColumns(b).filter((c) => (c.blocks ?? []).length > 0);
  return cols.length === 0 ? [] : [{ ...b, columns: cols } as unknown as Block];
});
const newRow = (cols: Block[][], ratio?: RowRatio): Block => ({ id: rid("r"), type: "row", columns: cols.map((blocks) => ({ id: rid("c"), blocks })), ...(ratio ? { ratio } : {}) } as unknown as Block);
export const setRatio = (cfg: FormConfig, rowId: string, ratio: RowRatio): FormConfig => ({ ...cfg, blocks: mapBlocks(cfg.blocks, (b) => { if (b.id !== rowId || b.type !== "row") return b; const { ratio: _r, ...rest } = b as unknown as Record<string, unknown>; return (ratio === "1-1" ? rest : { ...rest, ratio }) as unknown as Block; }) });
/** Whether a result of this source can be taken into the answers: some question of the form fills itself from it. The one place that decides the "Tự điền" button. */
export const canPick = (cfg: FormConfig, sourceId: string): boolean => flat(cfg.blocks).some((f) => f.block.type === "question" && (f.block as unknown as Question).autofill?.source_id === sourceId);
export const patchBlock = (cfg: FormConfig, id: string, patch: Record<string, unknown>): FormConfig => ({ ...cfg, blocks: mapBlocks(cfg.blocks, (b) => (b.id === id ? ({ ...b, ...patch } as Block) : b)) });
export const removeBlock = (cfg: FormConfig, id: string): FormConfig => ({ ...cfg, blocks: normalizeRows(mapBlocks(cfg.blocks, (b) => (b.id === id ? null : b))) });
export function insertBlock(cfg: FormConfig, block: Block, afterId?: string | null): FormConfig {
  if (afterId) {
    const f = flat(cfg.blocks).find((x) => x.block.id === afterId);
    if (f) {
      // after a group: after the whole group at top level; after a child: inside the same group or column
      const insert = (list: Block[]): Block[] => list.flatMap((b) => (b.id === afterId ? [b, block] : [mapChildLists(b, insert)]));
      if (block.type !== "group" || !f.parent) return { ...cfg, blocks: insert(cfg.blocks) };
    }
  }
  return { ...cfg, blocks: [...cfg.blocks, block] };
}
/** Puts `block` at `index` of the top-level list (`parentId` null), of the group `parentId`, or of the column with that id. */
export function insertAt(cfg: FormConfig, block: Block, parentId: string | null, index: number): FormConfig {
  const put = (list: Block[]): Block[] => { const c = [...list]; c.splice(Math.max(0, Math.min(index, c.length)), 0, block); return c; };
  if (!parentId) return { ...cfg, blocks: put(cfg.blocks) };
  const walk = (list: Block[]): Block[] => list.map((b) => {
    if (b.type === "group" && b.id === parentId) return { ...b, blocks: put(childLists(b)[0]!) } as Block;
    if (b.type === "row" && rowColumns(b).some((c) => c.id === parentId)) return { ...b, columns: rowColumns(b).map((c) => (c.id === parentId ? { ...c, blocks: put(c.blocks) } : c)) } as unknown as Block;
    return mapChildLists(b, walk);
  });
  return { ...cfg, blocks: walk(cfg.blocks) };
}
/** A copy with fresh ids. A copy has no column (two questions may not share one), no link parameter and no reveal rules (they name other blocks). */
export function cloneBlock(b: Block): Block {
  if (b.type === "group") return mapChildLists({ ...b, id: rid("g") } as Block, (l) => l.map(cloneBlock));
  if (b.type === "row") return { ...b, id: rid("r"), columns: rowColumns(b).map((c) => ({ id: rid("c"), blocks: c.blocks.map(cloneBlock) })) } as unknown as Block;
  if (b.type !== "question") return { ...b, id: rid() };
  const q = b as Question;
  const map = new Map<string, string>();
  const options = q.options?.map((o) => { const id = o.id ? rid("o_") : undefined; if (o.id && id) map.set(o.id, id); return { ...o, id }; });
  const { column_id: _c, param: _p, reveal: _r, ...rest } = q;
  const answer = Array.isArray(q.answer) ? q.answer.map((a) => map.get(String(a)) ?? a) : typeof q.answer === "string" ? map.get(q.answer) ?? q.answer : q.answer;
  return { ...rest, id: rid("q"), ...(options ? { options } : {}), ...(q.answer !== undefined ? { answer } : {}) } as Question;
}
/** Moves a block up or down inside its own list. */
export function moveBlock(cfg: FormConfig, id: string, dir: -1 | 1): FormConfig {
  const swap = (list: Block[]): Block[] => {
    const i = list.findIndex((b) => b.id === id);
    if (i >= 0) {
      const j = i + dir;
      if (j < 0 || j >= list.length) return list;
      const c = [...list];
      [c[i], c[j]] = [c[j]!, c[i]!];
      return c;
    }
    return list.map((b) => mapChildLists(b, swap));
  };
  return { ...cfg, blocks: swap(cfg.blocks) };
}
/** Where a dragged block lands: next to `id` (before or after it in its own list), on its left or right edge (a row of two or three columns), or at the end of the group `id`. */
export interface DropTarget { kind: "before" | "after" | "left" | "right" | "into"; id: string }

const removeById = (blocks: Block[], id: string): Block[] => mapBlocks(blocks, (b) => (b.id === id ? null : b));
const insertNear = (blocks: Block[], id: string, moved: Block, where: "before" | "after"): Block[] => blocks.flatMap((b) => [...(b.id === id && where === "before" ? [moved] : []), mapChildLists(b, (l) => insertNear(l, id, moved, where)), ...(b.id === id && where === "after" ? [moved] : [])]);
function insertSide(blocks: Block[], id: string, moved: Block, side: "left" | "right"): Block[] {
  return blocks.map((b) => {
    if (b.type === "row") {
      const cols = rowColumns(b);
      const j = cols.findIndex((c) => c.blocks.some((x) => x.id === id));
      if (j >= 0) { const columns = [...cols]; columns.splice(side === "left" ? j : j + 1, 0, { id: rid("c"), blocks: [moved] }); return { ...b, columns } as unknown as Block; }
    }
    if (b.id === id) return newRow(side === "left" ? [[moved], [b]] : [[b], [moved]]);
    return mapChildLists(b, (l) => insertSide(l, id, moved, side));
  });
}

/**
 * Moves `activeId` to `target` and tidies the rows; null when the move is not allowed or changes nothing (the editor then shows no mark and the block stays).
 * Rules: a group goes only between blocks of the top level; a row goes between blocks of the top level or of a group, never beside a block or in a column;
 * a column takes questions and plain blocks (no group, row or page break); a page break stays on the top level; a row takes at most three columns (counted
 * after the moved block has left); nothing goes into itself. `fresh`: the block is new (a field dragged from the sources), so landing "in the same place" is a change.
 */
export function placeBlock(cfg: FormConfig, activeId: string, target: DropTarget, fresh = false): FormConfig | null {
  const all = flat(cfg.blocks);
  const a = all.find((x) => x.block.id === activeId);
  const t = all.find((x) => x.block.id === target.id);
  if (!a || !t || a === t) return null;
  for (let p = t.parent; p; p = all.find((x) => x.block.id === p!.id)?.parent ?? null) if (p.id === activeId) return null;
  const moved = a.block;
  const where = !t.parent ? "root" : t.parent.type === "row" ? "column" : "group";
  if (target.kind === "before" || target.kind === "after") {
    if (where === "column" && !columnable(moved)) return null;
    if (moved.type === "group" && where !== "root") return null;
    if (moved.type === "page_break" && where !== "root") return null;
  } else if (target.kind === "into") {
    if (t.block.type !== "group" || moved.type === "group" || moved.type === "page_break") return null;
  } else if (!columnable(moved) || !columnable(t.block)) return null;
  let blocks = prune(removeById(cfg.blocks, activeId));
  if (target.kind === "before" || target.kind === "after") blocks = insertNear(blocks, target.id, moved, target.kind);
  else if (target.kind === "into") blocks = blocks.map(function into(b): Block { return b.id === target.id ? mapChildLists(b, (l) => [...l, moved]) : mapChildLists(b, (l) => l.map(into)); });
  else {
    const row = flat(blocks).find((f) => f.block.id === target.id)?.parent;
    if (row?.type === "row" && rowColumns(row).length >= MAX_COLUMNS) return null;
    blocks = insertSide(blocks, target.id, moved, target.kind);
  }
  const out = normalizeRows(blocks);
  // the same place (new ids of a column or a row do not count): nothing to do
  return !fresh && JSON.stringify(structure(out)) === JSON.stringify(structure(cfg.blocks)) ? null : { ...cfg, blocks: out };
}
const structure = (blocks: Block[]): unknown[] => blocks.map((b) => (b.type === "row" ? ["row", ratioOf(b), rowColumns(b).map((c) => structure(c.blocks))] : b.type === "group" ? [b.id, structure(childLists(b)[0]!)] : b.id));
/** The target of "Đưa vào cạnh khối trên": the block just above joins it as a new column (or a new column of the row above); null when nothing allows it. */
export function joinAboveTarget(cfg: FormConfig, id: string): DropTarget | null {
  const f = flat(cfg.blocks).find((x) => x.block.id === id);
  if (!f || f.parent?.type === "row" || !columnable(f.block) || f.index === 0) return null;
  const list = f.parent ? childLists(f.parent)[0]! : cfg.blocks;
  const prev = list[f.index - 1];
  if (!prev) return null;
  const last = prev.type === "row" ? rowColumns(prev).at(-1)?.blocks.at(-1) : prev;
  const target: DropTarget | null = last && columnable(last) ? { kind: "right", id: last.id } : null;
  return target && placeBlock(cfg, id, target) ? target : null;
}
/** The target of "Đưa cả hàng lên/xuống" (and of the arrows of a row): before the block above, or after the block below, in the list that holds `id`; null at the end of the list. */
export function shiftTarget(cfg: FormConfig, id: string, dir: -1 | 1): DropTarget | null {
  const f = flat(cfg.blocks).find((x) => x.block.id === id);
  if (!f) return null;
  const list = f.parent ? childLists(f.parent)[f.col ?? 0]! : cfg.blocks;
  const sib = list[f.index + dir];
  if (!sib) return null;
  const t: DropTarget = { kind: dir < 0 ? "before" : "after", id: sib.id };
  return placeBlock(cfg, id, t) ? t : null;
}
/** The target of "Tách khỏi hàng": right after the row that holds the block. */
export function leaveRowTarget(cfg: FormConfig, id: string): DropTarget | null {
  const f = flat(cfg.blocks).find((x) => x.block.id === id);
  return f?.parent?.type === "row" ? { kind: "after", id: f.parent.id } : null;
}
/** The target of "Sang cột trái/phải": the block takes the same place in the next column (the end of it when that column is shorter). */
export function shiftColumnTarget(cfg: FormConfig, id: string, dir: -1 | 1): DropTarget | null {
  const f = flat(cfg.blocks).find((x) => x.block.id === id);
  if (!f || f.parent?.type !== "row" || f.col === undefined) return null;
  const next = rowColumns(f.parent)[f.col + dir];
  if (!next || next.blocks.length === 0) return null;
  return f.index < next.blocks.length ? { kind: "before", id: next.blocks[f.index]!.id } : { kind: "after", id: next.blocks.at(-1)!.id };
}

// ---------- conditions: the same rules the server applies (apps/api/src/modules/form/config.ts) ----------
export const isEmptyAnswer = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
const num = (v: unknown): number | null => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const same = (a: unknown, b: unknown) => {
  if (a === b) return true;
  const x = num(a), y = num(b);
  if (x !== null && y !== null && typeof a !== "boolean" && typeof b !== "boolean") return x === y;
  return String(a).toLowerCase() === String(b).toLowerCase();
};
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : isEmptyAnswer(v) ? [] : [v]);
const cmp = (h: unknown, w: unknown): number | null => {
  const x = num(h), y = num(w);
  if (x !== null && y !== null) return x - y;
  return typeof h === "string" && typeof w === "string" ? (h < w ? -1 : h > w ? 1 : 0) : null;
};
export function evalCond(n: Cond, ans: Record<string, unknown>): boolean {
  if ("and" in n) return n.and.every((c) => evalCond(c, ans));
  if ("or" in n) return n.or.some((c) => evalCond(c, ans));
  const have = ans[n.field];
  const want = n.value;
  switch (n.op) {
    case "is_empty": return isEmptyAnswer(have);
    case "is_not_empty": return !isEmptyAnswer(have);
    case "eq": return Array.isArray(have) ? have.some((h) => same(h, want)) : !isEmptyAnswer(have) && same(have, want);
    case "neq": return Array.isArray(have) ? !have.some((h) => same(h, want)) : isEmptyAnswer(have) || !same(have, want);
    case "in": return asList(have).some((h) => asList(want).some((w) => same(h, w)));
    case "nin": return !asList(have).some((h) => asList(want).some((w) => same(h, w)));
    case "contains": return Array.isArray(have) ? have.some((h) => same(h, want)) : typeof have === "string" && typeof want === "string" && have.toLowerCase().includes(want.toLowerCase());
    case "starts_with": return typeof have === "string" && typeof want === "string" && have.toLowerCase().startsWith(want.toLowerCase());
    case "gt": return (cmp(have, want) ?? NaN) > 0;
    case "gte": return (cmp(have, want) ?? NaN) >= 0;
    case "lt": return (cmp(have, want) ?? NaN) < 0;
    case "lte": return (cmp(have, want) ?? NaN) <= 0;
    default: return false;
  }
}
/** Which blocks the answers show (same as the server's `visibleBlocks`; the server has the last word). */
export function visibleIds(cfg: FormConfig, given: Record<string, unknown>): Set<string> {
  const all = flat(cfg.blocks);
  const revealers = new Map<string, { q: string; opt: string; label?: string }[]>();
  for (const f of all) {
    const q = f.block as Question;
    if (q.type !== "question") continue;
    for (const [opt, targets] of Object.entries(q.reveal ?? {})) for (const t of targets) revealers.set(t, [...(revealers.get(t) ?? []), { q: q.id, opt, label: q.options?.find((o) => o.id === opt)?.label }]);
  }
  const visible = new Set<string>();
  const shown = new Map<string, boolean>();
  const ans: Record<string, unknown> = {};
  for (const f of all) {
    const b = f.block;
    let ok = !f.parent || shown.get(f.parent.id) === true;
    const own = (b as { show_if?: Cond }).show_if;
    if (ok && own) ok = evalCond(own, ans);
    const rv = revealers.get(b.id);
    if (ok && rv) ok = rv.some((r) => asList(ans[r.q]).some((h) => same(h, r.opt) || (r.label !== undefined && same(h, r.label))));
    if (b.type === "question" && (b as Question).hidden) ok = true;
    shown.set(b.id, ok);
    if (ok) visible.add(b.id);
    if (b.type === "question" && ok && !isEmptyAnswer(given[b.id])) ans[b.id] = given[b.id];
  }
  return visible;
}

// ---------- API ----------
export interface FormBrief {
  id: string; name: string; status: "draft" | "open" | "paused" | "closed"; state: string; state_reason: string | null; code: string; link_path: string;
  access: "public" | "all_accounts" | "selected"; audience: { user_ids: string[]; team_ids: string[]; roles: string[]; guest_ids: string[]; guest_presets: string[] };
  options: { one_per_user?: boolean; open_at?: string | null; close_at?: string | null; max_responses?: number | null; closed_message?: string | null; graders?: string[]; tasks?: TaskOptions };
  notify_new_response: boolean; table_id: string | null; table_name: string | null; datahub_id: string | null; published_version: number; has_unpublished: boolean; is_quiz: boolean; response_count: number; last_response_at: string | null; version: number; deleted_at: string | null;
  /** Figures of the list (server: formStats). pending_grade and avg_score are null for a form that is not a quiz. */
  responses_7d: number; pending_grade: number | null; avg_score: number | null; avg_score_max: number | null;
  link_enabled: boolean; last_nudge_at: string | null;
}
export interface FormDetail extends FormBrief { draft: FormConfig; published: FormConfig | null; disabled_question_ids: string[]; max_columns: number | null }
export interface PublishIssue { code: string; message: string; block_id?: string; column?: string; source_id?: string }
export const formKeys = { list: (trashed: boolean) => ["forms", trashed] as const, one: (id: string) => ["form", id] as const, targets: ["form-targets"] as const };
/** Figures of the strip on top of the list, over ALL forms of the scope (server: `listStats`). */
export interface FormListStats { open: number; responses_7d: number; responses_total: number; drafts: number; quiz_forms: number; pending_grade: number }
export interface FormList { items: FormBrief[]; stats: FormListStats }
export const listForms = async (trashed = false): Promise<FormList> => {
  const r = await apiList<FormBrief>(`/forms${trashed ? "?trashed=true" : ""}`);
  return { items: r.data, stats: (r as unknown as { stats: FormListStats }).stats };
};
