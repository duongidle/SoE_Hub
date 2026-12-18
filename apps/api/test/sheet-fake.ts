import { AppError } from "@soe/shared";
import { GoogleRevokedError, type GoogleApi, type SheetCell, type SheetMeta } from "../src/modules/workspace/google/client";

/**
 * A fake Google with in-memory spreadsheets (13K-S1 tests): the access token is "tok:" + the refresh token, so each person has their own; a file is open only to the tokens in its `access` set. Ranges are the
 * A1 forms the code asks for (`'Tab'!A2:A20002`, `'Tab'!1:1`, `'Tab'!A5:CV5`). Blank rows inside are `[]`, rows and cells after the last one with data are left out, like the real API.
 * Writing is `USER_ENTERED`-like: a leading apostrophe makes text, a text of digits becomes a number, `yyyy-mm-dd` becomes a date shown as `dd/mm/yyyy`, a leading "=" becomes a formula (`#FORMULA:...`).
 */
export interface FakeTab { sheetId: number; title: string; rows: SheetCell[][] }
export interface FakeFile { id: string; name: string; tabs: FakeTab[]; access: Set<string> }

const colNo = (s: string): number => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function parseRange(range: string): { title: string; r1: number; r2: number; c1: number; c2: number } {
  const bang = range.lastIndexOf("!");
  const title = range.slice(0, bang).replace(/^'|'$/g, "").replace(/''/g, "'");
  const part = (p: string | undefined) => {
    const m = /^([A-Z]*)(\d*)$/.exec(p ?? "");
    return { c: m?.[1] ? colNo(m[1]) : 0, r: m?.[2] ? Number(m[2]) : 0 };
  };
  const [a, b] = range.slice(bang + 1).split(":");
  const x = part(a);
  const y = b === undefined ? x : part(b);
  return { title, r1: x.r || 1, r2: y.r || Infinity, c1: x.c || 1, c2: y.c || Infinity };
}
const empty = (c: SheetCell | undefined): boolean => c === undefined || c === null || c === "";
const dmy = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** What the sheet keeps when a value is typed in (USER_ENTERED). */
export function typed(v: SheetCell): SheetCell {
  if (typeof v !== "string") return v;
  if (v.startsWith("'")) return v.slice(1);
  if (v.startsWith("=")) return "#FORMULA:" + v;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return dmy(v);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)) return `${dmy(v)} ${v.slice(11)}`;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === "true";
  return v;
}

export function makeFakeSheets() {
  const files = new Map<string, FakeFile>();
  const revoked = new Set<string>();
  const calls: string[] = [];
  const hooks = { failNext: [] as { method: string; error: Error }[], afterRead: null as null | ((range: string) => void) };
  const take = (method: string) => {
    const i = hooks.failNext.findIndex((f) => f.method === method);
    if (i >= 0) throw hooks.failNext.splice(i, 1)[0]!.error;
  };
  const file = (token: string, id: string): FakeFile | null => {
    const f = files.get(id);
    return f && f.access.has(token) ? f : null;
  };
  const tabOf = (f: FakeFile, title: string): FakeTab => {
    const t = f.tabs.find((x) => x.title === title);
    if (!t) throw new AppError("conflict", "Trang tính không còn", { reason: "sheet_range" });
    return t;
  };
  const meta = (f: FakeFile): SheetMeta => ({ id: f.id, name: f.name, tabs: f.tabs.map((t) => ({ sheetId: t.sheetId, title: t.title, rowCount: Math.max(1000, t.rows.length), columnCount: 26 })) });
  const read = (t: FakeTab, range: string): SheetCell[][] => {
    const p = parseRange(range);
    const rows = t.rows.slice(p.r1 - 1, Number.isFinite(p.r2) ? p.r2 : undefined).map((r) => {
      const cells = r.slice(p.c1 - 1, Number.isFinite(p.c2) ? p.c2 : undefined);
      while (cells.length && empty(cells[cells.length - 1])) cells.pop();
      return cells.map((c) => (c === undefined ? "" : c));
    });
    while (rows.length && rows[rows.length - 1]!.length === 0) rows.pop();
    return rows;
  };
  const noop = async () => {
    throw new Error("not used here");
  };
  const api: GoogleApi = {
    authUrl: () => "https://accounts.example/auth",
    exchangeCode: noop as never,
    refresh: async (rt) => {
      if (revoked.has(rt)) throw new GoogleRevokedError("invalid_grant");
      return { accessToken: "tok:" + rt, expiresIn: 3600 };
    },
    revoke: async () => {},
    listCalendars: async () => [],
    listEvents: async () => [],
    getEvent: async () => null,
    createEvent: noop as never,
    patchEvent: noop as never,
    deleteEvent: noop as never,
    driveFile: async () => null,
    getEventDetail: async () => null,
    insertEvent: noop as never,
    modifyEvent: noop as never,
    removeEvent: noop as never,
    respondEvent: noop as never,
    listInstances: async () => [],
    searchDirectory: async () => [],
    listPeerEvents: async () => null,
    freeBusy: async () => [],
    async sheetMeta(token, id) {
      calls.push(`meta ${id}`);
      take("sheetMeta");
      const f = file(token, id);
      return f ? meta(f) : null;
    },
    async sheetRead(token, id, ranges) {
      take("sheetRead");
      const f = file(token, id);
      if (!f) throw new AppError("conflict", "gone", { reason: "sheet_gone" });
      return ranges.map((r) => {
        calls.push(`read ${r}`);
        const out = read(tabOf(f, parseRange(r).title), r);
        hooks.afterRead?.(r);
        return out;
      });
    },
    async sheetAppend(token, id, range, rows) {
      calls.push(`append ${range}`);
      take("sheetAppend");
      await Promise.resolve();
      const f = file(token, id);
      if (!f) throw new AppError("conflict", "gone", { reason: "sheet_gone" });
      const t = tabOf(f, parseRange(range).title);
      let last = t.rows.length;
      while (last > 0 && t.rows[last - 1]!.every(empty)) last--;
      const first = last + 1;
      rows.forEach((r, i) => (t.rows[last + i] = r.map(typed)));
      const q = "'" + t.title + "'";
      return { updatedRange: `${q}!A${first}:Z${first + rows.length - 1}` };
    },
    async sheetWrite(token, id, data) {
      calls.push(`write ${data.map((d) => d.range).join(",")}`);
      take("sheetWrite");
      const f = file(token, id);
      if (!f) throw new AppError("conflict", "gone", { reason: "sheet_gone" });
      for (const d of data) {
        const p = parseRange(d.range);
        const t = tabOf(f, p.title);
        d.values.forEach((r, i) => {
          const row = (t.rows[p.r1 - 1 + i] ??= []);
          r.forEach((c, j) => (row[p.c1 - 1 + j] = typed(c)));
        });
      }
    },
  };
  return {
    api,
    files,
    calls,
    hooks,
    revoked,
    /** A file shared with the given refresh tokens (the people who picked it). */
    add(id: string, name: string, tabs: { sheetId: number; title: string; rows: SheetCell[][] }[], who: string[]): FakeFile {
      const f: FakeFile = { id, name, tabs, access: new Set(who.map((w) => "tok:" + w)) };
      files.set(id, f);
      return f;
    },
    tab(id: string, sheetId = 0): FakeTab {
      return files.get(id)!.tabs.find((t) => t.sheetId === sheetId)!;
    },
  };
}
