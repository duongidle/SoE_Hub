import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";

/**
 * Versions of the content of a task region or a list note (design module10 3.8, Stage 10I). ONE place records them: `recordVersion`, called by `setContent`
 * (tasks.ts) and by the note of a list (lists.ts). Reading, restoring and the nightly clean-up: `versions.ts`. The audit log never gets the text (design 3.8).
 */
export const VERSION_OBJECTS = ["task", "list"] as const;
export type VersionObject = (typeof VERSION_OBJECTS)[number];
export const VERSION_REGIONS = ["description", "result", "note"] as const;
export type VersionRegion = (typeof VERSION_REGIONS)[number];
/** Saves by the same person this soon after the FIRST save of a group fold into one version (Opus 10/12: 10 minutes; the group is bounded, so a long session still leaves restore points). */
export const MERGE_MINUTES = 10;
/** Older versions are dropped after this many days; the newest of each object and region always stays. */
export const KEEP_DAYS = 365;

export interface VersionInput {
  objectType: VersionObject;
  objectId: string;
  region: VersionRegion;
  content: unknown;
  text: string;
  /** The `version` of the live content this save produced. */
  version: number;
  userId: string;
  /** A restore never folds into the group before it, and nothing folds into it. */
  restoredFrom?: string;
}

/** Records one save: folds into the person's open group (same person, first save under 10 minutes ago, not a restore) or starts a new one. Returns the id of the row. */
export async function recordVersion(ex: Executor, v: VersionInput): Promise<string> {
  const json = JSON.stringify(v.content ?? null);
  if (!v.restoredFrom) {
    const folded = await ex.execute(sql`UPDATE ws_content_versions SET content = ${json}::jsonb, text = ${v.text}, version = ${v.version}, saved_at = now() /*scope:system*/
      WHERE id = (SELECT id FROM ws_content_versions WHERE object_type = ${v.objectType} AND object_id = ${v.objectId}::uuid AND region = ${v.region} ORDER BY saved_at DESC, id DESC LIMIT 1)
        AND saved_by = ${v.userId}::uuid AND restored_from IS NULL AND created_at > now() - make_interval(mins => ${MERGE_MINUTES}) RETURNING id`);
    if (folded.rows.length > 0) return (folded.rows[0] as { id: string }).id;
  }
  const ins = await ex.execute(sql`INSERT INTO ws_content_versions (id, object_type, object_id, region, content, text, version, saved_by, restored_from) /*scope:system*/
    VALUES (gen_random_uuid(), ${v.objectType}, ${v.objectId}::uuid, ${v.region}, ${json}::jsonb, ${v.text}, ${v.version}, ${v.userId}::uuid, ${v.restoredFrom ?? null}::uuid) RETURNING id`);
  return (ins.rows[0] as { id: string }).id;
}

/** Nightly: versions older than `KEEP_DAYS`, except the newest of each object and region. Returns how many went. */
export async function purgeContentVersions(ex: Executor, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 86400_000);
  const r = await ex.execute(sql`DELETE FROM ws_content_versions v /*scope:system*/ WHERE v.saved_at < ${cutoff}
    AND EXISTS (SELECT 1 FROM ws_content_versions n WHERE n.object_type = v.object_type AND n.object_id = v.object_id AND n.region = v.region AND (n.saved_at, n.id) > (v.saved_at, v.id))`);
  return r.rowCount ?? 0;
}
