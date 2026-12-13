import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { firstImageSrc } from "../publish/tiptap";

type Raw = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A cover link lives this long at least: the list page lazy-loads images, so a 5 minute download link would break the cards scrolled to later. */
const COVER_TTL_SECONDS = 3600;

export interface CoverDeps { db: Executor; cfg: Config; storage: StorageDriver }

/**
 * Where the cover of an article comes from (design module8 3.1): the file the author chose, else the first image of the body (a web address),
 * else nothing (the web draws a cover from the category). Worked out once when the version is published (`live_facets.cover_file|cover_src`,
 * `knowledge/kind.ts` `summarize`), so a list never scans the body.
 */
export function coverSource(content: Record<string, unknown>): { cover_file: string | null; cover_src: string | null } {
  const file = typeof content.cover === "string" ? content.cover : null;
  return { cover_file: file, cover_src: file ? null : firstImageSrc(content.body) };
}

/**
 * Sets `cover_url` on cards / details: the address of the image, or null when the article has no image. The caller already limited the items to
 * articles the viewer may read, so anyone who reads an article (a Guest "Cho sale" too) gets its cover. A chosen file that is gone, not ready or
 * deleted gives null (the web draws the category cover). `cover_file` / `cover_src` are internal and removed.
 */
export async function withCovers<T extends Raw>(d: CoverDeps, items: T[]): Promise<(Omit<T, "cover_file" | "cover_src"> & { cover_url: string | null })[]> {
  const ids = [...new Set(items.map((x) => x.cover_file).filter((x): x is string => typeof x === "string"))];
  const rows = ids.length ? ((await d.db.execute(sql`SELECT id, storage_key, filename, content_type FROM files WHERE /*scope:system*/ id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND status = 'ready' AND deleted_at IS NULL`)).rows as { id: string; storage_key: string; filename: string; content_type: string }[]) : [];
  const urls = new Map<string, string>();
  const ttl = Math.max(d.cfg.DOWNLOAD_URL_TTL_SECONDS, COVER_TTL_SECONDS);
  for (const f of rows) urls.set(f.id, (await d.storage.createDownloadUrl({ key: f.storage_key, filename: f.filename, contentType: f.content_type, ttlSeconds: ttl, inline: true })).url);
  return items.map((x) => {
    const { cover_file, cover_src, ...rest } = x;
    return { ...rest, cover_url: (cover_file ? urls.get(cover_file) : null) ?? cover_src ?? null } ;
  });
}
