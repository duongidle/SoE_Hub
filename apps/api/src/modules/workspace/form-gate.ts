import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";
import { loadFormRow, responseCount, stateOf, tableAlive } from "../form/shared";
import type { TaskRow } from "./tasks";

/**
 * A task of an onboarding plan whose item has a form attached is done by handing in the form, not by a tick (design module10 5.2). This file only says WHICH form
 * (the gate in `changeStatus`); `form-complete.ts` is what the form module calls after a response is saved. The gate is open (null) when the form is gone or does
 * not take responses any more (closed, paused, not started): the receiver then ticks the task directly (Opus 11/12), so nobody is stuck.
 */
export interface GateForm { id: string; code: string; name: string }

export async function formOfTask(db: Executor, t: Pick<TaskRow, "sourceModule" | "sourceRef">): Promise<GateForm | null> {
  if (t.sourceModule !== "onboarding" || !t.sourceRef) return null;
  const r = await db.execute(sql`/*scope:system*/ SELECT f.id FROM onb_occurrences o JOIN onb_items i ON i.id = o.item_id JOIN forms f ON f.id = i.form_id AND f.deleted_at IS NULL
    WHERE o.id::text = ${t.sourceRef}`);
  const id = (r.rows[0] as { id: string } | undefined)?.id;
  if (!id) return null;
  const f = await loadFormRow(db, sql`id = ${id}::uuid`);
  if (!f) return null;
  // A form with no place to save takes no answer (design module7 7S-5): the receiver ticks the task directly, nobody waits on a Send button that is not there.
  if (!f.tableId) return null;
  const st = stateOf(f, { now: new Date(), responses: await responseCount(db, f.id), tableAlive: await tableAlive(db, f.tableId) });
  return st.state === "open" ? { id: f.id, code: f.code, name: f.name } : null;
}
