import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";

/**
 * Settings of a tree (design module10 12.1, `ws_settings`): one row per (tree, key), written by the Manager of the tree. Today the key `due_rules`
 * (reminders of deadlines, moved here from `system_settings` by migration 0053). The "last run" marker of the reminder job stays in `system_settings`
 * because the engine is shared with the Deal reminders.
 */
export type TreeSettingKey = "due_rules" | "list_health";

export async function readTreeSetting<T>(db: Executor, treeId: string, key: TreeSettingKey): Promise<T | null> {
  const r = await db.execute(sql`SELECT value FROM ws_settings WHERE /*scope:system*/ tree_id = ${treeId}::uuid AND key = ${key} AND deleted_at IS NULL`);
  return ((r.rows[0] as { value: T } | undefined)?.value ?? null) as T | null;
}

export async function writeTreeSetting(db: Executor, treeId: string, key: TreeSettingKey, value: unknown, actorId: string): Promise<void> {
  await db.execute(sql`INSERT INTO ws_settings (id, tree_id, key, value, created_by, updated_by) /*scope:system*/
    VALUES (gen_random_uuid(), ${treeId}::uuid, ${key}, ${JSON.stringify(value)}::jsonb, ${actorId}::uuid, ${actorId}::uuid)
    ON CONFLICT (tree_id, key) DO UPDATE SET value = EXCLUDED.value, deleted_at = NULL, updated_at = now(), updated_by = EXCLUDED.updated_by, version = ws_settings.version + 1`);
}
