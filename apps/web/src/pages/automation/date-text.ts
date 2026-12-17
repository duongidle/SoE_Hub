import { parseLocaleDate } from "@soe/shared";

export type DateKind = "date" | "datetime";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const LOCAL_DATETIME = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s+(\d{1,2}):(\d{2})$/;
const p2 = (n: string | number) => String(n).padStart(2, "0");

/** What a date field shows: a picked date (yyyy-mm-dd, yyyy-mm-ddThh:mm) as people write it; anything else (typed text, a variable) as it is. */
export function shownDate(v: string): string {
  const d = ISO_DATE.exec(v);
  if (d) return `${d[3]}/${d[2]}/${d[1]}`;
  const t = ISO_DATETIME.exec(v);
  return t ? `${t[3]}/${t[2]}/${t[1]} ${t[4]}:${t[5]}` : v;
}

/** The value of the native picker for what is stored or typed; "" when it is not a date (a variable, half-typed text). */
export function pickerValue(kind: DateKind, v: string): string {
  const s = v.trim();
  const day = parseLocaleDate(s);
  if (kind === "date") return day ?? "";
  if (ISO_DATETIME.test(s)) return s;
  const m = LOCAL_DATETIME.exec(s);
  const d = m ? parseLocaleDate(`${m[1]}/${m[2]}/${m[3]}`) : null;
  if (m && d && Number(m[4]) < 24 && Number(m[5]) < 60) return `${d}T${p2(m[4]!)}:${m[5]}`;
  return day ? `${day}T00:00` : "";
}

const VARIABLE = /\{([A-Za-z][A-Za-z0-9_-]{0,31})\.([A-Za-z0-9_.[\]-]+)\}/g;
const quoted = (s: string) => `"${s.replace(/"/g, '""')}"`;

/**
 * The formula that gives the same value as a fixed one, for the "fx" switch: a day becomes DATE(y, m, d); a date-time with a time stays the
 * quoted text (the formula language has no date-time constructor); a number stays a number; a text is quoted, its variables become references
 * joined with &; nothing stays nothing.
 */
export function fixedToFormula(value: string, kind?: DateKind): string {
  const s = value.trim();
  if (s === "") return "";
  const only = /^\{([A-Za-z][A-Za-z0-9_-]{0,31})\.([A-Za-z0-9_.[\]-]+)\}$/.exec(s);
  if (only) return `[${only[1]}.${only[2]}]`;
  if (kind && !s.includes("{")) {
    const day = parseLocaleDate(s);
    if (day) return `DATE(${Number(day.slice(0, 4))}, ${Number(day.slice(5, 7))}, ${Number(day.slice(8, 10))})`;
    const picked = pickerValue(kind, s);
    if (picked) return quoted(picked);
  }
  if (!s.includes("{") && /^-?\d+(\.\d+)?$/.test(s) && String(Number(s)) === s) return s;
  const parts: string[] = [];
  let at = 0;
  for (const m of s.matchAll(VARIABLE)) {
    if (m.index > at) parts.push(quoted(s.slice(at, m.index)));
    parts.push(`[${m[1]}.${m[2]}]`);
    at = m.index + m[0].length;
  }
  if (at < s.length) parts.push(quoted(s.slice(at)));
  return parts.join(" & ");
}

/** The fixed value a formula stands for, when it is one of the shapes `fixedToFormula` makes (a day, a quoted text, a single reference); otherwise the formula text is kept. */
export function formulaToFixed(formula: string): string {
  const s = formula.trim();
  const d = /^DATE\(\s*(\d{1,4})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})\s*\)$/i.exec(s);
  if (d) return `${d[1]!.padStart(4, "0")}-${d[2]!.padStart(2, "0")}-${d[3]!.padStart(2, "0")}`;
  const q = /^"((?:[^"]|"")*)"$/.exec(s);
  if (q) return q[1]!.replace(/""/g, '"');
  const r = /^\[([A-Za-z][A-Za-z0-9_-]{0,31})\.([A-Za-z0-9_.[\]-]+)\]$/.exec(s);
  return r ? `{${r[1]}.${r[2]}}` : s;
}
