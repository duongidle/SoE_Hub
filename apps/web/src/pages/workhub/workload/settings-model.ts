import type { HoursRule, Range, WorkloadConfig } from "./workload-model";

export type { HoursRule, Range };
export type WorkloadParams = WorkloadConfig["params"];

/** The keys of the Workload in the system settings (`workload.*`, design 8.1). */
export const KEYS = { params: "workload.params", shifts: "workload.shifts", defaultShift: "workload.default_shift", lunch: "workload.lunch", workDays: "workload.work_days", holidays: "workload.holidays", hours: "workload.default_hours" } as const;
export const isWorkloadKey = (key: string): boolean => key.startsWith("workload.");

/** The days of the week of `workload.work_days` (1 = Monday ... 7 = Sunday). */
export const DAY_NAMES = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const min = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

/** A message when a range of times is not usable, else null (the same rule the server checks). */
export function checkRange(r: Range, label: string): string | null {
  if (!HHMM.test(r.start) || !HHMM.test(r.end)) return `${label}: điền giờ bắt đầu và giờ kết thúc.`;
  return min(r.end) > min(r.start) ? null : `${label}: giờ kết thúc phải sau giờ bắt đầu.`;
}

export function checkShifts(v: Range[]): string | null {
  for (let i = 0; i < v.length; i++) { const p = checkRange(v[i]!, `Ca ${i + 1}`); if (p) return p; }
  const seen = new Set(v.map((s) => `${s.start}-${s.end}`));
  return seen.size === v.length ? null : "Có hai ca giống hệt nhau.";
}

export function checkHours(v: HoursRule[]): string | null {
  for (let i = 0; i < v.length; i++) {
    const r = v[i]!;
    if (!r.name.trim()) return `Dòng ${i + 1}: điền tên dòng.`;
    if (!Number.isInteger(r.minutes) || r.minutes < 1 || r.minutes > 1440) return `Dòng ${i + 1}: số phút từ 1 đến 1440.`;
  }
  return null;
}

/** The list with item `i` moved one place up (`-1`) or down (`1`); the same list when it cannot move. */
export function moveItem<T>(list: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (j < 0 || j >= list.length) return list;
  const out = list.slice();
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}
