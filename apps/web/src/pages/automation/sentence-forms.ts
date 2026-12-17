import { enumLabel } from "./describe";
import { isShown } from "./shown-when";

type Obj = Record<string, unknown>;

/** One box inside a sentence: `key` is the key of the step's config it edits. */
export type Slot =
  | { slot: "number"; key: string; min?: number; max?: number; label: string }
  | { slot: "enum"; key: string; label: string; options: { value: string; label: string }[]; /** The saved value is a number (a weekday). */ numeric?: boolean }
  | { slot: "choice"; key: string; label: string; options: { value: string; label: string }[] }
  | { slot: "time"; key: string; label: string }
  | { slot: "field"; key: string };
/** A sentence is lines; a line is words and boxes. */
export type Part = string | Slot;
export type Line = Part[];

const UNITS = ["minute", "hour", "day", "week", "month"];
const WEEKDAYS = ["Chủ nhật", "Thứ hai", "Thứ ba", "Thứ tư", "Thứ năm", "Thứ sáu", "Thứ bảy"];
/** Words in the middle of a sentence are lower case ("giờ", "trước"); the table of the screens keeps its capitals. */
const lower = (code: string): string => enumLabel(code).toLowerCase();
const options = (codes: string[], word: (c: string) => string = lower) => codes.map((value) => ({ value, label: word(value) }));
export const unitOptions = (codes: string[] = UNITS.slice(0, 3)) => options(codes);
export const directionOptions = () => options(["before", "after"]);
const frequencyOptions = () => options(["hourly", "daily", "weekly", "monthly"], (c) => enumLabel(c).replace(/^Mỗi /, ""));
const weekdayOptions = () => WEEKDAYS.map((label, i) => ({ value: String(i), label }));

const num = (key: string, label: string, min?: number, max?: number): Slot => ({ slot: "number", key, label, min, max });
const en = (key: string, label: string, opts: { value: string; label: string }[]): Slot => ({ slot: "enum", key, label, options: opts });
const field = (key: string): Slot => ({ slot: "field", key });

/** The sentence of a node type for the config it has now; boxes that do not apply (by `shown-when.ts`) are left out. */
export const SENTENCES: Record<string, (v: Obj) => Line[]> = {
  "trigger.date_offset": () => [["Chạy", num("amount", "Số lượng", 0, 3650), en("unit", "Đơn vị", unitOptions()), en("direction", "Thời điểm", directionOptions()), field("column"), "lúc", { slot: "time", key: "at_time", label: "Giờ" }]],
  "logic.delay": (v) => [
    [{ slot: "choice", key: "mode", label: "Cách chờ", options: [{ value: "duration", label: "Một khoảng" }, { value: "until", label: "Tới một giờ" }] }],
    ...(v.mode === "duration" ? [["Chờ", num("amount", "Khoảng chờ", 1, 100000), en("unit", "Đơn vị", unitOptions(UNITS))]] : v.mode === "until" ? [["Chờ tới", field("until")]] : []),
  ],
  "logic.loop": (v) => [
    [{ slot: "choice", key: "source", label: "Lặp theo", options: [{ value: "list", label: "Danh sách" }, { value: "count", label: "Số lần" }] }],
    ...(v.source === "list" ? [["Lặp qua", field("list")]] : v.source === "count" ? [["Lặp", num("count", "Số lần", 1, 500), "lần"]] : []),
  ],
  "trigger.schedule": (v) => {
    const at: Part[] = ["lúc", { slot: "time", key: "time", label: "Giờ" }];
    const head: Part[] = ["Mỗi", en("frequency", "Tần suất", frequencyOptions())];
    const tail: Part[] =
      v.frequency === "hourly" ? ["vào phút", num("minute", "Phút", 0, 59)]
      : v.frequency === "daily" ? at
      : v.frequency === "weekly" ? ["vào", { slot: "enum", key: "weekday", label: "Thứ", options: weekdayOptions(), numeric: true }, ...at]
      : v.frequency === "monthly" ? ["vào ngày", num("day_of_month", "Ngày trong tháng", 1, 31), ...at]
      : [];
    return [[...head, ...tail]];
  },
};

/** The keys of the config a sentence draws (the rest of the form draws the other keys as before). */
export const SENTENCE_KEYS: Record<string, Set<string>> = {
  "trigger.date_offset": new Set(["amount", "unit", "direction", "column", "at_time"]),
  "logic.delay": new Set(["mode", "amount", "unit", "until"]),
  "logic.loop": new Set(["source", "list", "count"]),
  "trigger.schedule": new Set(["frequency", "minute", "time", "weekday", "day_of_month"]),
};

export const slotsOf = (lines: Line[]): Slot[] => lines.flat().filter((p): p is Slot => typeof p !== "string");

/** The sentence and the keys it covers for this config, or null when the type has none. Keys hidden by `isShown` are dropped from the sentence. */
export function sentenceOf(type: string, value: Obj): { lines: Line[]; keys: Set<string> } | null {
  const build = SENTENCES[type];
  if (!build) return null;
  const lines = build(value)
    .map((l) => l.filter((p) => typeof p === "string" || isShown(type, p.key, value)))
    .filter((l) => l.length > 0);
  return { lines, keys: SENTENCE_KEYS[type]! };
}

/** The text of a sentence with the values in it, for a screen reader and for tests: "Chạy 3 ngày trước … lúc 08:30". */
export function sentenceText(lines: Line[], value: Obj, nameOf: (key: string) => string = () => "…"): string {
  return lines
    .map((l) =>
      l
        .map((p) => {
          if (typeof p === "string") return p;
          const raw = value[p.key];
          if (p.slot === "field") return raw === undefined || raw === "" ? "…" : nameOf(p.key);
          if (raw === undefined || raw === "") return "…";
          if (p.slot === "enum" || p.slot === "choice") return p.options.find((o) => o.value === String(raw))?.label ?? String(raw);
          return String(raw);
        })
        .join(" "),
    )
    .join(". ");
}
