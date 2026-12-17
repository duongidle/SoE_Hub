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
