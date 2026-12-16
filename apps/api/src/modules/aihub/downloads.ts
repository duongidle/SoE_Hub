import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";

/** The one place that counts a download (a single skill, or each skill of a set): the counter, and the person (for "người đang dùng"). */
export async function recordDownload(db: Executor, postId: string, userId: string): Promise<void> {
  await db.execute(sql`UPDATE posts SET download_count = download_count + 1 WHERE /*scope:system*/ id = ${postId}::uuid`);
  await db.execute(sql`INSERT INTO skill_downloads (post_id, user_id) VALUES (${postId}::uuid, ${userId}::uuid)
    ON CONFLICT (post_id, user_id) DO UPDATE SET last_at = now()`);
}
