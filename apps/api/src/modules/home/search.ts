import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, idToPath } from "@soe/shared";
import { scopeSql } from "../../auth/access";
import type { HandlerCtx } from "../../core/types";
import { skillKind } from "../aihub/kind";
import { LEVEL_SQL, loadTableAccess } from "../datahub/access";
import { searchSkills } from "../aihub/ops";
import { articleKind } from "../knowledge/kind";
import { searchArticles } from "../knowledge/search";
import { viewDash } from "../metrics/dashboard-access";
import { taskLink } from "../workspace/notify";
import { searchWorkhub } from "../workspace/search";

/**
 * Ctrl K across modules (`home.search`, V1-S1). A text goes to the function each module already has for "what may this person see"; nothing here
 * writes its own permission condition:
 * deal rows -> `TableAccess.rows()` of the Deals tables the person reads (the split lock decides which rows); tasks -> `searchWorkhub` (the visibility
 * function of Workhub); Knowledge and AI Hub -> `searchArticles` / `searchSkills` (live and readable); datahubs and tables -> the share level
 * (`LEVEL_SQL`); forms -> the person's own; dashboards -> candidates by name, each confirmed by `viewDash`; people -> the org scope of the person.
 * Without accents (`soe_unaccent(lower())`), prefix and inside words. The Deals and Datahub rows are looked up through the trigram index of `dh_rows.search`
 * (never a scan of a whole table per keystroke); a text of one letter returns nothing.
 */
export const SEARCH_KINDS = ["deal", "task", "article", "skill", "datahub", "table", "form", "dashboard", "person"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];
export const KIND_LABELS: Record<SearchKind | "recent", string> = { deal: "Deal", task: "Việc", article: "Bài Knowledge", skill: "Skill AI", datahub: "Datahub", table: "Bảng", form: "Form", dashboard: "Dashboard", person: "Người", recent: "Mở gần đây" };
export const MIN_CHARS = 2;

export const SearchItem = z.object({ kind: z.enum([...SEARCH_KINDS, "recent"] as [string, ...string[]]), id: z.uuid(), title: z.string(), subtitle: z.string().nullable(), path: z.string() });
export type SearchItemT = { kind: string; id: string; title: string; subtitle: string | null; path: string };

type Ctx = HandlerCtx;
const likeOf = (q: string): string => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
const nameLike = (col: ReturnType<typeof sql>, like: string) => sql`soe_unaccent(lower(${col})) LIKE soe_unaccent(lower(${like})) ESCAPE '\\'`;

export const dashboardPath = (id: string, role: string): string => (role === "owner" ? `/datahub/dashboard/${idToPath(id)}` : `/dashboard/${idToPath(id)}`);
export const datahubPath = (id: string, systemKey: string | null): string => (systemKey === "deal" ? "/quan-ly-deal" : `/datahub/${idToPath(id)}`);

async function dealRows(ctx: Ctx, q: string, limit: number): Promise<SearchItemT[]> {
  const me = ctx.actor.userId;
  const like = likeOf(q);
  // The Deals tables the person reads (template role set `deals`): the same rows of tables the Quản lý Deal menu lists for them.
  const tables = (await ctx.db.execute(sql`SELECT t.id, t.name FROM dh_tables t JOIN dh_datahubs d ON d.id = t.datahub_id
    WHERE /*scope:system*/ t.role_set = 'deals' AND t.deleted_at IS NULL AND d.deleted_at IS NULL AND ${LEVEL_SQL(me)} IS NOT NULL ORDER BY t.created_at LIMIT 10`)).rows as { id: string; name: string }[];
  const out: SearchItemT[] = [];
  for (const t of tables) {
    if (out.length >= limit) break;
    const acc = await loadTableAccess(ctx, t.id, "view");
    const cols = (await ctx.db.execute(sql`SELECT role, key FROM dh_columns WHERE /*scope*/ table_id = ${t.id}::uuid AND role IN ('ten_cong_ty', 'ma_deal') AND deleted_at IS NULL`)).rows as { role: string; key: string }[];
    const nameKey = cols.find((c) => c.role === "ten_cong_ty")?.key;
    if (!nameKey) continue;
    const codeKey = cols.find((c) => c.role === "ma_deal")?.key;
    // `search` (trigram index) narrows the rows, the name column confirms the match is on the company name.
    const rows = (await ctx.db.execute(sql`SELECT r.id, r.data ->> ${nameKey} AS name${codeKey ? sql`, r.data ->> ${codeKey} AS code` : sql``}
      FROM ${acc.rel()} r WHERE ${acc.rows("r")} AND r.deleted_at IS NULL AND ${nameLike(sql`r.search`, like)} AND ${nameLike(sql`coalesce(r.data ->> ${nameKey}, '')`, like)}
      ORDER BY r.updated_at DESC, r.id LIMIT ${limit - out.length}`)).rows as { id: string; name: string | null; code?: string | null }[];
    for (const r of rows) out.push({ kind: "deal", id: r.id, title: r.name ?? "", subtitle: [r.code, t.name].filter(Boolean).join(" · ") || null, path: `/quan-ly-deal/${idToPath(t.id)}?row=${r.id}` });
  }
  return out;
}

async function datahubsAndTables(ctx: Ctx, q: string, limit: number, want: Set<string>): Promise<{ datahub: SearchItemT[]; table: SearchItemT[] }> {
  const me = ctx.actor.userId;
  const like = likeOf(q);
  const datahub: SearchItemT[] = [];
  const table: SearchItemT[] = [];
  if (want.has("datahub")) {
    const r = (await ctx.db.execute(sql`SELECT d.id, d.name, d.system_key, u.full_name AS owner FROM dh_datahubs d JOIN users u ON u.id = d.owner_id
      WHERE /*scope:system*/ d.deleted_at IS NULL AND d.system_key IS NULL AND (d.owner_id = ${me}::uuid OR EXISTS (SELECT 1 FROM dh_shares s WHERE s.datahub_id = d.id AND s.grantee_id = ${me}::uuid))
        AND ${nameLike(sql`d.name`, like)} ORDER BY d.updated_at DESC, d.id LIMIT ${limit}`)).rows as { id: string; name: string; system_key: string | null; owner: string | null }[];
    for (const x of r) datahub.push({ kind: "datahub", id: x.id, title: x.name, subtitle: "Datahub", path: datahubPath(x.id, x.system_key) });
  }
  if (want.has("table")) {
    const r = (await ctx.db.execute(sql`SELECT t.id, t.name, d.name AS dh_name, d.system_key FROM dh_tables t JOIN dh_datahubs d ON d.id = t.datahub_id
      WHERE /*scope:system*/ t.deleted_at IS NULL AND d.deleted_at IS NULL AND ${LEVEL_SQL(me)} IS NOT NULL AND ${nameLike(sql`t.name`, like)} ORDER BY t.updated_at DESC, t.id LIMIT ${limit}`)).rows as { id: string; name: string; dh_name: string; system_key: string | null }[];
    for (const x of r) table.push({ kind: "table", id: x.id, title: x.name, subtitle: x.dh_name, path: x.system_key === "deal" ? `/quan-ly-deal/${idToPath(x.id)}` : `/datahub/bang/${idToPath(x.id)}` });
  }
  return { datahub, table };
}

async function forms(ctx: Ctx, q: string, limit: number): Promise<SearchItemT[]> {
  const r = (await ctx.db.execute(sql`SELECT f.id, f.name FROM forms f WHERE /*scope:system*/ f.kind = 'form' AND f.owner_id = ${ctx.actor.userId}::uuid AND f.deleted_at IS NULL AND ${nameLike(sql`f.name`, likeOf(q))} ORDER BY f.updated_at DESC, f.id LIMIT ${limit}`)).rows as { id: string; name: string }[];
  return r.map((x) => ({ kind: "form", id: x.id, title: x.name, subtitle: "Form của tôi", path: `/form/${idToPath(x.id)}` }));
}

/** Candidates by name (own, shared with the person, shown to the datahub's readers, public to guests), each confirmed by `viewDash` so the rule stays in one place. */
async function dashboards(ctx: Ctx, q: string, limit: number): Promise<SearchItemT[]> {
  const me = ctx.actor.userId;
  const cand = (await ctx.db.execute(sql`SELECT d.id FROM mt_dashboards d JOIN dh_datahubs h ON h.id = d.datahub_id
    WHERE /*scope:system*/ d.deleted_at IS NULL AND h.deleted_at IS NULL AND ${nameLike(sql`d.name`, likeOf(q))}
      AND (h.owner_id = ${me}::uuid OR EXISTS (SELECT 1 FROM mt_dashboard_shares s WHERE s.dashboard_id = d.id AND s.grantee_id = ${me}::uuid)
        OR (d.config ->> 'as_viewer' = 'true' AND EXISTS (SELECT 1 FROM dh_shares s WHERE s.datahub_id = h.id AND s.grantee_id = ${me}::uuid)) OR d.config ->> 'guest_visible' = 'true')
    ORDER BY d.updated_at DESC, d.id LIMIT ${limit * 3}`)).rows as { id: string }[];
  const out: SearchItemT[] = [];
  for (const c of cand) {
    if (out.length >= limit) break;
    try {
      const v = await viewDash(ctx, c.id);
      out.push({ kind: "dashboard", id: c.id, title: String(v.row.name), subtitle: v.role === "owner" ? v.datahubName : `${v.datahubName}${v.ownerName ? ` · ${v.ownerName}` : ""}`, path: dashboardPath(c.id, v.role) });
    } catch (e) {
      if (!(e instanceof AppError && (e.code === "not_found" || e.code === "forbidden"))) throw e;
    }
  }
  return out;
}

/** People of the person's org scope (the same rule as the org chart: Admin all, the others their own tree). */
async function people(ctx: Ctx, q: string, limit: number): Promise<SearchItemT[]> {
  const scope = await ctx.access.scope("org");
  const like = likeOf(q);
  const r = (await ctx.db.execute(sql`SELECT u.id, u.full_name, u.email, u.roles FROM users u
    WHERE u.kind = 'person' AND u.status = 'active' AND ${scopeSql(sql`u.id`, scope)}
      AND (${nameLike(sql`u.full_name`, like)} OR lower(u.email) LIKE lower(${like}) ESCAPE '\\') ORDER BY u.full_name, u.id LIMIT ${limit}`)).rows as { id: string; full_name: string | null; email: string | null; roles: string[] | null }[];
  return r.map((x) => ({ kind: "person", id: x.id, title: x.full_name ?? x.email ?? "", subtitle: [x.roles?.join(", "), x.email].filter(Boolean).join(" · ") || null, path: `/to-chuc?nguoi=${x.id}` }));
}

export interface SearchGroup {
  kind: SearchKind;
  label: string;
  items: SearchItemT[];
}

/** The search itself. `kinds` limits the groups; a group the person has no right to is left out (no error). */
export async function searchAll(ctx: Ctx, i: { q: string; kinds?: readonly SearchKind[]; limit: number }): Promise<SearchGroup[]> {
  const q = i.q.trim();
  if (q.length < MIN_CHARS) return [];
  const want = new Set<SearchKind>(i.kinds?.length ? i.kinds : SEARCH_KINDS);
  const [useDh, canForm, canArticle, canSkill] = await Promise.all([ctx.access.can("datahub:datahub:use"), ctx.access.can("form:form:create"), ctx.access.can(articleKind.perms.read as never), ctx.access.can(skillKind.perms.read as never)]);
  const found: Partial<Record<SearchKind, SearchItemT[]>> = {};
  const guard = async (kind: SearchKind, run: () => Promise<SearchItemT[]>): Promise<void> => {
    if (!want.has(kind)) return;
    try {
      found[kind] = await run();
    } catch (e) {
      if (!(e instanceof AppError && e.code === "forbidden")) throw e; // e.g. not a Workhub member
      found[kind] = [];
    }
  };
  // One after another: the connection of a request is one, and each query is short.
  if (useDh) await guard("deal", () => dealRows(ctx, q, i.limit));
  await guard("task", async () => {
    const r = await searchWorkhub(ctx as never, { q, groups: "tasks", limit: i.limit, status: "open" });
    return r.tasks.map((t) => ({ kind: "task", id: t.id, title: t.name, subtitle: t.due_date ? `Hạn ${t.due_date}` : null, path: taskLink(t.id) }));
  });
  if (canArticle) {
    await guard("article", async () => (await searchArticles(ctx as never, { q, sort: "relevance", limit: i.limit, offset: 0 })).items.map((a) => ({ kind: "article", id: a.id as string, title: a.title as string, subtitle: ((a.category as string | null) ?? null) || "Knowledge", path: articleKind.webPath(a.id as string) })));
  }
  if (canSkill) {
    await guard("skill", async () => (await searchSkills(ctx as never, { q, sort: "relevance", limit: i.limit, offset: 0 })).items.map((s) => ({ kind: "skill", id: s.id as string, title: s.name as string, subtitle: ((s.group as string | null) ?? null) || "AI Hub", path: `/ai-hub/${idToPath(s.id as string)}` })));
  }
  if (useDh && (want.has("datahub") || want.has("table"))) {
    const r = await datahubsAndTables(ctx, q, i.limit, want);
    if (want.has("datahub")) found.datahub = r.datahub;
    if (want.has("table")) found.table = r.table;
  }
  if (canForm) await guard("form", () => forms(ctx, q, i.limit));
  if (useDh) await guard("dashboard", () => dashboards(ctx, q, i.limit));
  if (useDh) await guard("person", () => people(ctx, q, i.limit));
  return SEARCH_KINDS.filter((k) => (found[k]?.length ?? 0) > 0).map((k) => ({ kind: k, label: KIND_LABELS[k], items: found[k]! }));
}
