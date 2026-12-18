import { sql } from "drizzle-orm";
import type { Db } from "@soe/db";
import { NOTIFICATION_TYPES } from "../notification/catalog";
import { notify, stableId } from "../notification/notify";
import { vnShow } from "../notification/due-engine";
import { addDays, vnDate } from "./workload-calc";
import { loadWorkloadConfig } from "./workload-settings";
import { computeWorkload } from "./workload";

/** How far ahead the warning looks (design module10 7: "ngày sắp quá tải trong 7 ngày tới"). */
export const WARN_DAYS = 7;

const hoursText = (min: number): string => {
  const h = Math.round((min / 60) * 10) / 10;
  return `${String(h).replace(".", ",")} giờ`;
};

/**
 * Daily: tells each person who has an overloaded day in the next 7 days (the same numbers as `workspace.workload.get`, computed by `computeWorkload`).
 * One notification per person per day (stable id), so a second run the same day sends nothing. Returns the notifications made.
 */
export async function runWorkloadWarnings(db: Db, now = new Date()): Promise<number> {
  const today = vnDate(now);
  const people = (await db.execute(sql`SELECT DISTINCT t.assignee_id AS id FROM ws_tasks t JOIN users u ON u.id = t.assignee_id /*scope:system*/
    WHERE t.deleted_at IS NULL AND t.status IN ('todo', 'doing', 'review') AND t.kind = 'task' AND t.due_date IS NOT NULL AND t.due_date <= ${addDays(today, WARN_DAYS)}::date
      AND u.kind = 'person' AND u.status = 'active' AND u.roles && ARRAY['manager', 'leader', 'user']::text[]`)).rows as { id: string }[];
  if (people.length === 0) return 0;
  const cfg = await loadWorkloadConfig(db);
  let n = 0;
  for (const p of people) {
    const w = await computeWorkload(db, { userId: p.id, member: true, isManager: false, isLeader: false, tree: [], team: [] }, p.id, { from: today, days: WARN_DAYS, now, cfg, detail: false });
    const over = w.days.filter((d) => d.overloaded);
    if (over.length === 0) continue;
    const list = over.slice(0, 5).map((d) => `${vnShow(d.date)} (vượt ${hoursText(d.over_min)})`).join(", ");
    n += await notify.send(db, {
      type: NOTIFICATION_TYPES.workspaceWorkloadWarn,
      recipients: [p.id],
      sourceEventId: stableId("workspace.workload.warn", p.id, today),
      render: () => ({
        title: over.length === 1 ? `Có một ngày vượt ${hoursText(Math.round(cfg.params.capacity_hours * 60))}` : `Có ${over.length} ngày vượt ${hoursText(Math.round(cfg.params.capacity_hours * 60))}`,
        body: `Trong ${WARN_DAYS} ngày tới: ${list}${over.length > 5 ? ` và ${over.length - 5} ngày khác` : ""}. Mở Workload để dời lịch hoặc xin dời hạn.`,
        link: "/workhub?v=workload",
        data: { days: over.map((d) => ({ date: d.date, over_min: d.over_min })) },
      }),
    });
  }
  return n;
}
