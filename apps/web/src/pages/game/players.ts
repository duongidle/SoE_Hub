// "Ai được chơi" of a game and the boxes of the door of a public game (design module14 14.1, 14.2): the pure logic of the editor dialog and of the phone's form.
// The server keeps the rules (`gameFieldsOf`, `cleanInfo`); what lives here keeps the editor from sending what the server refuses and shows the error at the right box.

export type Access = "internal" | "public";
export const ACCESS_CHOICES: { value: Access; label: string }[] = [
  { value: "internal", label: "Nội bộ" },
  { value: "public", label: "Công khai" },
];

export const FIELD_KEYS = ["full_name", "email", "phone", "company", "extra1", "extra2", "extra3"] as const;
export type FieldKey = (typeof FIELD_KEYS)[number];
export const FIXED_LABEL: Record<Exclude<FieldKey, "extra1" | "extra2" | "extra3">, string> = { full_name: "Họ tên", email: "Email", phone: "Số điện thoại", company: "Công ty" };
export const EXTRA_LABEL_MAX = 40;
export const VALUE_MAX = 200;
export const isExtra = (k: FieldKey): boolean => k.startsWith("extra");
/** The same names as `RESERVED_FIELD_LABELS` in apps/api/src/modules/form/config.ts: a column of the result tables. */
const RESERVED = ["người chơi", "biệt danh", "điểm", "hạng", "số câu đúng", "số câu", "phòng", "ngày chơi", "khoá game", "tổng kết", "câu số", "câu hỏi", "loại câu", "đáp án đã chọn", "đúng/sai", "thời gian trả lời (giây)"];

/** One box of the door as the dialog keeps it: all seven are listed, the ones that are off keep their place and their name. */
export interface Row { key: FieldKey; label: string; on: boolean; required: boolean }
/** A box as it is saved in the config and as the door asks it. */
export interface Field { key: string; label?: string; required: boolean }

export const labelOf = (r: Pick<Row, "key" | "label">): string => (isExtra(r.key) ? r.label : FIXED_LABEL[r.key as keyof typeof FIXED_LABEL]);

/** The seven rows: the boxes the game has, in its order, then the ones that are off in the default order. */
export function rowsFrom(fields: Field[] | undefined): Row[] {
  const kept: Row[] = [];
  for (const f of fields ?? []) {
    const key = f.key as FieldKey;
    if ((FIELD_KEYS as readonly string[]).includes(key) && !kept.some((r) => r.key === key)) kept.push({ key, label: isExtra(key) ? (f.label ?? "") : FIXED_LABEL[key as keyof typeof FIXED_LABEL], on: true, required: f.required === true });
  }
  const rest = FIELD_KEYS.filter((k) => !kept.some((r) => r.key === k)).map((key): Row => ({ key, label: isExtra(key) ? "" : FIXED_LABEL[key as keyof typeof FIXED_LABEL], on: false, required: false }));
  return [...kept, ...rest];
}

/** What goes into the config: the boxes that are on, in the order of the rows. */
export const fieldsFrom = (rows: Row[]): Field[] => rows.filter((r) => r.on).map((r) => (isExtra(r.key) ? { key: r.key, label: r.label.replace(/\s+/g, " ").trim(), required: r.required } : { key: r.key, required: r.required }));

/** Moves the row at `from` to the place `to` (drag and keyboard). */
export function moveRow(rows: Row[], from: number, to: number): Row[] {
  if (from === to || from < 0 || to < 0 || from >= rows.length || to >= rows.length) return rows;
  const next = [...rows];
  const [m] = next.splice(from, 1);
  next.splice(to, 0, m!);
  return next;
}

/** The problem of each box that is on and wrong, by key: the name of an own box is 1-40 characters and is not a column of the result table or another box. */
export function rowProblems(rows: Row[]): Partial<Record<FieldKey, string>> {
  const out: Partial<Record<FieldKey, string>> = {};
  const seen = new Set<string>();
  for (const r of rows) {
    if (!r.on || !isExtra(r.key)) continue;
    const name = r.label.replace(/\s+/g, " ").trim();
    const lower = name.toLowerCase();
    if (!name) out[r.key] = "Đặt tên cho ô.";
    else if (name.length > EXTRA_LABEL_MAX) out[r.key] = `Tên ô tối đa ${EXTRA_LABEL_MAX} ký tự.`;
    else if (RESERVED.includes(lower) || Object.values(FIXED_LABEL).some((l) => l.toLowerCase() === lower) || seen.has(lower)) out[r.key] = "Tên này đã dùng cho một cột khác.";
    if (name) seen.add(lower);
  }
  return out;
}

/** Which box a server message of `game_fields` is about: it names the box in quotes, or says the name is empty or too long (then every own box without a good name). */
export function boxesOfIssue(message: string, rows: Row[]): FieldKey[] {
  const quoted = /"([^"]+)"/.exec(message)?.[1]?.toLowerCase();
  const on = rows.filter((r) => r.on && isExtra(r.key));
  if (quoted) {
    const hit = on.filter((r) => r.label.replace(/\s+/g, " ").trim().toLowerCase() === quoted).map((r) => r.key);
    if (hit.length) return hit;
  }
  return on.filter((r) => !r.label.trim() || r.label.trim().length > EXTRA_LABEL_MAX).map((r) => r.key);
}

/** The rows that are on, in short: "Họ tên, Email" (the chip of the editor button). */
export const summary = (rows: Row[]): string => rows.filter((r) => r.on).map((r) => labelOf(r) || "Ô chưa có tên").join(", ");

// ---- the phone's form -----------------------------------------------------------------------------------------------------------

/** What the door asks, from `game.room.lookup`. */
export interface DoorField { key: string; label: string; required: boolean }
export interface Kind { type: "text" | "email" | "tel"; inputMode: "text" | "email" | "tel"; autoComplete: string }
/** The keyboard and the autofill of a box by its key. */
export function kindOfField(key: string): Kind {
  switch (key) {
    case "email": return { type: "email", inputMode: "email", autoComplete: "email" };
    case "phone": return { type: "tel", inputMode: "tel", autoComplete: "tel" };
    case "full_name": return { type: "text", inputMode: "text", autoComplete: "name" };
    case "company": return { type: "text", inputMode: "text", autoComplete: "organization" };
    default: return { type: "text", inputMode: "text", autoComplete: "off" };
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[0-9+().\s-]{6,20}$/;
export const clean = (v: string): string => v.replace(/\s+/g, " ").trim();

/** The error of one box, or null: the same checks as the server (`cleanInfo`), so a typo is told before the call. */
export function fieldError(f: DoorField, raw: string): string | null {
  const v = clean(raw);
  if (!v) return f.required ? `Điền ${f.label}.` : null;
  if (v.length > VALUE_MAX) return `${f.label} tối đa ${VALUE_MAX} ký tự.`;
  if (f.key === "email" && !EMAIL_RE.test(v)) return "Email chưa đúng dạng.";
  if (f.key === "phone" && !PHONE_RE.test(v)) return "Số điện thoại chưa đúng.";
  return null;
}

/** The first box with an error: the nickname first, then the boxes in the order of the door. */
export function doorErrors(fields: DoorField[], nickname: string, values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!nickname.trim()) out.nickname = "Điền biệt danh.";
  for (const f of fields) {
    const e = fieldError(f, values[f.key] ?? "");
    if (e) out[f.key] = e;
  }
  return out;
}

/** The values to send: only the boxes the door asks, trimmed, empty ones left out. */
export function infoToSend(fields: DoorField[], values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = clean(values[f.key] ?? "");
    if (v) out[f.key] = v;
  }
  return out;
}
