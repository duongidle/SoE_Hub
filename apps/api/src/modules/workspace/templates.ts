import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { newId, wsLists, wsTaskContents, wsTemplates } from "@soe/db";
import { scopeIncludes, systemScope } from "../../auth/access";
import { leadingOfRow } from "../deal/due";
import { CreateFieldInput, FIELD_REGIONS, createField, listFieldDefs } from "./fields";
import { recordVersion } from "./content-versions";
import { CreateListInput, LIST_PERMS, MATRIX_DEFAULTS, createList, listOut, loadList, nameKey, setMember, setPermission, who } from "./lists";
import { createSection } from "./folders";
import { assertRowSeen } from "./row-access";
import { createTask, DateStr, MAX_CHILDREN, PRIORITIES, vnDate, type Ctx } from "./tasks";
import { LIST_ROLES, taskVisibleSql, uuidArray, type ListRole } from "./visibility";
import { MAX_LIST_APPROVERS } from "./task-consts";

/**
 * List templates (design module10 2.7, Stage 10J). A template is a list kept as data: settings, groups, fields, matrix and sample tasks. People are kept by ROLE,
 * never by name: the default approver is the applier, the applier's Leader or the Manager of the tree; a sample task goes to the applier, to the Leading person of the
 * deal it is applied to, or to nobody (it then sits in an Inbox). Deadlines are relative to a "day 0" chosen when the template is used.
 * Three ways to use one: make a list from it (`createListFromTemplate`), apply it to a Datahub row or a deal (`applyTemplateToRow`, tasks only), and the neighbour
 * feature `duplicateList` (same writer, absolute dates and people of the old list).
 */
const Id = z.uuid();
export const MAX_TEMPLATE_TASKS = 200;
const invalid = (reason: string, message: string, details: Record<string, unknown> = {}): AppError => new AppError("validation_error", message, { reason, ...details });

// ---- the payload -------------------------------------------------------------------------------------------------------------------------------

export const APPROVER_ROLES = ["applier", "leader", "manager"] as const;
export const TASK_ROLES = ["applier", "leading"] as const;
const ApproverRole = z.enum(APPROVER_ROLES);
const Doc = z.object({ json: z.unknown(), text: z.string().max(200_000) });
const Offset = z.number().int().min(-3650).max(3650);

const TplChild = z.object({
  name: z.string().trim().min(1).max(200),
  description: Doc.nullable().default(null),
  priority: z.enum(PRIORITIES).nullable().default(null),
  approval: z.enum(["required", "none"]).nullable().default(null),
  /** "Day 0 + N". */
  due_offset: Offset.nullable().default(null),
  /** Who gets it: the applier, the Leading person of the deal, or nobody (Inbox). */
  assignee: z.enum(TASK_ROLES).nullable().default(null),
  estimate_min: z.number().int().min(5).max(60 * 999).nullable().default(null),
});
export const TplTask = TplChild.extend({
  /** Index into `sections`. */
  section: z.number().int().min(0).nullable().default(null),
  children: z.array(TplChild).max(MAX_CHILDREN).default([]),
});
const TplSection = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).nullable().default(null),
  approval: z.enum(["required", "none"]).nullable().default(null),
  approver: ApproverRole.nullable().default(null),
  due_offset: Offset.nullable().default(null),
});
const TplField = z.object({
  region: z.enum(FIELD_REGIONS),
  type: z.string().min(1).max(30),
  name: z.string().trim().min(1).max(100),
  hint: z.string().max(300).nullable().default(null),
  required: z.boolean().default(false),
  default_value: z.unknown().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});
const TplMatrix = z.object({ role: z.enum(["member", "follower"]), permission: z.enum(LIST_PERMS), allowed: z.boolean() });

const taskCount = (ts: { children?: unknown[] }[]): number => ts.reduce((n, t) => n + 1 + (t.children?.length ?? 0), 0);

export const TemplatePayload = z
  .object({
    v: z.literal(1),
    list: z.object({
      icon: z.string().max(60).nullable().default(null),
      color: z.string().max(30).nullable().default(null),
      goal: z.string().max(5000).nullable().default(null),
      note: z.unknown().optional(),
      default_view: z.preprocess((v) => (v === "calendar" ? "gantt" : v), z.enum(["list", "board", "table", "gantt", "matrix"])).nullable().default(null),
      priority: z.enum(PRIORITIES).nullable().default(null),
      approval: z.enum(["required", "none"]).default("required"),
      approver: ApproverRole.nullable().default(null),
      /** The next approvers of the list's configured chain, by role, in order (design 3.9). Older templates have none. */
      next_approvers: z.array(ApproverRole).max(MAX_LIST_APPROVERS - 1).default([]),
      /** The list starts on day 0. */
      starts_on_day0: z.boolean().default(false),
      due_offset: Offset.nullable().default(null),
    }),
    sections: z.array(TplSection).max(100).default([]),
    fields: z.array(TplField).max(150).default([]),
    matrix: z.array(TplMatrix).max(20).default([]),
    tasks: z.array(TplTask).default([]),
  })
  .superRefine((p, c) => {
    if (taskCount(p.tasks) > MAX_TEMPLATE_TASKS) c.addIssue({ code: "custom", message: "Một mẫu có tối đa " + MAX_TEMPLATE_TASKS + " việc.", path: ["tasks"] });
    p.tasks.forEach((t, i) => {
      if (t.section !== null && t.section >= p.sections.length) c.addIssue({ code: "custom", message: "Nhóm của việc mẫu không có trong mẫu.", path: ["tasks", i, "section"] });
      t.children.forEach((k, j) => {
        if (t.due_offset !== null && k.due_offset !== null && k.due_offset > t.due_offset) c.addIssue({ code: "custom", message: "Hạn việc con không được sau hạn việc cha.", path: ["tasks", i, "children", j, "due_offset"] });
      });
    });
  });
export type TemplatePayloadT = z.output<typeof TemplatePayload>;
type TplChildT = z.output<typeof TplChild>;
type DocT = z.output<typeof Doc>;

// ---- shared dates and people ----------------------------------------------------------------------------------------------------------------

/** `day` plus `n` days, both as YYYY-MM-DD. */
export const addDays = (day: string, n: number): string => new Date(Date.parse(day + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const diffDays = (a: string, b: string): number => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86_400_000);

const ACTIVE = "kind = 'person' AND status = 'active' AND roles && ARRAY['manager','leader','user']::text[]";

/** A person the caller may name as receiver: active, uses Workhub, and inside the caller's org scope. Else null (the role then has nobody; the task goes to an Inbox). */
async function usablePerson(ctx: Ctx, id: string | null): Promise<string | null> {
  if (!id) return null;
  const scope = await ctx.access.scope("org");
  if (!scopeIncludes(scope, id)) return null;
  return activeUser(ctx, id);
}
/** An approver by role (the applier's Leader or Manager) needs no org scope, only to be an active person who uses Workhub. */
async function activeUser(ctx: Ctx, id: string | null): Promise<string | null> {
  if (!id) return null;
  const r = await ctx.db.execute(sql`SELECT 1 FROM users WHERE id = ${id}::uuid AND ${sql.raw(ACTIVE)}`);
  return r.rows.length > 0 ? id : null;
}
type Org = { leaderId: string | null; managerId: string | null };
const roleOfApprover = (id: string | null, me: string, p: Org): (typeof APPROVER_ROLES)[number] | null => (!id ? null : id === me ? "applier" : id === p.leaderId ? "leader" : id === p.managerId ? "manager" : null);
const approverByRole = (role: (typeof APPROVER_ROLES)[number] | null, me: string, p: Org): string | null => (role === "applier" ? me : role === "leader" ? p.leaderId : role === "manager" ? p.managerId : null);
/** Order kept, no duplicate, never the first approver, nothing empty: the next approvers of a configured chain as a list stores them (design 3.9). */
function chainRest<T>(items: (T | null)[], first: T | null): T[] {
  if (first === null) return [];
  const out: T[] = [];
  for (const x of items) if (x !== null && x !== first && !out.includes(x)) out.push(x);
  return out;
}

/** Strips the comment marks from a document: a template must not carry the comments of the list it came from. */
function stripAnchors(doc: unknown): unknown {
  if (Array.isArray(doc)) return doc.map(stripAnchors);
  if (doc && typeof doc === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(doc as Record<string, unknown>)) {
      if (k === "marks" && Array.isArray(val)) {
        const marks = val.filter((m) => (m as { type?: string })?.type !== "commentAnchor");
        if (marks.length > 0) out.marks = marks;
      } else out[k] = stripAnchors(val);
    }
    return out;
  }
  return doc;
}

// ---- reading a list ------------------------------------------------------------------------------------------------------------------------------

interface SnapTask {
  id: string;
  parentId: string | null;
  sectionId: string | null;
  name: string;
  status: string;
  priority: string | null;
  approval: string | null;
  dueDate: string | null;
  assigneeId: string | null;
  estimateMin: number | null;
  description: DocT | null;
}
interface Snapshot {
  list: Awaited<ReturnType<typeof loadList>>["list"];
  sections: { id: string; name: string; description: string | null; due_date: string | null; approval: string | null; default_approver_id: string | null }[];
  fields: Awaited<ReturnType<typeof listFieldDefs>>;
  matrix: TemplatePayloadT["matrix"];
  members: { user_id: string; role: ListRole }[];
  tasks: SnapTask[];
}
type Who = Awaited<ReturnType<typeof who>>;

/** What the caller sees of a list: settings, groups, fields, matrix, team and the tasks the shared visibility function lets them see (never cancelled, "không làm" or meetings). */
async function snapshotOf(ctx: Ctx, listId: string, v: Who["v"]): Promise<Snapshot> {
  const a = await loadList(ctx, listId, "manage");
  const [sections, fields, perms, members, tasks] = await Promise.all([
    ctx.db.execute(sql`SELECT id, name, description, due_date::text AS due_date, approval, default_approver_id FROM ws_sections WHERE /*scope:system*/ list_id = ${listId}::uuid AND deleted_at IS NULL ORDER BY position, id`),
    listFieldDefs(ctx.db, listId),
    ctx.db.execute(sql`SELECT role, permission, allowed FROM ws_list_permissions WHERE /*scope:system*/ list_id = ${listId}::uuid`),
    ctx.db.execute(sql`SELECT user_id, role FROM ws_list_members WHERE /*scope:system*/ list_id = ${listId}::uuid ORDER BY created_at, user_id`),
    ctx.db.execute(sql`SELECT t.id, t.parent_id, t.section_id, t.name, t.status, t.priority, t.approval, t.due_date::text AS due_date, t.assignee_id, t.estimate_min, c.content AS d_json, c.text AS d_text
      FROM ws_tasks t LEFT JOIN ws_task_contents c ON c.task_id = t.id AND c.region = 'description' /*scope:system*/
      WHERE t.id IN (${taskVisibleSql(v, { listIds: [listId] })}) AND t.deleted_at IS NULL AND t.kind = 'task' AND t.status NOT IN ('cancelled', 'wont_do')
      ORDER BY t.created_at, t.id`),
  ]);
  const matrix = (perms.rows as { role: string; permission: (typeof LIST_PERMS)[number]; allowed: boolean }[])
    .filter((r) => (r.role === "member" || r.role === "follower") && MATRIX_DEFAULTS[r.permission]?.[r.role] !== r.allowed)
    .map((r) => ({ role: r.role as "member" | "follower", permission: r.permission, allowed: r.allowed }));
  type Raw = { id: string; parent_id: string | null; section_id: string | null; name: string; status: string; priority: string | null; approval: string | null; due_date: string | null; assignee_id: string | null; estimate_min: number | null; d_json: unknown; d_text: string | null };
  return {
    list: a.list,
    sections: sections.rows as Snapshot["sections"],
    fields,
    matrix,
    members: members.rows as Snapshot["members"],
    tasks: (tasks.rows as Raw[]).map((r) => ({
      id: r.id, parentId: r.parent_id, sectionId: r.section_id, name: r.name, status: r.status, priority: r.priority, approval: r.approval, dueDate: r.due_date, assigneeId: r.assignee_id, estimateMin: r.estimate_min,
      description: r.d_json !== null && r.d_json !== undefined ? { json: r.d_json, text: r.d_text ?? "" } : null,
    })),
  };
}

/** The tasks as a two-level tree: a sub-task whose parent is not in the set (the parent is hidden or closed) is dropped. */
function treeOf(tasks: SnapTask[]): { top: SnapTask; kids: SnapTask[] }[] {
  const byParent = new Map<string, SnapTask[]>();
  for (const t of tasks) if (t.parentId) byParent.set(t.parentId, [...(byParent.get(t.parentId) ?? []), t]);
  return tasks.filter((t) => !t.parentId).map((t) => ({ top: t, kids: byParent.get(t.id) ?? [] }));
}

// ---- the plan: everything a new list is made of, with people and dates resolved ----------------------------------------------------------

interface PlanChild {
  name: string;
  description: DocT | null;
  priority: (typeof PRIORITIES)[number] | null;
  approval: "required" | "none" | null;
  due_date: string | null;
  assigneeId: string | null;
  estimate_min: number | null;
}
interface PlanTask extends PlanChild {
  section: number | null;
  children: PlanChild[];
}
interface Plan {
  list: Omit<z.input<typeof CreateListInput>, "name" | "kind">;
  approverId: string | null;
  /** The next approvers of the list (design 3.9), already checked: active, no duplicate, not `approverId`; empty without `approverId`. */
  nextApproverIds: string[];
  sections: { name: string; description: string | null; approval: "required" | "none" | null; due_date: string | null; approverId: string | null }[];
  fields: Omit<z.input<typeof CreateFieldInput>, "list_id">[];
  matrix: TemplatePayloadT["matrix"];
  members: { user_id: string; role: ListRole }[];
  tasks: PlanTask[];
}

/** Writes the plan as a new team list of the caller (the caller becomes Quản lý list). */
async function writePlan(ctx: Ctx, name: string, plan: Plan, folderId: string | null | undefined) {
  const list = await createList(ctx, CreateListInput.parse({ ...plan.list, name, kind: "team", folder_id: folderId ?? null }));
  const listId = list.id;
  if (plan.approverId) await ctx.db.execute(sql`UPDATE ws_lists SET default_approver_id = ${plan.approverId}::uuid WHERE /*scope:system*/ id = ${listId}::uuid`);
  if (plan.approverId && plan.nextApproverIds.length > 0) await ctx.db.execute(sql`UPDATE ws_lists SET next_approver_ids = ${uuidArray(plan.nextApproverIds)} WHERE /*scope:system*/ id = ${listId}::uuid`);
  const skipped: string[] = [];
  for (const m of plan.members) {
    if (m.user_id === ctx.actor.userId) continue;
    if (!(await usablePerson(ctx, m.user_id))) {
      skipped.push(m.user_id);
      continue;
    }
    await setMember(ctx, { list_id: listId, user_id: m.user_id, role: m.role });
  }
  for (const m of plan.matrix) await setPermission(ctx, { list_id: listId, role: m.role, permission: m.permission, allowed: m.allowed });
  for (const f of plan.fields) await createField(ctx, CreateFieldInput.parse({ ...f, list_id: listId }));
  const sectionIds: string[] = [];
  for (const s of plan.sections) {
    const made = await createSection(ctx, { list_id: listId, name: s.name, description: s.description, due_date: s.due_date, approval: s.approval });
    sectionIds.push(made.id);
    if (s.approverId) await ctx.db.execute(sql`UPDATE ws_sections SET default_approver_id = ${s.approverId}::uuid WHERE /*scope:system*/ id = ${made.id}::uuid`);
  }
  let n = 0;
  for (const t of plan.tasks) {
    const id = await makeTask(ctx, t, { list_id: listId, section_id: t.section === null ? null : sectionIds[t.section]! });
    n++;
    for (const c of t.children) {
      await makeTask(ctx, c, { parent_id: id });
      n++;
    }
  }
  const [fresh] = await ctx.db.select().from(wsLists).where(and(systemScope(), eq(wsLists.id, listId))).limit(1);
  return { list: fresh!, tasks: n, skipped_members: skipped };
}

/** One task of a plan through the one function that makes tasks (`createTask`), then its Description as a copy (no mention is sent: nobody wrote it just now). */
async function makeTask(ctx: Ctx, t: PlanChild, where: { list_id?: string; section_id?: string | null; parent_id?: string; row_table_id?: string; row_id?: string }): Promise<string> {
  const made = await createTask(ctx, {
    name: t.name, kind: "task", ...where, assignee_id: t.assigneeId, priority: t.priority, due_date: t.due_date, estimate_min: t.estimate_min, approval: t.approval,
    watcher_ids: [], tag_ids: [], human_only: false,
    // A task an automation makes is marked as such (no "assigned" notice for each one; the automation sends one notice for the batch).
    ...(ctx.actor.via === "automation" ? { source_module: "automation", source_ref: ctx.actor.automationId } : {}),
  });
  if (t.description) {
    await ctx.db.insert(wsTaskContents).values({ taskId: made.id, region: "description", content: t.description.json ?? null, text: t.description.text, version: 1, updatedBy: ctx.actor.userId });
    await recordVersion(ctx.db, { objectType: "task", objectId: made.id, region: "description", content: t.description.json ?? null, text: t.description.text, version: 1, userId: ctx.actor.userId });
  }
  return made.id;
}

function planChild(t: TplChildT, me: string, leading: string | null, at: (o: number | null) => string | null): PlanChild {
  return {
    name: t.name, description: t.description, priority: t.priority, approval: t.approval, due_date: at(t.due_offset), estimate_min: t.estimate_min,
    assigneeId: t.assignee === "applier" ? me : t.assignee === "leading" ? leading : null,
  };
}

// ---- saving a template ------------------------------------------------------------------------------------------------------------------------

export const SaveTemplateInput = z.object({
  list_id: Id,
  name: z.string().trim().min(1, "Tên mẫu không được để trống.").max(120),
  /** `mine`: only me. `tree`: shared in the tree, only a Manager or a Leader may. */
  scope: z.enum(["mine", "tree"]).default("mine"),
});

type TplRow = typeof wsTemplates.$inferSelect;

export const TemplateOut = z.object({
  id: Id,
  name: z.string(),
  scope: z.enum(["mine", "tree"]),
  owner_id: Id,
  owner_name: z.string().nullable(),
  sections: z.number().int(),
  fields: z.number().int(),
  tasks: z.number().int(),
  can_edit: z.boolean(),
  version: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
});

function parsePayload(raw: unknown): TemplatePayloadT {
  const r = TemplatePayload.safeParse(raw);
  if (!r.success) throw invalid("template_payload_invalid", "Mẫu không đúng khuôn: " + (r.error.issues[0]?.message ?? ""), { path: r.error.issues[0]?.path });
  return r.data;
}

function childOf(t: SnapTask, me: string, off: (d: string | null) => number | null): TplChildT {
  return {
    name: t.name, description: t.description ? { json: stripAnchors(t.description.json), text: t.description.text } : null, priority: (t.priority as never) ?? null, approval: t.approval === "required" || t.approval === "none" ? t.approval : null,
    due_offset: off(t.dueDate), assignee: t.assigneeId === me ? "applier" : null, estimate_min: t.estimateMin,
  };
}

export async function saveTemplate(ctx: Ctx, i: z.output<typeof SaveTemplateInput>) {
  const { v, p } = await who(ctx);
  if (!p.managerId) throw invalid("no_tree", "Bạn chưa thuộc cây tổ chức nào.");
  if (i.scope === "tree" && !v.isManager && !v.isLeader) throw new AppError("forbidden", "Chỉ Manager hoặc Leader tạo được mẫu chung của cây.");
  const key = await assertTemplateNameFree(ctx, { scope: i.scope, treeId: p.managerId, ownerId: v.userId, name: i.name });
  const s = await snapshotOf(ctx, i.list_id, v);
  const dates = [s.list.startDate, s.list.dueDate, ...s.sections.map((x) => x.due_date), ...s.tasks.map((t) => t.dueDate)].filter((d): d is string => !!d);
  const day0 = dates.length > 0 ? dates.reduce((a, b) => (a < b ? a : b)) : null;
  const off = (d: string | null): number | null => (d && day0 ? diffDays(d, day0) : null);
  const sectionIndex = new Map(s.sections.map((x, idx) => [x.id, idx]));
  const payload = {
    v: 1,
    list: {
      icon: s.list.icon, color: s.list.color, goal: s.list.goal, note: s.list.note ? stripAnchors(s.list.note) : undefined, default_view: s.list.defaultView, priority: s.list.priority,
      approval: s.list.approval === "none" ? "none" : "required", approver: roleOfApprover(s.list.defaultApproverId, v.userId, p),
      next_approvers: chainRest((s.list.nextApproverIds ?? []).map((id) => roleOfApprover(id, v.userId, p)), roleOfApprover(s.list.defaultApproverId, v.userId, p)),
      starts_on_day0: !!s.list.startDate && s.list.startDate === day0, due_offset: off(s.list.dueDate),
    },
    sections: s.sections.map((x) => ({ name: x.name, description: x.description, approval: x.approval === "required" || x.approval === "none" ? x.approval : null, approver: roleOfApprover(x.default_approver_id, v.userId, p), due_offset: off(x.due_date) })),
    fields: s.fields.map((f) => ({ region: f.region, type: f.type, name: f.name, hint: f.hint, required: f.required, default_value: f.defaultValue ?? undefined, config: f.config })),
    matrix: s.matrix,
    tasks: treeOf(s.tasks).map(({ top, kids }) => ({
      ...childOf(top, v.userId, off),
      section: top.sectionId ? (sectionIndex.get(top.sectionId) ?? null) : null,
      children: kids.map((k) => childOf(k, v.userId, off)),
    })),
  };
  const total = taskCount(payload.tasks);
  if (total > MAX_TEMPLATE_TASKS) throw invalid("too_many_template_tasks", "Một mẫu có tối đa " + MAX_TEMPLATE_TASKS + " việc; list này có " + total + ".", { max: MAX_TEMPLATE_TASKS, count: total });
  const id = newId();
  const [row] = await ctx.db
    .insert(wsTemplates)
    .values({ id, createdBy: v.userId, updatedBy: v.userId, treeId: p.managerId, ownerId: v.userId, scope: i.scope, name: i.name, nameKey: key, payload: parsePayload(payload) })
    .returning();
  ctx.audit({ type: "ws_template", id, details: { action: "save", scope: i.scope, from_list: i.list_id } });
  return outOf(ctx, row!, v.userId, v.isManager ? p.managerId : null);
}

async function assertTemplateNameFree(ctx: Ctx, o: { scope: "mine" | "tree"; treeId: string; ownerId: string; name: string; exceptId?: string }): Promise<string> {
  const key = nameKey(o.name);
  if (!key) throw invalid("name_empty", "Tên mẫu không được để trống.");
  const except = o.exceptId ? sql` AND id <> ${o.exceptId}::uuid` : sql``;
  const r =
    o.scope === "tree"
      ? await ctx.db.execute(sql`SELECT 1 FROM ws_templates WHERE /*scope:system*/ deleted_at IS NULL AND scope = 'tree' AND tree_id = ${o.treeId}::uuid AND name_key = ${key}${except} LIMIT 1`)
      : await ctx.db.execute(sql`SELECT 1 FROM ws_templates WHERE /*scope:system*/ deleted_at IS NULL AND scope = 'mine' AND owner_id = ${o.ownerId}::uuid AND name_key = ${key}${except} LIMIT 1`);
  if (r.rows.length > 0) throw invalid("name_taken", "Tên mẫu này đã có.");
  return key;
}

// ---- reading, editing, deleting ------------------------------------------------------------------------------------------------------------

async function outOf(ctx: Ctx, r: TplRow, me: string, myTreeAsManager: string | null): Promise<z.infer<typeof TemplateOut>> {
  const owner = (await ctx.db.execute(sql`SELECT full_name FROM users WHERE id = ${r.ownerId}::uuid`)).rows[0] as { full_name: string | null } | undefined;
  const p = parsePayload(r.payload);
  return {
    id: r.id, name: r.name, scope: r.scope as "mine" | "tree", owner_id: r.ownerId, owner_name: owner?.full_name ?? null, sections: p.sections.length, fields: p.fields.length, tasks: taskCount(p.tasks),
    can_edit: r.ownerId === me || (r.scope === "tree" && myTreeAsManager === r.treeId), version: r.version, created_at: r.createdAt.toISOString(), updated_at: r.updatedAt.toISOString(),
  };
}

const rowOf = (raw: Record<string, unknown>): TplRow => ({
  id: raw.id as string, createdAt: new Date(raw.created_at as string), createdBy: raw.created_by as string | null, updatedAt: new Date(raw.updated_at as string), updatedBy: raw.updated_by as string | null,
  version: raw.version as number, deletedAt: null, deletedBy: null, treeId: raw.tree_id as string, ownerId: raw.owner_id as string, scope: raw.scope as string, name: raw.name as string, nameKey: raw.name_key as string, payload: raw.payload,
});

/** The templates the caller may use: their own, and the shared ones of their tree. Two small indexed reads; other people's templates are never scanned. */
export async function listTemplates(ctx: Ctx) {
  const { v, p } = await who(ctx);
  const mine = (await ctx.db.execute(sql`SELECT * FROM ws_templates WHERE /*scope:system*/ deleted_at IS NULL AND scope = 'mine' AND owner_id = ${v.userId}::uuid ORDER BY name_key`)).rows;
  const shared = p.managerId ? (await ctx.db.execute(sql`SELECT * FROM ws_templates WHERE /*scope:system*/ deleted_at IS NULL AND scope = 'tree' AND tree_id = ${p.managerId}::uuid ORDER BY name_key`)).rows : [];
  const items: z.infer<typeof TemplateOut>[] = [];
  for (const raw of [...mine, ...shared]) items.push(await outOf(ctx, rowOf(raw as Record<string, unknown>), v.userId, v.isManager ? p.managerId : null));
  return { items };
}

/** A live template the caller may use (mine, or shared in their tree), else `not_found`. */
async function loadTemplate(ctx: Ctx, id: string): Promise<{ row: TplRow; v: Who["v"]; p: Who["p"] }> {
  const { v, p } = await who(ctx);
  const r = (await ctx.db.execute(sql`SELECT * FROM ws_templates WHERE /*scope:system*/ id = ${id}::uuid AND deleted_at IS NULL`)).rows[0] as Record<string, unknown> | undefined;
  const row = r ? rowOf(r) : null;
  if (!row || !(row.scope === "mine" ? row.ownerId === v.userId : row.treeId === p.managerId)) throw new AppError("not_found", "Không tìm thấy mẫu này.");
  return { row, v, p };
}

export async function getTemplate(ctx: Ctx, id: string) {
  const { row, v, p } = await loadTemplate(ctx, id);
  return { ...(await outOf(ctx, row, v.userId, v.isManager ? p.managerId : null)), payload: parsePayload(row.payload) };
}

export const UpdateTemplateInput = z.object({
  id: Id,
  version: z.coerce.number().int().min(1).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  /** The whole list of sample tasks (the web edits roles, offsets and sub-tasks here). */
  tasks: z.array(TplTask).max(MAX_TEMPLATE_TASKS).optional(),
});

function assertCanEdit(row: TplRow, v: Who["v"], p: Who["p"]): void {
  const ok = row.ownerId === v.userId || (row.scope === "tree" && v.isManager && p.managerId === row.treeId);
  if (!ok) throw new AppError("forbidden", "Chỉ người tạo mẫu, hoặc Manager của cây với mẫu chung, sửa được mẫu này.");
}

export async function updateTemplate(ctx: Ctx, i: z.output<typeof UpdateTemplateInput>) {
  const { row, v, p } = await loadTemplate(ctx, i.id);
  assertCanEdit(row, v, p);
  if (i.version !== undefined && i.version !== row.version) throw new AppError("conflict", undefined, { current_version: row.version, sent_version: i.version });
  const payload = parsePayload(row.payload);
  const next = i.tasks ? parsePayload({ ...payload, tasks: i.tasks }) : payload;
  const key = i.name !== undefined ? await assertTemplateNameFree(ctx, { scope: row.scope as "mine" | "tree", treeId: row.treeId, ownerId: row.ownerId, name: i.name, exceptId: row.id }) : row.nameKey;
  const [upd] = await ctx.db
    .update(wsTemplates)
    .set({ name: i.name ?? row.name, nameKey: key, payload: next, version: row.version + 1, updatedAt: new Date(), updatedBy: v.userId })
    .where(and(systemScope(), eq(wsTemplates.id, row.id), eq(wsTemplates.version, row.version)))
    .returning();
  if (!upd) throw new AppError("conflict", undefined, { current_version: row.version });
  ctx.audit({ type: "ws_template", id: row.id, details: { action: "update" } });
  return outOf(ctx, upd, v.userId, v.isManager ? p.managerId : null);
}

export async function deleteTemplate(ctx: Ctx, id: string): Promise<{ id: string }> {
  const { row, v, p } = await loadTemplate(ctx, id);
  assertCanEdit(row, v, p);
  await ctx.db.execute(sql`UPDATE ws_templates SET deleted_at = now(), deleted_by = ${v.userId}::uuid, version = version + 1 WHERE /*scope:system*/ id = ${row.id}::uuid`);
  ctx.audit({ type: "ws_template", id: row.id, details: { action: "delete" } });
  return { id: row.id };
}

// ---- making a list from a template -----------------------------------------------------------------------------------------------------------

export const CreateListFromTemplateInput = z.object({
  id: Id,
  name: z.string().trim().min(1, "Tên list không được để trống.").max(120),
  /** Day 0 of the relative deadlines; default today (Việt Nam). */
  day0: DateStr.optional(),
  /** The team besides the caller (who becomes Quản lý list). */
  members: z.array(z.object({ user_id: Id, role: z.enum(LIST_ROLES) })).max(100).default([]),
  folder_id: Id.nullish(),
});

export async function createListFromTemplate(ctx: Ctx, i: z.output<typeof CreateListFromTemplateInput>) {
  const { row, v, p } = await loadTemplate(ctx, i.id);
  const t = parsePayload(row.payload);
  const day0 = i.day0 ?? vnDate(new Date());
  const at = (o: number | null): string | null => (o === null ? null : addDays(day0, o));
  const approver = (role: (typeof APPROVER_ROLES)[number] | null) => activeUser(ctx, approverByRole(role, v.userId, p));
  const sections: Plan["sections"] = [];
  for (const s of t.sections) sections.push({ name: s.name, description: s.description, approval: s.approval, due_date: at(s.due_offset), approverId: await approver(s.approver) });
  const firstId = await approver(t.list.approver);
  const nextIds: (string | null)[] = [];
  for (const r of t.list.next_approvers) nextIds.push(await approver(r));
  const plan: Plan = {
    list: { icon: t.list.icon, color: t.list.color, goal: t.list.goal, note: t.list.note, default_view: t.list.default_view, priority: t.list.priority, approval: t.list.approval, start_date: t.list.starts_on_day0 ? day0 : null, due_date: at(t.list.due_offset) },
    approverId: firstId,
    nextApproverIds: chainRest(nextIds, firstId),
    sections,
    fields: t.fields,
    matrix: t.matrix,
    members: i.members,
    tasks: t.tasks.map((x) => ({ ...planChild(x, v.userId, null, at), section: x.section, children: x.children.map((c) => planChild(c, v.userId, null, at)) })),
  };
  const made = await writePlan(ctx, i.name, plan, i.folder_id);
  ctx.audit({ type: "ws_template", id: row.id, details: { action: "create_list", list_id: made.list.id, tasks: made.tasks } });
  return { list: listOut(made.list), tasks_created: made.tasks, skipped_members: made.skipped_members };
}

// ---- applying a template to one row or deal -------------------------------------------------------------------------------------------------

export const ApplyTemplateInput = z.object({
  id: Id,
  table_id: Id,
  row_id: Id,
  day0: DateStr.optional(),
});

/**
 * Makes the sample tasks of a template on one Datahub row (no list is made; groups, fields and the matrix of the template are not used). "Leading của deal" is read from
 * the people column of the Deals table where the money commands read it; a row of another table, a deal with nobody Leading, or a Leading person outside the caller's org scope
 * leaves the task without receiver (it sits in the Inbox of the caller) and the answer says so (`leading_id` null). One command, one transaction, at most 200 tasks;
 * the `Idempotency-Key` of the call makes a second call return the first answer without making tasks again.
 */
export async function applyTemplateToRow(ctx: Ctx, i: z.output<typeof ApplyTemplateInput>) {
  const { row, v, p } = await loadTemplate(ctx, i.id);
  const t = parsePayload(row.payload);
  const total = taskCount(t.tasks);
  if (total === 0) throw invalid("template_empty", "Mẫu này chưa có việc nào để áp.");
  await assertRowSeen(ctx, i.table_id, i.row_id);
  const needsLeading = t.tasks.some((x) => x.assignee === "leading" || x.children.some((c) => c.assignee === "leading"));
  const leadingIds = needsLeading && p.managerId ? await leadingOfRow(ctx.db as never, p.managerId, i.table_id, i.row_id) : [];
  let leading: string | null = null;
  for (const id of leadingIds) {
    leading = await usablePerson(ctx, id);
    if (leading) break;
  }
  const day0 = i.day0 ?? vnDate(new Date());
  const at = (o: number | null): string | null => (o === null ? null : addDays(day0, o));
  const made: { id: string; name: string; assignee_id: string | null; due_date: string | null; parent_id: string | null }[] = [];
  for (const x of t.tasks) {
    const top = planChild(x, v.userId, leading, at);
    const id = await makeTask(ctx, top, { row_table_id: i.table_id, row_id: i.row_id });
    made.push({ id, name: top.name, assignee_id: top.assigneeId, due_date: top.due_date, parent_id: null });
    for (const c of x.children) {
      const kid = planChild(c, v.userId, leading, at);
      made.push({ id: await makeTask(ctx, kid, { parent_id: id }), name: kid.name, assignee_id: kid.assigneeId, due_date: kid.due_date, parent_id: id });
    }
  }
  ctx.audit({ type: "ws_template", id: row.id, details: { action: "apply_row", table_id: i.table_id, row_id: i.row_id, tasks: made.length } });
  return { tasks: made, leading_id: leading, leading_found: leadingIds.length > 0 };
}

// ---- duplicating a list ---------------------------------------------------------------------------------------------------------------------------

export const DuplicateListInput = z.object({
  id: Id,
  name: z.string().trim().min(1, "Tên list không được để trống.").max(120),
  /** Open tasks (Cần làm, Đang làm, Chờ duyệt) are copied as Cần làm; done tasks never are. */
  include_open_tasks: z.boolean().default(false),
});

/** A new list with the settings, groups, fields, matrix and team of this one, the same absolute dates, and optionally its open tasks (same receivers and deadlines, the caller as giver). */
export async function duplicateList(ctx: Ctx, i: z.output<typeof DuplicateListInput>) {
  const { v } = await who(ctx);
  const s = await snapshotOf(ctx, i.id, v);
  const sectionIndex = new Map(s.sections.map((x, idx) => [x.id, idx]));
  const kept = i.include_open_tasks ? s.tasks.filter((t) => ["todo", "doing", "review"].includes(t.status)) : [];
  const copy = async (t: SnapTask): Promise<PlanChild> => ({
    name: t.name, description: t.description ? { json: stripAnchors(t.description.json), text: t.description.text } : null, priority: (t.priority as never) ?? null, approval: t.approval === "required" || t.approval === "none" ? t.approval : null,
    due_date: t.dueDate, estimate_min: t.estimateMin, assigneeId: await usablePerson(ctx, t.assigneeId),
  });
  const tasks: PlanTask[] = [];
  const dupFirst = await activeUser(ctx, s.list.defaultApproverId);
  for (const { top, kids } of treeOf(kept)) tasks.push({ ...(await copy(top)), section: top.sectionId ? (sectionIndex.get(top.sectionId) ?? null) : null, children: await Promise.all(kids.map(copy)) });
  const plan: Plan = {
    list: { icon: s.list.icon, color: s.list.color, goal: s.list.goal, note: s.list.note ?? undefined, default_view: (s.list.defaultView as never) ?? null, priority: (s.list.priority as never) ?? null, approval: s.list.approval === "none" ? "none" : "required", start_date: s.list.startDate, due_date: s.list.dueDate },
    approverId: dupFirst,
    nextApproverIds: chainRest(await Promise.all((s.list.nextApproverIds ?? []).map((id) => activeUser(ctx, id))), dupFirst),
    sections: await Promise.all(s.sections.map(async (x) => ({ name: x.name, description: x.description, approval: x.approval === "required" || x.approval === "none" ? (x.approval as "required" | "none") : null, due_date: x.due_date, approverId: await activeUser(ctx, x.default_approver_id) }))),
    fields: s.fields.map((f) => ({ region: f.region, type: f.type, name: f.name, hint: f.hint, required: f.required, default_value: f.defaultValue ?? undefined, config: f.config })),
    matrix: s.matrix,
    members: s.members.filter((m) => m.user_id !== v.userId),
    tasks,
  };
  const made = await writePlan(ctx, i.name, plan, s.list.folderId);
  ctx.audit({ type: "ws_list", id: made.list.id, details: { action: "duplicate", from: i.id, tasks: made.tasks } });
  return { list: listOut(made.list), tasks_created: made.tasks, skipped_members: made.skipped_members };
}
