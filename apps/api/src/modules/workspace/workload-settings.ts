import { z } from "zod";
import type { Executor } from "@soe/db";
import { registerSettings, readSetting, type SettingDef } from "../system/settings-catalog";

/**
 * Settings of the Workload (design module10 8.1): ONE set for the whole system, in `system_settings` under the `workload.` keys, written by the Admin
 * (`system.setting.set` checks the shape of each key). Workload is computed when it is read, so a change takes effect at once. The Leader and the Manager
 * only choose a shift for each person (`ws_user_shifts`, `workload.ts`). Times are Vietnam time.
 */
const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ dạng HH:MM, ví dụ 08:30.");
export const minOfHhmm = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const Range = z.object({ start: Hhmm, end: Hhmm }).refine((r) => minOfHhmm(r.end) > minOfHhmm(r.start), { message: "Giờ kết thúc phải sau giờ bắt đầu." });
export type Shift = z.infer<typeof Range>;

/** The hours of a task that has no estimate and fits no other row of the table (the row "Việc khác"; Dương 18/12: 30 minutes). The one number: the default table and the fallback of `defaultMinutes` both read it. */
export const DEFAULT_TASK_MIN = 30;

/** One row of the table of default hours (design 8.1): the first row that fits wins (see `defaultMinutes` in `workload.ts`). */
export const HoursRule = z.object({
  name: z.string().trim().min(1).max(80),
  /** `meeting` fits meetings only, `task` fits tasks only, `any` both. */
  kind: z.enum(["meeting", "task", "any"]),
  /** Words looked for in the name (no accents, no case). Empty keywords and tags = a row of its kind (a fallback row). */
  keywords: z.array(z.string().trim().min(1).max(40)).max(20),
  /** Tags (the name of the tag, no accents, no case). */
  tags: z.array(z.string().trim().min(1).max(40)).max(20),
  minutes: z.number().int().min(1).max(24 * 60),
});
export type HoursRuleT = z.infer<typeof HoursRule>;

export const WorkloadParams = z.object({
  /** Most hours of one working day that can be planned (design 8.1: 8). */
  capacity_hours: z.number().min(0.5).max(24),
  /** A day is overloaded when the planned minutes pass the capacity by MORE than this (0,25 hour). */
  overload_margin_min: z.number().int().min(0).max(240),
  /** A task past its estimate and still open counts this many minutes. */
  overrun_min: z.number().int().min(1).max(240),
  /** The most one task takes from one day when it is spread back from its deadline (about 4 hours). */
  per_task_day_min: z.number().int().min(15).max(720),
  /** Names this much alike (percent, trigram similarity) are "the same kind of task" for the Focus median. */
  name_similarity_pct: z.number().int().min(30).max(100),
});
export type WorkloadParamsT = z.infer<typeof WorkloadParams>;

export const WORKLOAD_SETTINGS = {
  params: {
    key: "workload.params",
    label: "Workload: sức chứa và ngưỡng",
    description: "Sức chứa một ngày (giờ, cũng là vạch của biểu đồ), biên chỉ dùng cho đề xuất dời việc (phút), phút tính cho việc quá giờ dự kiến, tối đa một việc chiếm mỗi ngày, độ giống tên (%).",
    schema: WorkloadParams,
    default: { capacity_hours: 8, overload_margin_min: 15, overrun_min: 15, per_task_day_min: 240, name_similarity_pct: 60 },
  } satisfies SettingDef<WorkloadParamsT>,
  shifts: {
    key: "workload.shifts",
    label: "Workload: các ca làm",
    description: "Danh sách ca người dùng được chọn (giờ Việt Nam). Mỗi ca nên đủ số giờ làm sau khi trừ nghỉ trưa.",
    schema: z.array(Range).min(1).max(12),
    default: [{ start: "08:00", end: "17:30" }, { start: "08:30", end: "18:00" }, { start: "09:00", end: "18:30" }] as Shift[],
  } satisfies SettingDef<Shift[]>,
  defaultShift: {
    key: "workload.default_shift",
    label: "Workload: ca mặc định",
    description: "Ca của người chưa được Leader hoặc Manager gán ca.",
    schema: Range,
    default: { start: "08:30", end: "18:00" } as Shift,
  } satisfies SettingDef<Shift>,
  lunch: {
    key: "workload.lunch",
    label: "Workload: nghỉ trưa",
    description: "Khối nghỉ trưa chung cho mọi ca: khoá trên lịch, không đặt việc, không tính vào sức chứa.",
    schema: Range,
    default: { start: "12:00", end: "13:30" } as Shift,
  } satisfies SettingDef<Shift>,
  workDays: {
    key: "workload.work_days",
    label: "Workload: ngày làm việc",
    description: "Thứ trong tuần: 1 = thứ Hai … 7 = Chủ nhật.",
    schema: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    default: [1, 2, 3, 4, 5],
  } satisfies SettingDef<number[]>,
  holidays: {
    key: "workload.holidays",
    label: "Workload: ngày nghỉ lễ",
    description: "Các ngày nghỉ chung (YYYY-MM-DD): không xếp việc, việc lặp 'mỗi ngày làm việc' bỏ qua.",
    schema: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(400),
    default: [] as string[],
  } satisfies SettingDef<string[]>,
  hours: {
    key: "workload.default_hours",
    label: "Workload: giờ mặc định theo loại",
    description: "Việc chưa có giờ dự kiến tính tạm theo bảng này; dòng khớp đầu tiên thắng (từ khoá hoặc tag, rồi giờ mặc định của list, rồi dòng 'Việc khác').",
    schema: z.array(HoursRule).min(1).max(30),
    default: [
      { name: "Họp catchup", kind: "meeting", keywords: ["catchup", "catch up"], tags: ["catchup"], minutes: 30 },
      { name: "Họp chưa có giờ kết thúc", kind: "meeting", keywords: [], tags: [], minutes: 120 },
      { name: "Việc setup", kind: "any", keywords: ["setup"], tags: ["setup"], minutes: 420 },
      { name: "Việc khác", kind: "any", keywords: [], tags: [], minutes: DEFAULT_TASK_MIN },
    ] as HoursRuleT[],
  } satisfies SettingDef<HoursRuleT[]>,
} as const;

registerSettings(...(Object.values(WORKLOAD_SETTINGS) as SettingDef[]));

export interface WorkloadConfig {
  params: WorkloadParamsT;
  shifts: Shift[];
  defaultShift: Shift;
  lunch: Shift;
  workDays: number[];
  holidays: string[];
  hours: HoursRuleT[];
}

/** The settings as they are now (a missing or invalid key falls back to its default). */
export async function loadWorkloadConfig(db: Executor): Promise<WorkloadConfig> {
  const S = WORKLOAD_SETTINGS;
  const [params, shifts, defaultShift, lunch, workDays, holidays, hours] = await Promise.all([
    readSetting(db, S.params), readSetting(db, S.shifts), readSetting(db, S.defaultShift), readSetting(db, S.lunch), readSetting(db, S.workDays), readSetting(db, S.holidays), readSetting(db, S.hours),
  ]);
  return { params, shifts, defaultShift, lunch, workDays, holidays, hours };
}

/** Folds text for comparing: lower case, no accents, single spaces. */
const foldCache = new Map<string, string>();
export function fold(s: string): string {
  const hit = foldCache.get(s);
  if (hit !== undefined) return hit;
  const r = s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ").trim();
  if (foldCache.size > 20000) foldCache.clear();
  foldCache.set(s, r);
  return r;
}
