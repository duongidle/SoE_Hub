import { sql } from "drizzle-orm";
import type { Actor } from "@soe/shared";
import type { Executor } from "@soe/db";
import type { PostKind } from "./types";

/**
 * Fields filled by an AI connection (R17, "AI soạn nháp"). The hub never calls a model: when a version is saved by an AI connection (the actor
 * has a connection and came by MCP or API) the fields that save changed are written to `content.ai_fields`, with where they came from in
 * `content.ai_source`. A person who saves a field by hand takes it out of `ai_fields`. Shared by every kind of post (article, skill):
 * the engine calls `stampAiFields` in `saveDraft`, nobody else writes these two keys. Parsers keep them because they start from the current content.
 */
export interface AiSource {
  /** Name of the connection (token). */
  connection: string | null;
  /** When the AI saved it, ISO time. */
  at: string;
  /** File names attached to that save, if any. */
  files: string[];
}
export const AI_KEYS = ["ai_fields", "ai_source"] as const;

type Rec = Record<string, unknown>;
export const isAiActor = (a: Pick<Actor, "via" | "connectionId">): boolean => !!a.connectionId && (a.via === "mcp" || a.via === "api");

const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && v.length === 0);
const same = (a: unknown, b: unknown): boolean => (isEmpty(a) && isEmpty(b)) || JSON.stringify(a) === JSON.stringify(b);

/** The AI fields stored in a content (what the web draws the mark and the band from). */
export function aiOf(content: Rec): { fields: string[]; source: AiSource | null } | null {
  const f = content.ai_fields;
  if (!Array.isArray(f) || !f.length) return null;
  return { fields: f.filter((x): x is string => typeof x === "string"), source: (content.ai_source as AiSource | undefined) ?? null };
}

/** Returns `next` with `ai_fields` / `ai_source` brought up to date for this save (`base` is the content it was saved over, null for a new post). */
export async function stampAiFields(db: Executor, actor: Actor, k: PostKind, base: Rec | null, next: Rec): Promise<Rec> {
  const skip = new Set<string>([...AI_KEYS, ...(k.derivedFields ?? [])]);
  const set = new Set<string>(((base?.ai_fields as unknown[] | undefined) ?? []).filter((x): x is string => typeof x === "string"));
  const ai = isAiActor(actor);
  let touched = false;
  for (const key of Object.keys(next)) {
    if (skip.has(key) || same(base?.[key], next[key])) continue;
    if (ai && !isEmpty(next[key])) { set.add(key); touched = true; }
    else set.delete(key);
  }
  for (const key of [...set]) if (skip.has(key) || isEmpty(next[key])) set.delete(key);
  const out: Rec = { ...next };
  delete out.ai_fields;
  delete out.ai_source;
  if (!set.size) return out;
  out.ai_fields = [...set].sort();
  if (ai && touched) out.ai_source = await sourceOf(db, actor, k, next);
  else if (base?.ai_source) out.ai_source = base.ai_source;
  return out;
}

async function sourceOf(db: Executor, actor: Actor, k: PostKind, content: Rec): Promise<AiSource> {
  let name = actor.connectionName ?? null;
  if (!name && actor.connectionId) {
    const r = await db.execute(sql`SELECT name FROM api_tokens WHERE /*scope:system*/ id = ${actor.connectionId}::uuid`);
    name = (r.rows[0] as { name?: string } | undefined)?.name ?? null;
  }
  const ids = k.fileIds(content);
  const files = ids.length ? ((await db.execute(sql`SELECT filename FROM files WHERE /*scope:system*/ id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND deleted_at IS NULL ORDER BY filename`)).rows as { filename: string }[]).map((f) => f.filename) : [];
  return { connection: name, at: new Date().toISOString(), files };
}
