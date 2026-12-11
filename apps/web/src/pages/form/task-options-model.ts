// "Mỗi phiếu gửi tạo một việc" (design module10 5.3): the option block of a form and the small pure helpers of its settings card.
export interface TaskOptions { enabled: boolean; assignee_id: string; list_id?: string | null; name_template?: string; daily_cap?: number }

export const DAILY_CAP_DEFAULT = 50;
export const DAILY_CAP_MAX = 1000;
export const TEMPLATE_MAX = 200;

/** The labels of the questions a name template may name with `{Tên ô}`; a label with a brace cannot be named. */
export function questionLabels(qs: { label?: unknown }[]): string[] {
  const out: string[] = [];
  for (const q of qs) {
    const l = String(q.label ?? "").trim();
    if (l && !/[{}]/.test(l) && !out.includes(l)) out.push(l);
  }
  return out;
}

/** Puts `{label}` into the template at the caret (or the end), with a space before it when the text before does not end in one. */
export function insertToken(template: string, label: string, caret?: { start: number; end: number }): { text: string; caret: number } {
  const start = Math.min(caret?.start ?? template.length, template.length);
  const end = Math.min(caret?.end ?? start, template.length);
  const before = template.slice(0, start);
  const token = `${before && !/\s$/.test(before) ? " " : ""}{${label}}`;
  return { text: before + token + template.slice(end), caret: before.length + token.length };
}

/** The daily cap typed by the person: empty is the default (null), otherwise a whole number from 1 to the maximum; anything else is a problem text. */
export function parseCap(raw: string): { value: number | null } | { problem: string } {
  const t = raw.trim();
  if (!t) return { value: null };
  const n = Number(t);
  if (!Number.isInteger(n) || n < 1 || n > DAILY_CAP_MAX) return { problem: `Nhập số nguyên từ 1 đến ${DAILY_CAP_MAX}.` };
  return { value: n };
}

/** Template names that no question has (typed by hand or left after a question was renamed): they give an empty text on the task name. */
export function unknownTokens(template: string, labels: string[]): string[] {
  const known = new Set(labels.map((l) => l.toLowerCase()));
  const bad = new Set<string>();
  for (const m of template.matchAll(/\{([^{}]+)\}/g)) if (!known.has(m[1]!.trim().toLowerCase())) bad.add(m[1]!.trim());
  return [...bad];
}
