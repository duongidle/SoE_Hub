type Obj = Record<string, unknown>;

/**
 * Fields that only make sense for one value of a sibling field, by `type.key`; the server (`node-catalog.ts` superRefine, `steps.ts`, `maintenance.ts`) is the source of which.
 * A hidden field keeps the value already saved. With the mode not chosen yet, the fields that depend on it stay hidden.
 * Nodes whose mode is a union by `mode`/`kind` (value, condition, recipient) are drawn by variant and need no rule here.
 */
const SHOWN_WHEN: Record<string, (value: Obj) => boolean> = {
  "logic.delay.amount": (v) => v.mode === "duration",
  "logic.delay.unit": (v) => v.mode === "duration",
  "logic.delay.until": (v) => v.mode === "until",
  "logic.loop.list": (v) => v.source === "list",
  "logic.loop.count": (v) => v.source === "count",
  "trigger.schedule.minute": (v) => v.frequency === "hourly",
  "trigger.schedule.time": (v) => v.frequency === "daily" || v.frequency === "weekly" || v.frequency === "monthly",
  "trigger.schedule.weekday": (v) => v.frequency === "weekly",
  "trigger.schedule.day_of_month": (v) => v.frequency === "monthly",
  // "Gắn việc cần xử lý" is optional: the instalment is asked only once a kind of work is chosen.
  "notify.send.object_id": (v) => typeof v.object_type === "string" && v.object_type !== "",
  // A GET sends no body; the kind of body only matters when there is one.
  "http.request.body_mode": (v) => (v.method ?? "GET") !== "GET",
  "http.request.body": (v) => (v.method ?? "GET") !== "GET" && (v.body_mode ?? "none") !== "none",
};

export const isShown = (type: string, key: string, value: Obj): boolean => SHOWN_WHEN[`${type}.${key}`]?.(value) ?? true;
export const SHOWN_WHEN_KEYS = Object.keys(SHOWN_WHEN);
