import { sql } from "drizzle-orm";
import type { StepEnv } from "./steps";
import { triggerStart } from "./runner";
import type { RunTrigger } from "./run-model";

/**
 * Grouping of a notice (module13 13C-A, the "gộp" of the old due reminders): the runs of one tick for one moment of a date trigger share `trigger.batch`. A "Gửi thông báo" step with
 * `group.over` asks here how many runs of the batch each person is told about; over the number the person gets one grouped notice instead of one each (like `sendDueByPerson`).
 *
 * A sibling counts when it is not cancelled and the trigger still matches it (the condition of the trigger is checked as the run itself would); its recipients are worked out from the
 * output of the trigger (a recipient that needs another step above cannot be known here and is not counted). Counts are kept 10 minutes per batch and step.
 */
const KEEP_MS = 10 * 60_000;
const MAX_SIBLINGS = 20_000;
const cache = new Map<string, { at: number; counts: Map<string, number> }>();

export type RecipientsOf = (env: StepEnv) => Promise<string[]>;

export async function batchCounts(env: StepEnv, nodeId: string, batch: string, over: number, recipientsOf: RecipientsOf): Promise<Map<string, number>> {
  const key = `${env.auto.id}:${nodeId}:${batch}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.counts;
  const counts = new Map<string, number>();
  const total = (await env.db.execute(sql`SELECT count(*)::int AS n FROM automation_runs WHERE /*scope:system*/ automation_id = ${env.auto.id}::uuid AND trigger ->> 'batch' = ${batch} AND status NOT IN ('cancelled', 'skipped')`)).rows[0] as { n: number };
  // Nobody can be over the number with fewer runs than that: no need to read the siblings.
  if (total.n > over) {
    const sibs = (await env.db.execute(sql`SELECT id, chain_depth, trigger FROM automation_runs WHERE /*scope:system*/ automation_id = ${env.auto.id}::uuid AND trigger ->> 'batch' = ${batch} AND status NOT IN ('cancelled', 'skipped') ORDER BY created_at, id LIMIT ${MAX_SIBLINGS}`)).rows as { id: string; chain_depth: number; trigger: RunTrigger }[];
    for (const s of sibs) {
      const run = { id: s.id, chainDepth: s.chain_depth, trigger: s.trigger };
      const sib: StepEnv = { ...env, run, data: {} };
      let who: string[];
      try {
        const out = await triggerStart({ tree: env.tree, auto: env.auto, run, mode: "real" })(sib);
        if (typeof out === "string") continue;
        sib.data = { [s.trigger.node_id]: out } as StepEnv["data"];
        who = await recipientsOf(sib);
      } catch {
        continue; // a run the trigger cannot read (the row is gone, a recipient needs a later step): not counted
      }
      for (const u of new Set(who)) counts.set(u, (counts.get(u) ?? 0) + 1);
    }
  }
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), counts });
  return counts;
}

/** Tests: forget what was counted. */
export const forgetBatchCounts = (): void => cache.clear();
