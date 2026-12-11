import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, businessDate } from "@soe/shared";
import type { Actor } from "@soe/shared";
import type { Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import type { HandlerCtx } from "../../core/types";
import { readTreeSetting, writeTreeSetting } from "./settings";
import { LIST_ROLES, taskVisibleSql, uuidArray, type Viewer } from "./visibility";
import { nameKey, openableListSql, who, type ListRow } from "./lists";

type Ctx = HandlerCtx<Actor>;
const Id = z.uuid();
const LREAD = "workspace:list:read" as const;
const LWRITE = "workspace:list:write" as const;

/**
 * Progress and "needs attention" flags of a list (design module10 2.6), ONE place (`healthOf`): the list screen, the page "Các list", the AI and the
 * web only show what it returns.
 * - Progress = tasks `done` / tasks that are not `cancelled` and not `wont_do`, for the list and for each group. Not by hours. Sub-tasks count as tasks.
 *   A person who may not see every task of the list gets the progress of the tasks they see (the same visibility function as every read of tasks).
 * - Flags: only for a person who manages the list (list manager, or the Manager of the tree), only for a TEAM list that is `active`; no switch to turn them off.
 *   `no_next` no open task; `cold` no activity (a task made or changed, a comment on the list or on a task of it) for N days, N set per tree (default 14);
 *   `late_group` a group whose deadline passed and still has an open task. The documents of the list (round 3) will count as activity too.
 */
export const DEFAULT_COLD_DAYS = 14;
export const FLAGS = ["no_next", "cold", "late_group"] as const;
export type Flag = (typeof FLAGS)[number];
export const HealthSettingSchema = z.strictObject({ cold_days: z.number().int().min(1).max(365) });
export const DEFAULT_HEALTH = { cold_days: DEFAULT_COLD_DAYS };

export interface Progress { total: number; done: number; open: number; pct: number | null }
export interface SectionHealth extends Progress { late: boolean | null }
export interface ListHealth extends Progress {
  sections: Map<string, SectionHealth>;
  /** null: the person does not manage the list (or it is not an active team list): they see no flags. */
  flags: Flag[] | null;
  /** Managers only. */
  idle_days: number | null;
  late_groups: number | null;
  last_activity_at: string | null;
}

const pctOf = (done: number, total: number): number | null => (total > 0 ? Math.round((done * 100) / total) : null);
const OPEN = sql`('todo', 'doing', 'review')`;
const count = sql`count(*) FILTER (WHERE status NOT IN ('cancelled', 'wont_do'))::int AS total, count(*) FILTER (WHERE status = 'done')::int AS done, count(*) FILTER (WHERE status IN ('todo', 'doing', 'review'))::int AS open`;
interface Group { list_id: string; section_id: string | null; total: number; done: number; open: number; last: Date | null }

export async function coldDaysOf(db: Executor, treeId: string | null): Promise<number> {
  if (!treeId) return DEFAULT_COLD_DAYS;
  return (await readTreeSetting<{ cold_days: number }>(db, treeId, "list_health"))?.cold_days ?? DEFAULT_COLD_DAYS;
}

/** Can this person manage the list? Same rule as `accessOf` (role manager, the Manager of the tree, the owner of a personal list), for a row read in bulk. */
export const canManageRow = (v: Viewer, managerId: string | null, l: Pick<ListRow, "kind" | "ownerId" | "treeId">, role: string | null): boolean =>
  l.kind === "personal" ? l.ownerId === v.userId : role === "manager" || (v.isManager && l.treeId !== null && l.treeId === managerId);

export interface HealthInput { list: Pick<ListRow, "id" | "kind" | "status" | "treeId" | "createdAt">; canManage: boolean }

/** Progress (all lists) and flags (lists the person manages). A handful of statements for any number of lists, never one per list. */
export async function healthOf(db: Executor, v: Viewer, items: HealthInput[], now = new Date()): Promise<Map<string, ListHealth>> {
  const out = new Map<string, ListHealth>();
  if (items.length === 0) return out;
  const managed = items.filter((x) => x.canManage).map((x) => x.list.id);
  const others = items.filter((x) => !x.canManage).map((x) => x.list.id);
  const groups: Group[] = [];
  if (managed.length) {
    // The person who manages a list sees every task of it: count the table directly (one pass), and take the latest change for the "cold" flag.
    const r = await db.execute(sql`SELECT t.list_id, t.section_id, ${count}, max(greatest(t.created_at, t.updated_at)) AS last FROM ws_tasks t
      WHERE /*scope:system*/ t.deleted_at IS NULL AND t.list_id = ANY(${uuidArray(managed)}) GROUP BY t.list_id, t.section_id`);
    groups.push(...(r.rows as unknown as Group[]));
  }
  if (others.length) {
    const r = await db.execute(sql`SELECT x.list_id, x.section_id, ${count}, NULL::timestamptz AS last
      FROM (${taskVisibleSql(v, { listIds: others }, { columns: ["list_id", "section_id", "status"] })}) x GROUP BY x.list_id, x.section_id`);
    groups.push(...(r.rows as unknown as Group[]));
  }
  const today = businessDate(now);
  // Late groups and the last comment: only for the lists the person manages and that can carry a flag.
  const flagged = items.filter((x) => x.canManage && x.list.kind === "team" && x.list.status === "active").map((x) => x.list.id);
  const late = new Map<string, Set<string>>();
  const lastComment = new Map<string, Date>();
  if (managed.length) {
    const s = await db.execute(sql`SELECT s.id, s.list_id, (s.due_date < ${today}::date AND EXISTS (SELECT 1 FROM ws_tasks t WHERE /*scope:system*/ t.section_id = s.id AND t.deleted_at IS NULL AND t.status IN ${OPEN})) AS late
      FROM ws_sections s WHERE /*scope:system*/ s.list_id = ANY(${uuidArray(managed)}) AND s.deleted_at IS NULL AND s.due_date IS NOT NULL`);
    for (const r of s.rows as { id: string; list_id: string; late: boolean }[]) if (r.late) (late.get(r.list_id) ?? late.set(r.list_id, new Set()).get(r.list_id)!).add(r.id);
  }
  if (flagged.length) {
    const c = await db.execute(sql`SELECT x.list_id, max(x.at) AS at FROM (
        SELECT c.object_id AS list_id, c.created_at AS at FROM comments c WHERE /*scope:system*/ c.object_type = 'list' AND c.object_id = ANY(${uuidArray(flagged)}) AND c.deleted_at IS NULL
        UNION ALL
        SELECT t.list_id, c.created_at AS at FROM ws_tasks t JOIN comments c ON c.object_type = 'task' AND c.object_id = t.id WHERE /*scope:system*/ t.list_id = ANY(${uuidArray(flagged)}) AND t.deleted_at IS NULL AND c.deleted_at IS NULL
      ) x GROUP BY x.list_id`);
    for (const r of c.rows as { list_id: string; at: Date }[]) lastComment.set(r.list_id, new Date(r.at));
  }
  const trees = [...new Set(items.filter((x) => flagged.includes(x.list.id)).map((x) => x.list.treeId))];
  const cold = new Map<string | null, number>(await Promise.all(trees.map(async (t) => [t, await coldDaysOf(db, t)] as const)));
  for (const it of items) {
    const mine = groups.filter((g) => g.list_id === it.list.id);
    const total = mine.reduce((n, g) => n + g.total, 0);
    const done = mine.reduce((n, g) => n + g.done, 0);
    const open = mine.reduce((n, g) => n + g.open, 0);
    const lateSet = late.get(it.list.id);
    const sections = new Map<string, SectionHealth>();
    for (const g of mine) if (g.section_id) sections.set(g.section_id, { total: g.total, done: g.done, open: g.open, pct: pctOf(g.done, g.total), late: it.canManage ? (lateSet?.has(g.section_id) ?? false) : null });
    for (const id of lateSet ?? []) if (!sections.has(id)) sections.set(id, { total: 0, done: 0, open: 0, pct: null, late: true });
    let flags: Flag[] | null = null;
    let idle: number | null = null;
    let last: Date | null = null;
    if (it.canManage) {
      const times = [it.list.createdAt, lastComment.get(it.list.id), ...mine.map((g) => (g.last ? new Date(g.last) : null))].filter((d): d is Date => !!d);
      last = times.reduce((a, b) => (b > a ? b : a), times[0]!);
      idle = Math.max(0, Math.floor((now.getTime() - last.getTime()) / 86400_000));
    }
    // A manager of a paused, done, archived or personal list sees an empty list of flags (they may look; nothing to flag), anyone else sees null.
    if (it.canManage) flags = [];
    if (flagged.includes(it.list.id) && flags) {
      if (open === 0) flags.push("no_next");
      if (idle !== null && idle >= (cold.get(it.list.treeId) ?? DEFAULT_COLD_DAYS)) flags.push("cold");
      if ((lateSet?.size ?? 0) > 0) flags.push("late_group");
    }
    out.set(it.list.id, { total, done, open, pct: pctOf(done, total), sections, flags, idle_days: idle, late_groups: it.canManage ? (lateSet?.size ?? 0) : null, last_activity_at: last?.toISOString() ?? null });
  }
  return out;
}

export const progressOut = (h: ListHealth) => ({ total: h.total, done: h.done, open: h.open, pct: h.pct });

// ---- the page "Các list" ----------------------------------------------------------------------------------------------------------------------------

const SORTS = ["name", "progress", "due", "activity", "open", "flags", "status", "priority", "folder"] as const;
const STATUS_RANK: Record<string, number> = { active: 0, paused: 1, done: 2, archived: 3 };
const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
const OverviewInput = z.object({
  kind: z.enum(["team", "personal"]).optional(),
  status: z.enum(["active", "paused", "done", "archived", "all", "not_archived"]).default("not_archived"),
  q: z.string().trim().max(120).optional().describe("Tìm trong tên list (không phân biệt hoa thường, dấu)."),
  my_role: z.enum(LIST_ROLES).optional().describe("Chỉ list mà vai trò của tôi là vai trò này."),
  flag: z.enum([...FLAGS, "any"]).optional().describe("Chỉ list đang có cờ này (`any` = có cờ nào cũng được). Chỉ list tôi quản lý có cờ."),
  sort: z.enum(SORTS).default("name"),
  dir: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(50).default(20),
});
const ItemOut = z.object({
  id: Id, name: z.string(), kind: z.string(), status: z.string(), icon: z.string().nullable(), color: z.string().nullable(), priority: z.string().nullable(), due_date: z.string().nullable(),
  tree_id: Id.nullable(), folder_id: Id.nullable(), pinned: z.boolean(), my_role: z.enum(LIST_ROLES).nullable(), can_manage: z.boolean(),
  managers: z.array(z.object({ user_id: Id, full_name: z.string().nullable() })),
  progress: z.object({ total: z.number().int(), done: z.number().int(), open: z.number().int(), pct: z.number().int().nullable() }),
  flags: z.array(z.enum(FLAGS)).nullable().describe("null = tôi không quản lý list này nên không thấy cờ."),
  idle_days: z.number().int().nullable(), late_groups: z.number().int().nullable(), last_activity_at: z.string().nullable(),
});
const OverviewOut = z.object({ items: z.array(ItemOut), total: z.number().int(), page: z.number().int(), page_size: z.number().int(), cold_days: z.number().int() });

interface Row { id: string; name: string; name_key: string; kind: string; status: string; icon: string | null; color: string | null; priority: string | null; due_date: string | null; tree_id: string | null; folder_id: string | null; folder_key: string | null; owner_id: string; my_role: string | null; pinned: boolean; created_at: Date }

/**
 * The page "Các list": the lists the person opens (same rule as `workspace.list.list`) with progress, flags (for the lists they manage), managers and status; filter, sort
 * and page. Progress and flags are computed only for the lists that have to be sorted or filtered by them, or for the page shown.
 */
export async function listOverview(ctx: Ctx, i: z.output<typeof OverviewInput>): Promise<z.infer<typeof OverviewOut>> {
  const { v, p } = await who(ctx);
  const st = i.status === "all" ? sql`` : i.status === "not_archived" ? sql` AND l.status <> 'archived'` : sql` AND l.status = ${i.status}`;
  const kind = i.kind ? sql` AND l.kind = ${i.kind}` : sql``;
  const role = i.my_role ? sql` AND m.role = ${i.my_role}` : sql``;
  const q = i.q && nameKey(i.q) ? sql` AND l.name_key LIKE ${"%" + nameKey(i.q).replace(/[\\%_]/g, (c) => "\\" + c) + "%"} ESCAPE '\\'` : sql``;
  const res = await ctx.db.execute(sql`SELECT l.id, l.name, l.name_key, l.kind, l.status, l.icon, l.color, l.priority, l.due_date::text AS due_date, l.tree_id, l.folder_id, lower(f.name) AS folder_key, l.owner_id, l.created_at, m.role AS my_role, (pin.user_id IS NOT NULL) AS pinned
    FROM ws_lists l
    LEFT JOIN ws_folders f ON f.id = l.folder_id AND f.deleted_at IS NULL
    LEFT JOIN ws_list_members m ON m.list_id = l.id AND m.user_id = ${v.userId}::uuid
    LEFT JOIN ws_list_pins pin ON pin.list_id = l.id AND pin.user_id = ${v.userId}::uuid
    WHERE l.deleted_at IS NULL AND ${openableListSql(v, p)}${st}${kind}${role}${q}`);
  const rows = res.rows as unknown as Row[];
  const asInput = (r: Row): HealthInput => ({ list: { id: r.id, kind: r.kind, status: r.status, treeId: r.tree_id, createdAt: new Date(r.created_at) }, canManage: canManageRow(v, p.managerId, { kind: r.kind, ownerId: r.owner_id, treeId: r.tree_id }, r.my_role) });
  const dir = i.dir === "desc" ? -1 : 1;
  const byName = (a: Row, b: Row): number => a.name_key.localeCompare(b.name_key) || a.id.localeCompare(b.id);
  const needAll = i.sort === "progress" || i.sort === "open" || i.sort === "activity" || i.sort === "flags" || !!i.flag;
  let health = needAll ? await healthOf(ctx.db, v, rows.map(asInput)) : new Map<string, ListHealth>();
  let list = rows;
  if (i.flag) list = list.filter((r) => { const f = health.get(r.id)?.flags; return !!f && (i.flag === "any" ? f.length > 0 : f.includes(i.flag as Flag)); });
  const num = (r: Row): number | null => {
    const h = health.get(r.id);
    if (i.sort === "progress") return h?.pct ?? null;
    if (i.sort === "open") return h?.open ?? null;
    if (i.sort === "activity") return h?.idle_days ?? null; // more idle days = less recent
    if (i.sort === "flags") return h?.flags ? h.flags.length : null;
    return null;
  };
  list = [...list].sort((a, b) => {
    // Pinned lists first only in the default order; any other sort is exactly the one asked for.
    if (i.sort === "name") return (Number(b.pinned) - Number(a.pinned)) || dir * byName(a, b);
    if (i.sort === "due") return (a.due_date === null ? 1 : 0) - (b.due_date === null ? 1 : 0) || dir * String(a.due_date ?? "").localeCompare(String(b.due_date ?? "")) || byName(a, b);
    // Groups of the page (status, priority, folder): the group order is fixed; "dir" turns it round, and inside a group the lists go by name.
    if (i.sort === "status") return dir * ((STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9)) || byName(a, b);
    if (i.sort === "priority") return (a.priority === null ? 1 : 0) - (b.priority === null ? 1 : 0) || dir * ((PRIORITY_RANK[a.priority ?? ""] ?? 9) - (PRIORITY_RANK[b.priority ?? ""] ?? 9)) || byName(a, b);
    if (i.sort === "folder") return (a.folder_key === null ? 1 : 0) - (b.folder_key === null ? 1 : 0) || dir * String(a.folder_key ?? "").localeCompare(String(b.folder_key ?? "")) || byName(a, b);
    const x = num(a);
    const y = num(b);
    return (x === null ? 1 : 0) - (y === null ? 1 : 0) || dir * ((x ?? 0) - (y ?? 0)) || byName(a, b);
  });
  const total = list.length;
  const page = list.slice((i.page - 1) * i.page_size, i.page * i.page_size);
  if (!needAll) health = await healthOf(ctx.db, v, page.map(asInput));
  const mg = page.length
    ? ((await ctx.db.execute(sql`SELECT m.list_id, m.user_id, u.full_name FROM ws_list_members m JOIN users u ON u.id = m.user_id WHERE /*scope:system*/ m.list_id = ANY(${uuidArray(page.map((r) => r.id))}) AND m.role = 'manager' ORDER BY u.full_name, m.user_id`)).rows as { list_id: string; user_id: string; full_name: string | null }[])
    : [];
  return {
    items: page.map((r) => {
      const h = health.get(r.id)!;
      const inp = asInput(r);
      return {
        id: r.id, name: r.name, kind: r.kind, status: r.status, icon: r.icon, color: r.color, priority: r.priority, due_date: r.due_date, tree_id: r.tree_id, folder_id: r.folder_id, pinned: r.pinned,
        my_role: (r.my_role as (typeof LIST_ROLES)[number] | null) ?? null, can_manage: inp.canManage,
        managers: mg.filter((m) => m.list_id === r.id).map((m) => ({ user_id: m.user_id, full_name: m.full_name })),
        progress: progressOut(h), flags: h.flags, idle_days: h.idle_days, late_groups: h.late_groups, last_activity_at: h.last_activity_at,
      };
    }),
    total, page: i.page, page_size: i.page_size, cold_days: await coldDaysOf(ctx.db, p.managerId),
  };
}

const SettingOut = z.object({ settings: z.object({ cold_days: z.number().int() }), can_edit: z.boolean() });

export const workspaceHealthOperations = [
  defineQuery({
    name: "workspace.list.overview",
    summary: "Trang Các list: list tôi mở được kèm tiến độ (Xong / tổng việc không Huỷ, không Không làm), cờ cần chú ý (chỉ list tôi quản lý), người quản lý, trạng thái; lọc, sắp xếp, phân trang.",
    description:
      "Cờ (chỉ list nhóm đang chạy mà tôi quản lý; `flags` là null với list khác): `no_next` không còn việc mở; `cold` không có hoạt động (việc mới hoặc đổi, bình luận) từ `cold_days` ngày trở lên, Manager đổi cho cây bằng `workspace.list_health.set`; `late_group` có nhóm quá hạn mà còn việc mở. " +
      "Người không quản lý list nhận tiến độ của các việc họ thấy. `sort`: name (list ghim lên đầu), progress, due, activity (lâu không hoạt động trước khi `dir=desc`), open, flags. `flag` lọc theo cờ; `my_role` theo vai trò của tôi; `q` theo tên. Trang 20 list (`page` từ 1, tối đa 50).",
    permission: LREAD,
    aiAllowed: true,
    input: OverviewInput,
    output: OverviewOut,
    http: { method: "GET", path: "/workspace/lists-overview" },
    handler: async (ctx, i) => listOverview(ctx, i),
  }),
  defineQuery({
    name: "workspace.list_health.get",
    summary: "Số ngày không hoạt động để list bị cờ `cold` (nguội) của cây tôi thuộc về; mặc định 14.",
    permission: LREAD,
    aiAllowed: true,
    input: z.object({}),
    output: SettingOut,
    http: { method: "GET", path: "/workspace/list-health" },
    handler: async (ctx) => {
      const p = await ctx.access.requirePrincipal();
      return { settings: { cold_days: await coldDaysOf(ctx.db, p.managerId) }, can_edit: !!p.managerId && p.managerId === p.userId && p.roles.includes("manager") };
    },
  }),
  defineCommand({
    name: "workspace.list_health.set",
    summary: "Manager của cây đổi số ngày không hoạt động để list bị cờ `cold` (1–365).",
    permission: LWRITE,
    aiAllowed: true,
    audit: "write",
    input: z.object({ cold_days: z.number().int().min(1).max(365) }),
    output: SettingOut,
    http: { method: "PUT", path: "/workspace/list-health" },
    handler: async (ctx, i) => {
      const p = await ctx.access.requirePrincipal();
      if (!p.managerId || p.managerId !== p.userId || !p.roles.includes("manager")) throw new AppError("forbidden", "Chỉ Manager của cây đổi số ngày nguội của list.");
      const value = HealthSettingSchema.parse({ cold_days: i.cold_days });
      await writeTreeSetting(ctx.db, p.managerId, "list_health", value, p.userId);
      return { settings: value, can_edit: true };
    },
  }),
];
