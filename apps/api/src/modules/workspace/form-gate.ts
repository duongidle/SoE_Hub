import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";
import type { TaskRow } from "./tasks";

/**
 * A task of an onboarding plan whose item has a form attached is done by handing in the form, not by a tick (design module10 5.2). This file only says WHICH form
 * (the gate in `changeStatus`); `form-complete.ts` is what the form module calls after a response is saved.
 */
export interface GateForm { id: string; code: string; name: string }

export async function formOfTask(db: Executor, t: Pick<TaskRow, "sourceModule" | "sourceRef">): Promise<GateForm | null> {
  if (t.sourceModule !== "onboarding" || !t.sourceRef) return null;
  const r = await db.execute(sql`/*scope:system*/ SELECT f.id, f.code, f.name FROM onb_occurrences o JOIN onb_items i ON i.id = o.item_id JOIN forms f ON f.id = i.form_id AND f.deleted_at IS NULL
    WHERE o.id::text = ${t.sourceRef}`);
  return (r.rows[0] as GateForm | undefined) ?? null;
}
