import { sql, type SQL } from "drizzle-orm";
import { AppError, BUSINESS_TIMEZONE, MAX_FILTER_CONDITIONS, type FilterCondition, type FilterNode } from "@soe/shared";
import { compileFilter, type FieldMap } from "@soe/db";
import { columnTypeDef } from "../datahub/column-types";
import { cfFieldMap, cfIdOf, loadCfDefs, type FieldDef } from "./fields";
import { listFolders } from "./folders";
import { listLists, nameKey } from "./lists";
import { ExprError, formatExpr, parseExpr } from "./filter-expr";
import { findTagByPath, listTags, tagWithDescendants } from "./tags";
import type { Ctx } from "./tasks";
import { inboxPred, uuidArray, type Viewer } from "./visibility";

/**
 * The advanced filter of Workhub (design module10 9.5, 2.1, 10L). ONE structure, the filter tree of the whole app (`FilterNode`: a condition
 * `{ field, op, value }`, or `{ and: [...] }` / `{ or: [...] }`), with at most ONE group inside the top group. The same tree comes from the editor of the web
 * and from the expression text (`filter-expr.ts`); it is saved as is in a saved view. `prepareAdv` turns what a person or the text wrote into the stored form
 * (names become ids, words become the codes of the columns) and gives the SQL over the alias of `ws_tasks` (`where`). That SQL is pushed INTO each
 * branch of the visibility function (`TaskFilter.where`) and applied again to the result: a filter can only narrow what the viewer already sees.
 *
 * Fields: name, kind, priority, status, due, plan, assignee, assigner, approver, watcher, estimate, list, section, deal, source, list_status, folder,
 * tag (a parent tag includes its children), recurring, has_plan, inbox, and `cf_<id>` (a custom field: the operators of its column type, from Module 2).
 */
const TZ = sql.raw(`'${BUSINESS_TIMEZONE}'`);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REL_RE = /^[+-]?\d+d$/;

/** A place in the expression text: a failed name or value reports it (`filter-expr.ts` fills it). */
export type Positions = WeakMap<object, { pos: number; len: number; vpos?: number; vlen?: number }>;

function bad(msg: string, details?: Record<string, unknown>): never {
  throw new AppError("invalid_filter", msg, details);
}

export const PRIORITIES = ["high", "medium", "low"] as const;
export const TASK_STATUSES = ["todo", "doing", "review", "done", "wont_do", "cancelled"] as const;
export const LIST_STATUS_VALUES = ["active", "paused", "done", "archived"] as const;
const OPEN_STATUSES = ["todo", "doing", "review"];
const CLOSED_STATUSES = ["done", "wont_do", "cancelled"];

/** The fields of the filter, with the kind of value each one takes (the editor of the web reads this). */
export const ADV_FIELDS: Record<string, "text" | "enum" | "uuid" | "date" | "number" | "boolean"> = {
  name: "text", kind: "enum", priority: "enum", status: "enum", due: "date", plan: "date", assignee: "uuid", assigner: "uuid", approver: "uuid", watcher: "uuid",
  estimate: "number", list: "uuid", section: "uuid", deal: "uuid", source: "text", list_status: "enum", folder: "uuid", tag: "uuid", recurring: "boolean", has_plan: "boolean", inbox: "boolean",
};

const WORDS: Record<string, Record<string, string>> = {
  priority: { cao: "high", high: "high", "1": "high", "trung binh": "medium", tb: "medium", medium: "medium", "2": "medium", thap: "low", low: "low", "3": "low" },
  status: {
    "can lam": "todo", "chua lam": "todo", todo: "todo", "dang lam": "doing", doing: "doing", "cho duyet": "review", review: "review", xong: "done", "hoan thanh": "done", done: "done",
    "khong lam": "wont_do", wont_do: "wont_do", huy: "cancelled", "da huy": "cancelled", cancelled: "cancelled", mo: "open", open: "open", dong: "closed", closed: "closed",
  },
  kind: { viec: "task", task: "task", hop: "meeting", "cuoc hop": "meeting", meeting: "meeting" },
  list_status: { "dang chay": "active", "dang hoat dong": "active", active: "active", "tam dung": "paused", paused: "paused", xong: "done", "hoan thanh": "done", done: "done", "luu tru": "archived", archived: "archived" },
};
const BOOL_WORDS: Record<string, boolean> = { co: true, true: true, yes: true, "1": true, dung: true, khong: false, false: false, no: false, "0": false, sai: false };

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** Checks the shape: at most one group inside the top group, at most 50 conditions. Returns the number of conditions. */
export function assertAdvShape(node: FilterNode): number {
  let n = 0;
  const walk = (x: FilterNode, depth: number): void => {
    if ("and" in x || "or" in x) {
      if (depth > 2) bad("Chỉ lồng được một cấp nhóm AND/OR.");
      for (const ch of "and" in x ? x.and : x.or) walk(ch, depth + 1);
    } else if (++n > MAX_FILTER_CONDITIONS) bad(`Bộ lọc tối đa ${MAX_FILTER_CONDITIONS} điều kiện.`);
  };
  walk(node, 1);
  return n;
}

const isRealDate = (k: string): boolean => DATE_RE.test(k) && !Number.isNaN(Date.parse(k)) && new Date(`${k}T00:00:00Z`).toISOString().slice(0, 10) === k;

/** A date written by a person: `2026-12-31`, `31/12`, `31/12/2026`, `hôm nay`, `mai`, `qua`, `7d`, `-3d`, `2w`. Returns the stored form (an ISO date or `<n>d` days from today). */
export function dateToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const k = nameKey(raw);
  if (isRealDate(k)) return k;
  if (k === "today" || k === "hom nay" || k === "nay") return "0d";
  if (k === "tomorrow" || k === "mai" || k === "ngay mai") return "+1d";
  if (k === "yesterday" || k === "qua" || k === "hom qua") return "-1d";
  if (REL_RE.test(k)) return k.startsWith("+") || k.startsWith("-") ? k : `+${k}`;
  const w = /^([+-]?)(\d+)w$/.exec(k);
  if (w) return `${w[1] === "-" ? "-" : "+"}${Number(w[2]) * 7}d`;
  const dm = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(k);
  if (dm) {
    const day = `${dm[3] ?? vnToday().slice(0, 4)}-${dm[2]!.padStart(2, "0")}-${dm[1]!.padStart(2, "0")}`;
    return isRealDate(day) ? day : null;
  }
  return null;
}

/** The ISO date of a stored date token, from today (a day string of Vietnam time). */
export function absDate(token: string, today: string): string {
  if (DATE_RE.test(token)) return token;
  const n = Number.parseInt(token, 10);
  return new Date(new Date(`${today}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}

/** Minutes from `90`, `30m`, `1.5h`, `2g`, `2 giờ`, `45 phút`. */
export function minutesOf(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const m = /^(\d+(?:[.,]\d+)?)\s*(h|g|gio|m|p|phut)?$/.exec(nameKey(raw));
  if (!m) return null;
  const n = Number(m[1]!.replace(",", "."));
  return m[2] === "h" || m[2] === "g" || m[2] === "gio" ? Math.round(n * 60) : Math.round(n);
}

export interface Prepared {
  /** The stored form: ids and codes instead of names. */
  tree: FilterNode;
  /** The condition over the alias of `ws_tasks`. `today` is the day (Vietnam time) the relative dates count from. */
  where: (a: SQL, today?: string, o?: { all?: boolean }) => SQL;
  conditions: number;
  /** The filter names a tag somewhere: the tag condition is then the narrow set (via `ws_task_tags_tag_idx`) and the rules of design 4 are checked on it ("candidates first"). */
  hasTag: boolean;
}

interface Env {
  ctx: Ctx;
  v: Viewer;
  positions?: Positions;
  defs: Map<string, FieldDef>;
  people?: { id: string; full_name: string }[];
  lists?: { id: string; name: string }[];
  folders?: { id: string; name: string }[];
  /** The condition is counted over ALL the tasks it matches (count, totals), not read for the first page: a tag test is a set that is built once, not looked up per task. */
  all?: boolean;
}

/** The place of the VALUE of a condition in the text (its field when it has no value). */
const hit = (env: Env, c: FilterCondition): { pos: number; len: number } | undefined => {
  const p = env.positions?.get(c);
  return p ? { pos: p.vpos ?? p.pos, len: p.vlen ?? p.len } : undefined;
};
function unknownName(env: Env, c: FilterCondition, what: string, name: string): never {
  const at = hit(env, c);
  return bad(`Không tìm thấy ${what} "${name}".`, { field: c.field, name, ...(at ? { pos: at.pos, len: at.len } : {}) });
}

async function people(env: Env): Promise<{ id: string; full_name: string }[]> {
  if (env.people) return env.people;
  const principal = await env.ctx.access.requirePrincipal();
  const rows = principal.managerId
    ? (await env.ctx.db.execute(sql`SELECT u.id, u.full_name FROM users u JOIN org_memberships m ON m.user_id = u.id /*scope:system*/
        WHERE m.manager_id = ${principal.managerId}::uuid AND m.valid_to IS NULL AND u.kind = 'person' AND u.status = 'active' AND u.roles && ARRAY['manager','leader','user']::text[]`)).rows as { id: string; full_name: string }[]
    : [];
  env.people = rows;
  return rows;
}

/** A name, an id, or `me` / `tôi` of a person: the ids. A name that fits several people gives all of them (`=` then means "one of"). */
async function userIds(env: Env, c: FilterCondition, raw: unknown[]): Promise<string[]> {
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") bad(`Cột "${c.field}" cần tên hoặc mã người.`, { field: c.field });
    const k = nameKey(x);
    if (UUID_RE.test(x)) out.push(x.toLowerCase());
    else if (k === "me" || k === "toi") out.push(env.v.userId);
    else {
      const all = await people(env);
      const exact = all.filter((u) => nameKey(u.full_name) === k);
      const found = exact.length > 0 ? exact : all.filter((u) => nameKey(u.full_name).split(" ").some((w) => w === k) || nameKey(u.full_name).includes(k));
      if (found.length === 0) unknownName(env, c, "người", x);
      out.push(...found.map((u) => u.id));
    }
  }
  return [...new Set(out)];
}

async function namedIds(env: Env, c: FilterCondition, raw: unknown[], what: string, pool: () => Promise<{ id: string; name: string }[]>): Promise<string[]> {
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") bad(`Cột "${c.field}" cần tên hoặc mã ${what}.`, { field: c.field });
    if (UUID_RE.test(x)) {
      out.push(x.toLowerCase());
      continue;
    }
    const k = nameKey(x);
    const found = (await pool()).filter((p) => nameKey(p.name) === k);
    if (found.length === 0) unknownName(env, c, what, x);
    out.push(...found.map((p) => p.id));
  }
  return [...new Set(out)];
}

async function sectionPool(env: Env): Promise<{ id: string; name: string }[]> {
  const ls = await listsPool(env);
  if (ls.length === 0) return [];
  const r = await env.ctx.db.execute(sql`SELECT id, name FROM ws_sections /*scope:system*/ WHERE deleted_at IS NULL AND list_id = ANY(${uuidArray(ls.map((l) => l.id))})`);
  return r.rows as { id: string; name: string }[];
}
async function listsPool(env: Env): Promise<{ id: string; name: string }[]> {
  env.lists ??= (await listLists(env.ctx, { status: "all" })).items as { id: string; name: string }[];
  return env.lists;
}
async function foldersPool(env: Env): Promise<{ id: string; name: string }[]> {
  env.folders ??= (await listFolders(env.ctx)).items as { id: string; name: string }[];
  return env.folders;
}

/** Tags by path or name (or id), each one with all its descendants: a parent tag finds the tasks of its children. */
async function tagIds(env: Env, c: FilterCondition, raw: unknown[]): Promise<string[]> {
  const principal = await env.ctx.access.requirePrincipal();
  const roots: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") bad("Cột \"tag\" cần tên hoặc mã tag.", { field: c.field });
    if (UUID_RE.test(x)) {
      roots.push(x.toLowerCase());
      continue;
    }
    const t = await findTagByPath(env.ctx, env.v, principal.managerId ?? null, x.replace(/^#/, ""));
    if (!t) unknownName(env, c, "tag", x);
    roots.push(t.id);
  }
  return tagWithDescendants(env.ctx.db, roots);
}

function enumValues(field: string, raw: unknown[], c: FilterCondition, env: Env): string[] {
  const dict = WORDS[field]!;
  const allowed = new Set(field === "priority" ? PRIORITIES : field === "kind" ? ["task", "meeting"] : field === "list_status" ? LIST_STATUS_VALUES : [...TASK_STATUSES, "open", "closed"]);
  const out: string[] = [];
  for (const x of raw) {
    const code = typeof x === "string" ? (allowed.has(x) ? x : dict[nameKey(x)]) : undefined;
    if (!code) {
      const at = hit(env, c);
      bad(`Giá trị "${String(x)}" không hợp lệ cho cột "${c.field}".`, { field: c.field, ...(at ? { pos: at.pos, len: at.len } : {}) });
    }
    out.push(code);
  }
  return out;
}

const NEGATIVE = new Set(["neq", "nin"]);

/** Rewrites one condition to the stored form. Date tokens stay relative (`+7d`): a saved filter must keep meaning "within 7 days". */
async function refine(env: Env, c: FilterCondition): Promise<FilterCondition> {
  const f = c.field;
  const op = c.op;
  const raw = asList(c.value);
  const at = hit(env, c);
  const fail = (m: string): never => bad(m, { field: f, ...(at ? { pos: at.pos, len: at.len } : {}) });
  const cf = cfIdOf(f);
  if (!cf && !(f in ADV_FIELDS)) {
    const fp = env.positions?.get(c);
    bad(`Không có cột "${f}" để lọc.`, { field: f, allowed: Object.keys(ADV_FIELDS), ...(fp ? { pos: fp.pos, len: fp.len } : {}) });
  }
  const emptyOp = op === "is_empty" || op === "is_not_empty";
  const out = (value: unknown, newOp: FilterCondition["op"] = op): FilterCondition => {
    const r = { field: f, op: newOp, ...(value === undefined ? {} : { value: value as FilterCondition["value"] }) } as FilterCondition;
    const full = env.positions?.get(c);
    if (full) env.positions!.set(r, full);
    return r;
  };
  if (emptyOp) return out(undefined);
  if (raw.length === 0 && op !== "today") fail(`Toán tử "${op}" cần giá trị.`);
  const listOp = op === "in" || op === "nin";
  // A name that fits several things makes "=" mean "one of": it becomes the list form.
  const widen = (ids: string[]): FilterCondition => (ids.length === 1 && !listOp ? out(ids[0]) : out(ids, NEGATIVE.has(op) ? "nin" : "in"));
  if (cf) {
    const d = env.defs.get(cf);
    if (!d) fail("Không có trường tuỳ chỉnh này.");
    const td = columnTypeDef(d!.type);
    const conv = async (x: unknown): Promise<unknown> => {
      switch (td.fieldType) {
        case "number": {
          const n = typeof x === "number" ? x : Number(String(x).replace(",", "."));
          return Number.isFinite(n) ? n : fail(`Trường "${d!.name}" cần số.`);
        }
        case "boolean":
          return typeof x === "boolean" ? x : (BOOL_WORDS[nameKey(String(x))] ?? fail(`Trường "${d!.name}" cần có/không.`));
        case "date":
        case "datetime":
          return dateToken(x) ?? fail(`Trường "${d!.name}" cần ngày.`);
        case "enum":
        case "set": {
          const options = (d!.config.options as { id: string; name: string }[] | undefined) ?? [];
          if (options.some((o) => o.id === x)) return x;
          const o = options.find((p) => nameKey(p.name) === nameKey(String(x)));
          return o ? o.id : fail(`Trường "${d!.name}" không có lựa chọn "${String(x)}".`);
        }
        case "uuid":
          return typeof x === "string" && !UUID_RE.test(x) ? (await userIds(env, c, [x]))[0]! : x;
        default:
          return x;
      }
    };
    const vals: unknown[] = [];
    for (const x of raw) vals.push(await conv(x));
    return out(Array.isArray(c.value) ? vals : vals[0]);
  }
  switch (f) {
    case "name":
    case "source":
      return out(c.value);
    case "assignee":
    case "assigner":
    case "approver":
    case "watcher":
      return widen(await userIds(env, c, raw));
    case "list":
      return widen(await namedIds(env, c, raw, "list", () => listsPool(env)));
    case "section":
      return widen(await namedIds(env, c, raw, "nhóm công việc", () => sectionPool(env)));
    case "folder":
      return widen(await namedIds(env, c, raw, "thư mục", () => foldersPool(env)));
    case "deal":
      return widen(raw.map((x) => (typeof x === "string" && UUID_RE.test(x) ? x.toLowerCase() : fail("Cột \"deal\" cần mã dòng deal."))));
    case "tag": {
      const ids = await tagIds(env, c, raw);
      return out(ids, NEGATIVE.has(op) ? "nin" : "in");
    }
    case "priority":
    case "kind":
    case "list_status": {
      const vals = enumValues(f, raw, c, env);
      return widen(vals);
    }
    case "status": {
      const vals = enumValues(f, raw, c, env).flatMap((x) => (x === "open" ? OPEN_STATUSES : x === "closed" ? CLOSED_STATUSES : [x]));
      const u = [...new Set(vals)];
      return u.length === 1 && !listOp ? out(u[0]) : out(u, NEGATIVE.has(op) ? "nin" : "in");
    }
    case "due":
    case "plan": {
      if (["this_week", "last_week", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "yesterday", "today"].includes(op)) return out(undefined);
      if (op === "last_n_days" || op === "next_n_days") return out(c.value);
      const vals = raw.map((x) => dateToken(x) ?? fail(`Cột "${f}" cần ngày (2026-12-31, 31/12, mai, 7d...).`));
      return out(Array.isArray(c.value) ? vals : vals[0]);
    }
    case "estimate": {
      const vals = raw.map((x) => minutesOf(x) ?? fail("Giờ ước lượng cần số phút hoặc dạng 30m, 1.5h."));
      return out(Array.isArray(c.value) ? vals : vals[0]);
    }
    default: {
      // recurring, has_plan, inbox: yes or no.
      const vals = raw.map((x) => (typeof x === "boolean" ? x : (BOOL_WORDS[nameKey(String(x))] ?? fail(`Cột "${f}" cần có/không.`))));
      return out(vals[0]);
    }
  }
}

async function refineTree(env: Env, node: FilterNode): Promise<FilterNode> {
  if ("and" in node) return { and: await Promise.all(node.and.map((n) => refineTree(env, n))) };
  if ("or" in node) return { or: await Promise.all(node.or.map((n) => refineTree(env, n))) };
  return refine(env, node);
}

function simpleMap(a: SQL, userId: string): FieldMap {
  return {
    name: { type: "text", expr: sql`${a}.name` },
    kind: { type: "enum", expr: sql`${a}.kind`, values: ["task", "meeting"] },
    priority: { type: "enum", expr: sql`${a}.priority`, values: PRIORITIES },
    status: { type: "enum", expr: sql`${a}.status`, values: TASK_STATUSES },
    due: { type: "date", expr: sql`${a}.due_date` },
    plan: { type: "date", expr: sql`(${a}.plan_start AT TIME ZONE ${TZ})::date` },
    assignee: { type: "uuid", expr: sql`${a}.assignee_id` },
    assigner: { type: "uuid", expr: sql`${a}.assigner_id` },
    approver: { type: "uuid", expr: sql`${a}.current_approver_id` },
    estimate: { type: "number", expr: sql`${a}.estimate_min` },
    list: { type: "uuid", expr: sql`${a}.list_id` },
    section: { type: "uuid", expr: sql`${a}.section_id` },
    deal: { type: "uuid", expr: sql`${a}.row_id` },
    source: { type: "text", expr: sql`${a}.source_module` },
    list_status: { type: "enum", expr: sql`(SELECT l.status FROM ws_lists l /*scope:system*/ WHERE l.id = ${a}.list_id)`, values: LIST_STATUS_VALUES },
    // A shared folder of the list, or the folder the viewer put the list in.
    folder: { type: "uuid", expr: sql`coalesce((SELECT l.folder_id FROM ws_lists l /*scope:system*/ WHERE l.id = ${a}.list_id), (SELECT fl.folder_id FROM ws_list_folder_links fl /*scope:system*/ WHERE fl.list_id = ${a}.list_id AND fl.user_id = ${userId}::uuid))` },
    recurring: { type: "boolean", expr: sql`(${a}.recurrence_id IS NOT NULL)` },
    has_plan: { type: "boolean", expr: sql`(${a}.plan_start IS NOT NULL)` },
    inbox: { type: "boolean", expr: sql`(${inboxPred(userId, a)})` },
  };
}

/** A condition on a set of things a task has (followers, tags): "has one of", "has none of", "has any", "has none". */
function setCond(c: FilterCondition, anyOf: (ids: string[]) => SQL, any: SQL): SQL {
  const ids = asList(c.value) as string[];
  switch (c.op) {
    case "eq":
    case "in":
      return anyOf(ids);
    case "neq":
    case "nin":
      return sql`NOT ${anyOf(ids)}`;
    case "is_empty":
      return sql`NOT ${any}`;
    case "is_not_empty":
      return any;
    default:
      return bad(`Toán tử "${c.op}" không dùng được cho cột "${c.field}".`, { field: c.field, op: c.op });
  }
}

function leafSql(env: Env, c: FilterCondition, a: SQL, today: string): SQL {
  let cond = c;
  const f = c.field;
  const cf = cfIdOf(f);
  const dateField = f === "due" || f === "plan" || (cf ? ["date", "datetime"].includes(columnTypeDef(env.defs.get(cf)?.type ?? "text").fieldType ?? "") : false);
  if (dateField && c.value !== undefined && c.value !== null) {
    const conv = (x: unknown): unknown => (typeof x === "string" ? absDate(x, today) : x);
    cond = { ...c, value: (Array.isArray(c.value) ? c.value.map(conv) : conv(c.value)) as FilterCondition["value"] };
  }
  if (f === "watcher") {
    return setCond(cond, (ids) => sql`EXISTS (SELECT 1 FROM ws_task_watchers w /*scope:system*/ WHERE w.task_id = ${a}.id AND w.user_id = ANY(${uuidArray(ids)}))`, sql`EXISTS (SELECT 1 FROM ws_task_watchers w /*scope:system*/ WHERE w.task_id = ${a}.id)`);
  }
  if (f === "tag") {
    // Only the tags the viewer may see: the shared ones of the tree and their own.
    const mine = sql`(g.scope = 'shared' OR g.owner_id = ${env.v.userId}::uuid)`;
    return setCond(
      cond,
      // `LIMIT 1` keeps it a per-task look-up of the primary key (task_id, tag_id); as a plain EXISTS the planner turns it into a join that reads every tagged task (145k of 500k, 10P-B).
      (ids) => (env.all ? sql`EXISTS (SELECT 1 FROM ws_task_tags x JOIN ws_tags g ON g.id = x.tag_id /*scope:system*/ WHERE x.task_id = ${a}.id AND x.tag_id = ANY(${uuidArray(ids)}) AND ${mine})` : sql`((SELECT true FROM ws_task_tags x JOIN ws_tags g ON g.id = x.tag_id /*scope:system*/ WHERE x.task_id = ${a}.id AND x.tag_id = ANY(${uuidArray(ids)}) AND ${mine} LIMIT 1) IS NOT NULL)`),
      sql`EXISTS (SELECT 1 FROM ws_task_tags x JOIN ws_tags g ON g.id = x.tag_id /*scope:system*/ WHERE x.task_id = ${a}.id AND ${mine})`,
    );
  }
  const map = cf ? cfFieldMap([env.defs.get(cf)!], a) : simpleMap(a, env.v.userId);
  return compileFilter(cond, map) ?? sql`true`;
}

function build(env: Env, node: FilterNode, a: SQL, today: string): SQL {
  if ("and" in node) return sql`(${sql.join(node.and.map((n) => build(env, n, a, today)), sql` AND `)})`;
  if ("or" in node) return sql`(${sql.join(node.or.map((n) => build(env, n, a, today)), sql` OR `)})`;
  return leafSql(env, node, a, today);
}

const fieldsOf = (node: FilterNode, into: Set<string> = new Set()): Set<string> => {
  if ("and" in node) node.and.forEach((n) => fieldsOf(n, into));
  else if ("or" in node) node.or.forEach((n) => fieldsOf(n, into));
  else {
    const id = cfIdOf(node.field);
    if (id) into.add(id);
  }
  return into;
};

/**
 * The stored form and the SQL of a filter written by a person or by the expression text. Unknown fields, operators that do not fit the column, names that
 * match nothing and values of the wrong kind all fail with `invalid_filter` (the details carry the place in the text when there is one).
 * `custom:` placeholders of the text parser (`cf:<name>`) are turned into `cf_<id>` first.
 */
export async function prepareAdv(ctx: Ctx, v: Viewer, node: FilterNode, o: { positions?: Positions } = {}): Promise<Prepared> {
  const conditions = assertAdvShape(node);
  const named = await nameCustomFields(ctx, node, o.positions);
  const defs = await loadCfDefs(ctx, [...fieldsOf(named)]);
  const found = new Set(defs.map((d) => d.id));
  for (const id of fieldsOf(named)) if (!found.has(id)) bad("Không có trường tuỳ chỉnh này.", { field: id });
  const env: Env = { ctx, v, ...(o.positions ? { positions: o.positions } : {}), defs: new Map(defs.map((d) => [d.id, d])) };
  const tree = await refineTree(env, named);
  return {
    tree,
    conditions,
    hasTag: hasTagLeaf(tree),
    where: (a, today = vnToday(), o) => build(o?.all ? { ...env, all: true } : env, tree, a, today),
  };
}

const hasTagLeaf = (n: FilterNode): boolean => ("and" in n ? n.and.some(hasTagLeaf) : "or" in n ? n.or.some(hasTagLeaf) : n.field === "tag");

const vnToday = (): string => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

/** `cf:<name>` (a custom field written by its name in the text) to `cf_<id>`, by the name of the field in the tree of the viewer. */
async function nameCustomFields(ctx: Ctx, node: FilterNode, positions?: Positions): Promise<FilterNode> {
  const names = new Set<string>();
  const scan = (n: FilterNode): void => {
    if ("and" in n) n.and.forEach(scan);
    else if ("or" in n) n.or.forEach(scan);
    else if (n.field.startsWith("cf:")) names.add(n.field.slice(3));
  };
  scan(node);
  if (names.size === 0) return node;
  const principal = await ctx.access.requirePrincipal();
  const rows = principal.managerId
    ? ((await ctx.db.execute(sql`SELECT id, name, name_key FROM ws_field_defs /*scope:system*/ WHERE deleted_at IS NULL AND tree_id = ${principal.managerId}::uuid`)).rows as { id: string; name: string; name_key: string }[])
    : [];
  const byName = new Map<string, string>();
  for (const r of rows) if (!byName.has(r.name_key)) byName.set(r.name_key, r.id);
  const map = (n: FilterNode): FilterNode => {
    if ("and" in n) return { and: n.and.map(map) };
    if ("or" in n) return { or: n.or.map(map) };
    if (!n.field.startsWith("cf:")) return n;
    const id = byName.get(nameKey(n.field.slice(3)));
    if (!id) {
      const at = positions?.get(n);
      bad(`Không có cột hay trường "${n.field.slice(3)}".`, { field: n.field, ...(at ? { pos: at.pos, len: at.len } : {}) });
    }
    const r = { ...n, field: `cf_${id!.replace(/-/g, "")}` };
    const at = positions?.get(n);
    if (at) positions!.set(r, at);
    return r;
  };
  return map(node);
}


/** An expression error as an API error: the message and the place (`pos`, `len`) in the text. */
export function exprAppError(e: ExprError, expr: string): AppError {
  return new AppError("invalid_filter", e.message, { pos: e.pos, len: e.len, expr });
}

/** The filter of a call: a tree (`adv`), an expression text (`adv_expr`) or the id of one of the caller's saved views (`saved_filter_id`). At most one. */
export interface AdvInput {
  adv?: FilterNode | undefined;
  adv_expr?: string | undefined;
  saved_filter_id?: string | undefined;
}

export async function advFromInput(ctx: Ctx, v: Viewer, i: AdvInput): Promise<Prepared | null> {
  const given = [i.adv, i.adv_expr, i.saved_filter_id].filter((x) => x !== undefined && x !== "");
  if (given.length === 0) return null;
  if (given.length > 1) bad("Chỉ dùng một trong adv, adv_expr, saved_filter_id.");
  if (i.adv_expr) {
    try {
      const { tree, positions } = parseExpr(i.adv_expr);
      return await prepareAdv(ctx, v, tree, { positions });
    } catch (e) {
      throw e instanceof ExprError ? exprAppError(e, i.adv_expr) : e;
    }
  }
  if (i.saved_filter_id) {
    const r = await ctx.db.execute(sql`SELECT filter FROM ws_saved_views /*scope:system*/ WHERE id = ${i.saved_filter_id}::uuid AND owner_id = ${v.userId}::uuid AND deleted_at IS NULL`);
    const row = r.rows[0] as { filter: FilterNode | null } | undefined;
    if (!row) throw new AppError("not_found", "Không tìm thấy bộ lọc đã lưu này.");
    return row.filter ? prepareAdv(ctx, v, row.filter) : null;
  }
  return prepareAdv(ctx, v, i.adv!);
}

/** The text of a stored filter, with the names of the people, lists, groups, folders, tags and custom fields it holds (only those the caller may see). */
export async function formatAdv(ctx: Ctx, v: Viewer, tree: FilterNode): Promise<string> {
  assertAdvShape(tree);
  const env: Env = { ctx, v, defs: new Map() };
  const cfIds = [...fieldsOfCf(tree)];
  const defs = await loadCfDefs(ctx, cfIds);
  const cfNames = new Map(defs.map((d) => [`cf_${d.id.replace(/-/g, "")}`, d.name]));
  const fields = new Set<string>();
  const scan = (n: FilterNode): void => {
    if ("and" in n) n.and.forEach(scan);
    else if ("or" in n) n.or.forEach(scan);
    else fields.add(n.field);
  };
  scan(tree);
  const names = new Map<string, string>();
  const put = (field: string, rows: { id: string; name: string }[]): void => {
    for (const r of rows) names.set(`${field}:${r.id}`, r.name);
  };
  for (const f of ["assignee", "assigner", "approver", "watcher"]) {
    if (fields.has(f)) put(f, (await people(env)).map((u) => ({ id: u.id, name: u.full_name })));
  }
  if (fields.has("list")) put("list", await listsPool(env));
  if (fields.has("folder")) put("folder", await foldersPool(env));
  if (fields.has("section")) put("section", await sectionPool(env));
  if (fields.has("tag")) put("tag", (await listTags(ctx, {})).items.map((t) => ({ id: t.id, name: t.path })));
  return formatExpr(tree, (field, id) => names.get(`${field}:${id}`), (field) => cfNames.get(field));
}

function fieldsOfCf(node: FilterNode): Set<string> {
  return fieldsOf(node);
}
