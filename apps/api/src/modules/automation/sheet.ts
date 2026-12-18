import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { AppError, BUSINESS_TIMEZONE, isAppError, parseLocaleDate, parseLocaleDateTime, type Flow, type SheetCellKind } from "@soe/shared";
import { automationSheetCursors, automationSheetSources, type AutomationSheetSourceRow, type Executor } from "@soe/db";
import { loadPrincipal, systemScope } from "../../auth/access";
import type { Config } from "../../config";
import { googleApi, googleConfigured, type GoogleApi, type SheetCell, type SheetMeta, type SheetTab } from "../workspace/google/client";
import { accessTokenFor, getLink, hasDriveScope } from "../workspace/google/link";

/**
 * Google Sheet for Automation (design module13 16): the sources (which file, whose Google account), reading a sheet by column NAME, and writing cells. One place for the three steps, the trigger and the
 * commands that list tabs and columns. Everything that talks to Google goes through `googleApi` (a test swaps it). A source holds no token; the access token is the one of the person who picked the file.
 */

/** Limits of a sheet this feature reads (design 16.3). */
export const SHEET_MAX_ROWS = 20_000;
export const SHEET_MAX_COLS = 100;

let boundConfig: Config | null = null;
/** Bound by `createContainer` (the API and the worker): the steps and the trigger need the Google settings and the key that opens tokens. */
export function bindSheetConfig(cfg: Config): void {
  boundConfig = cfg;
}
export function sheetConfig(): Config {
  if (!boundConfig) throw new AppError("internal_error", "Chưa gắn cấu hình Google cho automation.", { reason: "sheet_not_bound" });
  return boundConfig;
}

// ---- A1 ranges and columns ----------------------------------------------------------------------------------------------------------------

/** Column number (1 = A) to letters. */
export function colLetters(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
/** A tab title in A1 notation: quoted, a quote inside doubled. */
export const quoteTab = (title: string): string => `'${title.replace(/'/g, "''")}'`;

export interface SheetHeader {
  /** Name at each position (0-based), "" where the header cell is empty (that column is ignored). */
  names: string[];
  /** Name -> 0-based position (the first one when a name repeats). */
  index: Map<string, number>;
  /** Names that more than one column has. */
  duplicates: string[];
  /** Columns the range reads: up to the last named one. */
  width: number;
}
const textOf = (v: SheetCell | undefined): string => (v === null || v === undefined ? "" : typeof v === "string" ? v : String(v));
/** Row 1 is the names of the columns: trimmed; an empty one is skipped. */
export function parseHeader(cells: SheetCell[]): SheetHeader {
  const names = cells.slice(0, SHEET_MAX_COLS).map((c) => textOf(c).trim());
  const index = new Map<string, number>();
  const dup = new Set<string>();
  names.forEach((n, i) => {
    if (!n) return;
    if (index.has(n)) dup.add(n);
    else index.set(n, i);
  });
  let width = names.length;
  while (width > 0 && !names[width - 1]) width--;
  return { names, index, duplicates: [...dup], width };
}
export const headerHash = (h: SheetHeader): string => createHash("sha1").update(h.names.slice(0, h.width).join("\x01")).digest("hex");

/** Empty cells are null; the rest as the sheet gave them (number, boolean or text). */
export const cellValue = (v: SheetCell | undefined): SheetCell => (v === undefined || v === null || v === "" ? null : v);
export function rowObject(h: SheetHeader, cells: SheetCell[]): Record<string, SheetCell> {
  const out: Record<string, SheetCell> = {};
  h.names.forEach((n, i) => {
    if (n && !(n in out)) out[n] = cellValue(cells[i]);
  });
  return out;
}
export const isBlankRow = (cells: SheetCell[]): boolean => cells.every((c) => c === null || c === undefined || (typeof c === "string" && c.trim() === ""));
/** What one row looks like, for telling that a row is still the same (rows above removed, a row still being typed). */
export const fingerprintOf = (cells: SheetCell[]): string => {
  const t = cells.map((c) => (c === null || c === undefined ? "" : typeof c === "string" ? c : JSON.stringify(c)));
  while (t.length && t[t.length - 1] === "") t.pop();
  return createHash("sha1").update(JSON.stringify(t)).digest("hex");
};

// ---- what is written -------------------------------------------------------------------------------------------------------------------------

export type CellKind = SheetCellKind;

/** Text that a sheet would turn into a number, a date, a time, a boolean or a formula gets a leading apostrophe: with `USER_ENTERED` the apostrophe makes it plain text and is not stored. */
export function safeText(s: string): string {
  if (s === "") return "";
  const t = s.trim();
  const risky = /^[=+\-@']/.test(s) || /^\s*[-+]?[\d.,\s]+(e[-+]?\d+)?%?\s*$/i.test(s) || /^(true|false)$/i.test(t) || /^\d{1,4}[/\-.]\d{1,2}([/\-.]\d{1,4})?([ T]\d{1,2}:\d{2}.*)?$/.test(t) || /^\d{1,2}:\d{2}(:\d{2})?$/.test(t);
  return risky ? `'${s}` : s;
}
const vnParts = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: BUSINESS_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
};

export class CellError extends Error {}
/**
 * One value into one cell (design 16.3). With no kind: a number or a boolean stays what it is, everything else is text. With a kind: `number` reads "1,000,000"; `boolean` reads true/false/đúng/sai;
 * `date` writes `yyyy-mm-dd`; `datetime` writes `yyyy-mm-dd hh:mm:ss` in Vietnam time (an ISO timestamp is moved to Vietnam time; a date and hour without a zone is Vietnam time already).
 */
export function toCell(value: unknown, kind: CellKind | undefined): SheetCell {
  if (value === null || value === undefined || value === "") return "";
  if (kind === undefined || kind === "text") {
    if (typeof value === "number" && Number.isFinite(value) && kind === undefined) return value;
    if (typeof value === "boolean" && kind === undefined) return value;
    return safeText(typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  if (kind === "number") {
    const n = typeof value === "number" ? value : Number(String(value).replace(/[,\s]/g, ""));
    if (!Number.isFinite(n)) throw new CellError("không phải số");
    return n;
  }
  if (kind === "boolean") {
    if (typeof value === "boolean") return value;
    const s = String(value).trim().toLowerCase();
    if (["true", "đúng", "yes", "1"].includes(s)) return true;
    if (["false", "sai", "no", "0"].includes(s)) return false;
    throw new CellError("không phải đúng/sai");
  }
  const s = value instanceof Date ? value.toISOString() : String(value).trim();
  if (kind === "date") {
    const day = parseLocaleDate(s) ?? (/^\d{4}-\d{2}-\d{2}[T ]/.test(s) ? parseLocaleDate(s.slice(0, 10)) : null);
    if (!day) throw new CellError("không phải ngày");
    return day;
  }
  const iso = parseLocaleDateTime(s);
  if (!iso) throw new CellError("không phải ngày giờ");
  return vnParts(new Date(iso));
}

// ---- comparing a cell with what to look for ------------------------------------------------------------------------------------------------

const asNumber = (s: string): number | null => {
  const t = s.replace(/[,\s]/g, "");
  return t !== "" && /^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
};
const leadingZero = (s: string): boolean => s.length > 1 && s.startsWith("0") && !s.includes(".");
/** "Tìm dòng": text is trimmed and compared without case; two numbers compare as numbers, except a text with a leading zero ("0901", a phone number) which only equals the same text. An empty value never matches. */
export function sameValue(cell: SheetCell | undefined, wanted: string): boolean {
  const a = textOf(cell).trim();
  const b = wanted.trim();
  if (a === "" || b === "") return false;
  const na = typeof cell === "number" ? cell : asNumber(a);
  const nb = asNumber(b);
  if (na !== null && nb !== null && !leadingZero(a) && !leadingZero(b)) return na === nb;
  return a.toLowerCase() === b.toLowerCase();
}

// ---- sources and the Google account behind them ----------------------------------------------------------------------------------------------

export type SourceRow = AutomationSheetSourceRow;
type Scope = { kind: string; ownerUserId: string | null; treeManagerId: string | null };

/** The one rule (design 16.2): a personal automation uses only the sources of its owner, a tree automation only the sources of its own tree. */
export function sourceUsable(auto: Scope, src: Scope): boolean {
  if (auto.kind !== src.kind) return false;
  return auto.kind === "personal" ? !!auto.ownerUserId && auto.ownerUserId === src.ownerUserId : !!auto.treeManagerId && auto.treeManagerId === src.treeManagerId;
}
export async function loadSource(db: Executor, id: string): Promise<SourceRow | null> {
  const [row] = await db.select().from(automationSheetSources).where(and(systemScope(), eq(automationSheetSources.id, id), isNull(automationSheetSources.deletedAt))).limit(1);
  return row ?? null;
}
/** A source whether or not it was deleted (a draft may still name a deleted one; publishing says so). */
export async function loadSourceAny(db: Executor, id: string): Promise<SourceRow | null> {
  const [row] = await db.select().from(automationSheetSources).where(and(systemScope(), eq(automationSheetSources.id, id))).limit(1);
  return row ?? null;
}
/** The trigger "Có dòng mới" takes its mark again after this (published, switched on or off): no row of the sheet runs for a mark that was lost. */
export async function resetSheetCursor(db: Executor, automationId: string): Promise<void> {
  await db.delete(automationSheetCursors).where(eq(automationSheetCursors.automationId, automationId));
}
export const SOURCE_FORBIDDEN = "Nguồn Google Sheet này không dùng được trong automation này (của người khác hoặc của cây khác). Chọn lại file.";
export const SOURCE_GONE = "Nguồn Google Sheet không còn. Chọn lại file.";

/** The `source_id` of every Sheet node of a flow: [node id, source id]. */
export function sourcesOfFlow(flow: Flow): [string, string][] {
  const out: [string, string][] = [];
  for (const n of flow.nodes) if ((n.type.startsWith("sheet.") || n.type === "trigger.sheet.row_added") && typeof n.config.source_id === "string" && n.config.source_id) out.push([n.id, n.config.source_id]);
  return out;
}

/** The access token of the person who picked the file: they must still be an active member, with Google linked and Drive on. Otherwise a clear `AppError` (reason says which). */
export async function sourceToken(db: Executor, cfg: Config, src: Pick<SourceRow, "pickedBy">): Promise<string> {
  if (!googleConfigured(cfg)) throw new AppError("conflict", "Chưa cấu hình Google. Liên hệ Admin.", { reason: "google_not_configured" });
  const p = await loadPrincipal(db, src.pickedBy);
  if (!p || p.status !== "active") throw new AppError("conflict", "Người chọn file Google Sheet này không còn hoạt động. Chọn lại file bằng tài khoản khác.", { reason: "sheet_owner_inactive" });
  const link = await getLink(db, src.pickedBy);
  if (!link) throw new AppError("conflict", "Người chọn file chưa nối tài khoản Google.", { reason: "google_not_linked" });
  if (link.status !== "ok") throw new AppError("conflict", "Quyền Google của người chọn file đã bị thu hồi. Nối lại tài khoản Google trong Cài đặt.", { reason: "google_revoked" });
  if (!link.drive_on || !hasDriveScope(link.scopes)) throw new AppError("conflict", "Tài khoản Google của người chọn file chưa cho phép Google Drive. Nối lại và bật Drive.", { reason: "google_drive_off" });
  return accessTokenFor(db, cfg, src.pickedBy);
}

/** The reason of an `AppError` as the code of a step error. */
export const reasonOf = (e: unknown): string | null => (isAppError(e) && e.details && typeof (e.details as { reason?: unknown }).reason === "string" ? (e.details as { reason: string }).reason : null);

/** A short-lived memo for one tick or one step: the same question asked twice is asked once. */
export type Memo = Map<string, Promise<unknown>>;
export function once<T>(memo: Memo | undefined, key: string, make: () => Promise<T>): Promise<T> {
  if (!memo) return make();
  const hit = memo.get(key);
  if (hit) return hit as Promise<T>;
  const p = make();
  memo.set(key, p);
  return p;
}

export interface Sheet {
  api: GoogleApi;
  token: string;
  src: SourceRow;
  meta: SheetMeta;
  tab: SheetTab;
  /** `'Tab'`, ready for A1 ranges. */
  q: string;
}
/** Opens a tab of a source: the token, the file and the tab by its id (a renamed tab still opens; a deleted one is `sheet_range`). */
export async function openSheet(db: Executor, cfg: Config, src: SourceRow, sheetId: number, memo?: Memo): Promise<Sheet> {
  const api = googleApi(cfg);
  const token = await once(memo, `token:${src.pickedBy}`, () => sourceToken(db, cfg, src));
  const meta = await once(memo, `meta:${src.pickedBy}:${src.fileId}`, () => api.sheetMeta(token, src.fileId));
  if (!meta) throw new AppError("conflict", "Không mở được file Google Sheet này (file đã xoá hoặc người chọn file mất quyền).", { reason: "sheet_gone" });
  const tab = meta.tabs.find((t) => t.sheetId === sheetId);
  if (!tab) throw new AppError("conflict", "Trang tính không còn (đã xoá). Chọn lại trang tính.", { reason: "sheet_range" });
  return { api, token, src, meta, tab, q: quoteTab(tab.title) };
}

export async function readHeader(s: Sheet, memo?: Memo): Promise<SheetHeader> {
  const [row] = await once(memo, `head:${s.src.pickedBy}:${s.src.fileId}:${s.tab.sheetId}`, () => s.api.sheetRead(s.token, s.src.fileId, [`${s.q}!1:1`]));
  return parseHeader(row?.[0] ?? []);
}
export const lastColumn = (h: SheetHeader): string => colLetters(Math.max(1, h.width));

/** The cells of one row (1-based). */
export async function readRow(s: Sheet, h: SheetHeader, n: number): Promise<SheetCell[]> {
  const [r] = await s.api.sheetRead(s.token, s.src.fileId, [`${s.q}!A${n}:${lastColumn(h)}${n}`]);
  return r?.[0] ?? [];
}
/** The row numbers (2 and up) whose cell in `column` is `wanted`: reads that one column, never the whole sheet. */
export async function findRows(s: Sheet, h: SheetHeader, column: string, wanted: string): Promise<number[]> {
  assertColumns(h, [column]);
  const letter = colLetters((h.index.get(column.trim()) ?? 0) + 1);
  const [col] = await s.api.sheetRead(s.token, s.src.fileId, [`${s.q}!${letter}2:${letter}${SHEET_MAX_ROWS + 2}`]);
  const cells = col ?? [];
  if (cells.length > SHEET_MAX_ROWS) throw new AppError("conflict", `Trang tính có hơn ${SHEET_MAX_ROWS.toLocaleString("vi-VN")} dòng, quá giới hạn.`, { reason: "sheet_too_big" });
  const out: number[] = [];
  cells.forEach((c, i) => {
    if (sameValue(c?.[0], wanted)) out.push(i + 2);
  });
  return out;
}
/** Every column a node names must be in row 1, once. */
export function assertColumns(h: SheetHeader, names: string[]): void {
  for (const n of names) {
    if (!h.index.has(n.trim())) throw new AppError("conflict", `Không có cột "${n}" ở dòng 1 của trang tính.`, { reason: "sheet_column_missing", column: n });
    if (h.duplicates.includes(n.trim())) throw new AppError("conflict", `Cột "${n}" bị trùng tên trong trang tính.`, { reason: "sheet_column_duplicate", column: n });
  }
}
/** The row number out of the range Google wrote (`'Tab'!A5:C5` -> 5). */
export const rowOfRange = (range: string): number | null => {
  const m = /!\$?[A-Z]+\$?(\d+)(?::|$)/.exec(range);
  return m ? Number(m[1]) : null;
};
