export interface Quiet { enabled: boolean; from: string; to: string; days: number[] }
/** Day numbers of the preference: 0 = Sunday ... 6 = Saturday. Shown from Monday. */
export const QUIET_DAYS: { day: number; label: string }[] = [{ day: 1, label: "T2" }, { day: 2, label: "T3" }, { day: 3, label: "T4" }, { day: 4, label: "T5" }, { day: 5, label: "T6" }, { day: 6, label: "T7" }, { day: 0, label: "CN" }];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A message when the quiet hours cannot be saved, else null. */
export const checkQuiet = (q: Quiet): string | null => (HHMM.test(q.from) && HHMM.test(q.to) ? null : "Điền giờ bắt đầu và giờ kết thúc.");
