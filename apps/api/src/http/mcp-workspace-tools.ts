/**
 * The selective MCP tools of Workhub (design module10 10): `ws_find`, `tasks_list`, `task_get`, `tasks_save`, `task_action`, `task_comment`.
 * Like the other selective tools they only map an easy input onto registry operations (`workspace.*`) through the executor, so the rights of the
 * connection's owner, the menu and level of the connection, the AI-forbidden groups and the "only a person may tick" flag (`human_only`) stay in
 * the operations; nothing here decides who may do what. Menu `workspace`: read for the three readers, write for the other three.
 */
import { AppError, isAppError } from "@soe/shared";
import type { McpCtx, ToolDef } from "./mcp";

type Obj = Record<string, unknown>;
const OBJ = (properties: Obj, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false });
const STR = (description: string) => ({ type: "string", description });
const MAX_TASKS = 50;
const MAX_CHILDREN = 50;
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase().trim();
const bracket = (q: string) => `[${q.replace(/[\][]/g, " ")}]`;
const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// ---- ws_find ---------------------------------------------------------------------------------------------------------------------

const KINDS = ["person", "list", "section", "tag", "deal"] as const;

const wsFind: ToolDef = {
  name: "ws_find",
  description:
    "Find people, lists, groups (sections of a list), tags and deals by name (accents optional) before you create or assign tasks. Returns ids. If a name matches several rows the answer lists every candidate: ASK THE USER which one they mean, never pick for them. Deals are the ones the user can see; rows of another table are attached by table_id + row_id.",
  inputSchema: OBJ(
    {
      q: STR("Name or part of it. Several words are fine."),
      kinds: { type: "array", items: { type: "string", enum: [...KINDS] }, description: "Default: person, list, tag, deal. Add section together with list_id." },
      list_id: STR("With kind section: the list whose groups are searched."),
    },
    ["q"],
  ),
  annotations: { readOnlyHint: true, title: "Find people, lists, tags, deals" },
  need: { menus: ["workspace"], access: "read" },
  async run(ctx, a) {
    const q = String(a.q ?? "").trim();
    const kinds = new Set((Array.isArray(a.kinds) && a.kinds.length ? a.kinds : ["person", "list", "tag", "deal"]).map(String));
    const out: Obj = {};
    const asks: string[] = [];
    if (kinds.has("person") || kinds.has("list") || kinds.has("deal")) {
      const parts = [kinds.has("person") ? `@${bracket(q)}` : "", kinds.has("list") ? `~${bracket(q)}` : "", kinds.has("deal") ? `$${bracket(q)}` : ""].filter(Boolean);
      const p = (await ctx.call("workspace.quick.parse", { text: parts.join(" ") })) as { assignee: { id: string; full_name: string } | null; assignee_candidates: { id: string; full_name: string }[]; list_candidates: Obj[]; deal_candidates: Obj[] };
      if (kinds.has("person")) out.people = (p.assignee ? [p.assignee] : p.assignee_candidates).map((u) => ({ id: u.id, name: u.full_name }));
      if (kinds.has("list")) out.lists = p.list_candidates;
      if (kinds.has("deal")) out.deals = p.deal_candidates;
    }
    if (kinds.has("tag")) {
      const t = (await ctx.call("workspace.tag.list", { q })) as { items?: Obj[] } | Obj[];
      out.tags = Array.isArray(t) ? t : (t.items ?? []);
    }
    if (kinds.has("section")) {
      if (!isId(a.list_id)) asks.push("Pass list_id to search groups.");
      else {
        const l = (await ctx.call("workspace.list.get", { id: a.list_id })) as { sections?: { id: string; name: string }[] };
        const key = norm(q);
        out.sections = (l.sections ?? []).filter((s) => key === "" || norm(s.name).includes(key)).map((s) => ({ id: s.id, name: s.name }));
      }
    }
    const many = Object.entries(out).filter(([, v]) => Array.isArray(v) && v.length > 1).map(([k]) => k);
    return { ...out, ...(many.length ? { ambiguous: many, note: `More than one match in: ${many.join(", ")}. Ask the user which one.` } : {}), ...(asks.length ? { note: asks.join(" ") } : {}) };
  },
};

// ---- tasks_list ------------------------------------------------------------------------------------------------------------------

/** HH:MM Vietnam time of an instant (a deadline with a time of day). */
const dueTime = (iso: string): string => new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(11, 16);

const tasksList: ToolDef = {
  name: "tasks_list",
  description:
    "List tasks the user can see, soonest deadline first, as a compact table. Filter by assignee, giver, list, attached Datahub row, Inbox, status (open by default), kind (task or meeting), tag and a deadline range. Use cursor for the next page. Deadlines belong to the giver of the task.",
  inputSchema: OBJ({
    assignee_id: STR("Person who receives the task."),
    assigner_id: STR("Person who gave the task."),
    list_id: STR("A list."),
    row_table_id: STR("With row_id: tasks attached to that Datahub row (a deal is a row of the Deals table)."),
    row_id: STR("The row."),
    in_inbox: { type: "boolean", description: "Only tasks sitting in the caller's Inbox (missing receiver, list, priority or deadline)." },
    status: { type: "string", enum: ["open", "closed", "all", "todo", "doing", "review", "done", "wont_do", "cancelled"], description: "Default open." },
    kind: { type: "string", enum: ["task", "meeting"] },
    tag_id: STR("A tag id from ws_find."),
    due_from: STR("YYYY-MM-DD."),
    due_to: STR("YYYY-MM-DD."),
    limit: { type: "integer", description: "Default 30, max 100." },
    cursor: { type: "string" },
  }),
  annotations: { readOnlyHint: true, title: "List tasks" },
  need: { menus: ["workspace"], access: "read" },
  async run(ctx, a) {
    const limit = typeof a.limit === "number" ? Math.max(1, Math.min(100, Math.floor(a.limit))) : 30;
    const filters: Obj = {};
    for (const k of ["assignee_id", "assigner_id", "list_id", "kind", "tag_id", "due_from", "due_to", "cursor", "status"]) if (a[k] !== undefined) filters[k] = a[k];
    let page: { items: Obj[]; nextCursor: string | null };
    if (a.row_id !== undefined || a.row_table_id !== undefined) {
      if (!isId(a.row_id) || !isId(a.row_table_id)) throw new AppError("validation_error", "Cần cả row_table_id và row_id.", { reason: "row_pair" });
      page = (await ctx.callRaw("workspace.row.tasks", { ...filters, table_id: a.row_table_id, row_id: a.row_id, limit })) as typeof page;
    } else {
      if (a.in_inbox === true) filters.in_inbox = "true";
      page = (await ctx.callRaw("workspace.task.list", { ...filters, limit })) as typeof page;
    }
    return {
      columns: ["_id", "_version", "name", "status", "kind", "priority", "assignee", "assigner", "due_date", "due_time", "list_id", "row_id", "children_done", "private"],
      rows: page.items.map((t) => [t.id, t.version, t.name, t.status, t.kind, t.priority ?? null, t.assignee_name ?? t.assignee_id ?? null, t.assigner_name ?? t.assigner_id ?? null, t.due_date ?? null, typeof t.due_at === "string" && t.due_date ? dueTime(t.due_at) : null, t.list_id ?? null, t.row_id ?? null, t.child_total ? `${t.child_done}/${t.child_total}` : null, t.is_private === true]),
      next_cursor: page.nextCursor,
    };
  },
};

/** A custom field for the AI: what it is, what it holds now (the label, not the stored form), what it may hold, and whether the owner may fill it now. */
function fieldView(f: Obj): Obj {
  const options = ((f.config as { options?: { name: string }[] } | undefined)?.options ?? []).map((o) => o.name);
  return { id: f.id, name: f.name, region: f.region, type: f.type, required: f.required, ...(f.hint ? { hint: f.hint } : {}), ...(options.length ? { options } : {}), value: f.label ?? null, can_fill: f.can_edit };
}

// ---- task_get --------------------------------------------------------------------------------------------------------------------

const taskGet: ToolDef = {
  name: "task_get",
  description: "One task in full: every field, giver and receiver names, followers, sub-tasks, Description and Result (markdown text), the custom fields (name, region, type, required, value, allowed options, whether you may fill it now), tags, attachments, the open due-date request, the approval chain and the last 5 comments.",
  inputSchema: OBJ({ id: STR("Task id.") }, ["id"]),
  annotations: { readOnlyHint: true, title: "Get task" },
  need: { menus: ["workspace"], access: "read" },
  async run(ctx, a) {
    const t = (await ctx.call("workspace.task.get", { id: a.id })) as Obj & { contents?: { region: string; text: string; version: number }[]; fields?: Obj[] };
    const c = (await ctx.call("workspace.comment.list", { object_type: "task", object_id: a.id })) as { items: Obj[]; total: number };
    const { contents, fields, ...rest } = t;
    const text = (r: string) => contents?.find((x) => x.region === r)?.text ?? "";
    return { ...rest, custom_fields: (fields ?? []).map(fieldView), description: text("description"), result: text("result"), comments: { total: c.total, last: c.items.filter((x) => !x.deleted).slice(-5) } };
  },
};

// ---- tasks_save ------------------------------------------------------------------------------------------------------------------

const PERSON = STR("Person id (from ws_find).");
const TASK_PROPS = {
  id: STR("Set to UPDATE this task (then version is required). Leave out to create."),
  version: { type: "integer", description: "Current version of the task (from tasks_list _version or task_get), required to update." },
  name: STR("Title, max 200 chars. Required to create unless text is given."),
  text: STR("A free sentence in the user's words, e.g. 'Gửi báo giá cho ABC thứ 6 hạn 17h !cao @Lan'. It goes through the same recogniser as the quick-add box and fills name, dates, time, estimate, repeat, priority, receiver and list. Fields you give explicitly win. If a person, list or deal is ambiguous the item fails and tells you the candidates."),
  kind: { type: "string", enum: ["task", "meeting"], description: "Meeting needs plan_start; its deadline comes from its end time." },
  assignee_id: PERSON,
  list_id: STR("List id. Without a list, receiver, deadline or priority the task waits in an Inbox."),
  section_id: STR("Group of the list."),
  parent_id: STR("Make this a sub-task of that task (one level)."),
  row_table_id: STR("Attach a Datahub row (a deal): the table id (the Deals table, or any table the user sees) ..."),
  row_id: STR("... and the row id. Both or neither."),
  priority: { type: "string", enum: ["high", "medium", "low"] },
  due_date: STR("YYYY-MM-DD. The deadline is the giver's: only the giver changes it."),
  due_time: STR("HH:MM Vietnam time."),
  plan_start: STR("ISO time with offset (work plan, or meeting start)."),
  plan_end: STR("ISO time with offset."),
  estimate_min: { type: "integer", description: "Minutes, multiple of 5." },
  watcher_ids: { type: "array", items: { type: "string" }, description: "Followers (create only)." },
  tag_ids: { type: "array", items: { type: "string" }, description: "Tag ids from ws_find (create only)." },
  approval: { type: "string", enum: ["required", "none"] },
  recurrence: { type: "object", description: "Repeat rule (create only): {rule:{freq:'day'|'week'|'month'|'year',interval,weekdays?}, anchor:'due'|'completion', end_kind:'never'|'until'|'count', until_date?, max_count?}. Needs due_date." },
  meeting: { type: "object", description: "Meeting info: {guest?, place?, link?}." },
  description: STR("Markdown for the Description region (the giver writes it). For a meeting: the minutes."),
  result: STR("Markdown for the Result region (the receiver writes it)."),
  fields: { type: "object", description: "Custom fields by NAME (see custom_fields of task_get): {\"Link bản demo\": \"https://...\", \"Số giờ thực tế\": 3}. A select takes the option name; a person takes a person id; null clears. The giver fills the Description fields, the receiver and followers the Result fields." },
  allow_duplicate: { type: "boolean", description: "Create only. By default an open task you made in the last 24 hours with the same name, receiver and deadline day is NOT made again: the item answers duplicate_of with the old id. Set true only when the user really wants a second copy." },
  children: { type: "array", maxItems: MAX_CHILDREN, description: "Sub-tasks to create under this task: {name, assignee_id?, due_date?, due_time?, priority?}. Create only.", items: { type: "object" } },
};

const CREATE_KEYS = ["name", "kind", "assignee_id", "list_id", "section_id", "parent_id", "row_table_id", "row_id", "priority", "due_date", "due_time", "plan_start", "plan_end", "estimate_min", "watcher_ids", "tag_ids", "approval", "recurrence", "meeting"];
const UPDATE_KEYS = ["name", "assignee_id", "list_id", "section_id", "row_table_id", "row_id", "priority", "due_date", "due_time", "plan_start", "plan_end", "estimate_min", "meeting"];
const pick = (o: Obj, keys: string[]): Obj => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

interface Parsed {
  name: string;
  due_date: string | null;
  due_time: string | null;
  plan_start: string | null;
  plan_end: string | null;
  estimate_min: number | null;
  priority: string | null;
  recurrence: Obj | null;
  assignee: { id: string } | null;
  assignee_candidates: { id: string; full_name: string }[];
  list_candidates: { id: string; name: string }[];
  resolved_tags: { name: string; tag_id: string | null }[];
  deal_candidates: { table_id: string; row_id: string; label?: string }[];
}

/** An error the tool reports per item (the code and details of an AppError, or the same shape made here). */
class ItemError extends Error {
  constructor(
    message: string,
    readonly details: Obj,
  ) {
    super(message);
  }
}

/** The quick-add recogniser on a free sentence. An ambiguous mark is an error with its candidates, not a guess (design 10). */
async function fromText(ctx: McpCtx, text: string): Promise<Obj> {
  const p = (await ctx.call("workspace.quick.parse", { text })) as Parsed;
  const amb: Obj = {};
  if (p.assignee_candidates.length > 0) amb.people = p.assignee_candidates.map((u) => ({ id: u.id, name: u.full_name }));
  if (p.list_candidates.length > 1) amb.lists = p.list_candidates;
  if (p.deal_candidates.length > 1) amb.deals = p.deal_candidates;
  if (Object.keys(amb).length > 0) throw new ItemError("Tên trong text chưa rõ là ai hoặc cái nào: hỏi lại người dùng, rồi truyền id.", { reason: "ambiguous", candidates: amb });
  const tags = p.resolved_tags.filter((t) => t.tag_id).map((t) => t.tag_id);
  return {
    name: p.name,
    ...(p.due_date ? { due_date: p.due_date } : {}),
    ...(p.due_time ? { due_time: p.due_time } : {}),
    ...(p.plan_start ? { plan_start: p.plan_start } : {}),
    ...(p.plan_end ? { plan_end: p.plan_end } : {}),
    ...(p.estimate_min ? { estimate_min: p.estimate_min } : {}),
    ...(p.priority ? { priority: p.priority } : {}),
    ...(p.recurrence ? { recurrence: p.recurrence } : {}),
    ...(p.assignee ? { assignee_id: p.assignee.id } : {}),
    ...(p.list_candidates.length === 1 ? { list_id: p.list_candidates[0]!.id } : {}),
    ...(p.deal_candidates.length === 1 ? { row_table_id: p.deal_candidates[0]!.table_id, row_id: p.deal_candidates[0]!.row_id } : {}),
    ...(tags.length ? { tag_ids: tags } : {}),
  };
}

/** What a failed item reports. Only errors of the operations (AppError) and of this tool are reported; anything else is a bug and goes up. */
const errOf = (e: unknown): Obj => {
  if (isAppError(e)) return { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) };
  if (e instanceof ItemError) return { code: "validation_error", message: e.message, details: e.details };
  throw e;
};

const tasksSave: ToolDef = {
  name: "tasks_save",
  description:
    "Create or update up to 50 tasks in one call (the standard use: turn meeting minutes into tasks for several people). An item without id creates, with id + version updates. Each item is saved on its own: the answer lists, per item, ok with id and version, or the error with the reason (a failed item never blocks the others). " +
    "Rules: the DEADLINE BELONGS TO THE GIVER (the user making the call) - set due_date only from what the user said; the receiver can only ask to move it later (task_action request_due). When a person, list or deal is ambiguous, call ws_find, ask the user, never guess. A task missing receiver, list, deadline or priority goes to an Inbox, which is fine. " +
    "Use text for a sentence in the user's words, or the structured fields. Tasks with the 'human only' flag cannot be ticked by AI. Pass request_id (any unique string) so a retry never creates duplicates. A new task identical in name, receiver and deadline day to an open task you made in the last 24 hours is not created: the item answers duplicate_of (the old id) - tell the user; set allow_duplicate true only if they want another copy.",
  inputSchema: OBJ(
    {
      tasks: { type: "array", minItems: 1, maxItems: MAX_TASKS, items: OBJ(TASK_PROPS) },
      request_id: STR("Your own unique string for this call (8-100 printable chars). Calling again with the same request_id replays the first result."),
    },
    ["tasks"],
  ),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, title: "Create or update tasks" },
  need: { menus: ["workspace"], access: "write" },
  async run(ctx, a) {
    const items = (Array.isArray(a.tasks) ? a.tasks : []) as Obj[];
    if (items.length === 0 || items.length > MAX_TASKS) throw new AppError("validation_error", `Cần từ 1 đến ${MAX_TASKS} việc một lần.`, { reason: "task_count", max: MAX_TASKS });
    const rid = typeof a.request_id === "string" && /^[\x21-\x7e]{8,100}$/.test(a.request_id) ? a.request_id : null;
    const results: Obj[] = [];
    for (const [i, raw] of items.entries()) {
      const key: KeyFn = (step) => (rid ? { idempotencyKey: `ws-${rid}-${i}-${step}` } : undefined);
      try {
        results.push({ index: i, ok: true, ...(await saveOne(ctx, raw, key)) });
      } catch (e) {
        results.push({ index: i, ok: false, error: errOf(e) });
      }
    }
    return { saved: results.filter((r) => r.ok && !r.duplicate_of).length, duplicates: results.filter((r) => r.duplicate_of).length, failed: results.filter((r) => !r.ok).length, results };
  },
};

type KeyFn = (step: string) => { idempotencyKey: string } | undefined;

async function saveOne(ctx: McpCtx, raw: Obj, key: KeyFn): Promise<Obj> {
  const base = typeof raw.text === "string" && raw.text.trim() ? await fromText(ctx, raw.text) : {};
  const merged: Obj = { ...base, ...Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined)) };
  const update = typeof raw.id === "string" && raw.id !== "";
  let task: Obj;
  if (update) {
    if (typeof raw.version !== "number") throw new ItemError("Sửa việc cần version (từ tasks_list hoặc task_get).", { reason: "version_required", id: raw.id });
    const patch = pick(merged, UPDATE_KEYS);
    task = Object.keys(patch).length > 0 ? ((await ctx.call("workspace.task.update", { id: raw.id, version: raw.version, ...patch }, key("update"))) as Obj) : { id: raw.id, version: raw.version };
  } else {
    if (typeof merged.name !== "string" || !merged.name.trim()) throw new ItemError("Việc mới cần name (hoặc text có tên việc).", { reason: "name_required" });
    if (raw.allow_duplicate !== true && merged.kind !== "meeting" && !merged.parent_id) {
      const dup = (await ctx.call("workspace.task.find_duplicate", { name: merged.name, assignee_id: merged.assignee_id ?? null, due_date: merged.due_date ?? null, ...(key("create") ? { replay_key: key("create")!.idempotencyKey } : {}) })) as { duplicate_of: string | null };
      if (dup.duplicate_of) return { duplicate_of: dup.duplicate_of, created: false, name: merged.name };
    }
    task = (await ctx.call("workspace.task.create", pick(merged, CREATE_KEYS), key("create"))) as Obj;
  }
  const id = task.id as string;
  let version = task.version as number;
  const warnings: Obj[] = [];
  for (const region of ["description", "result"] as const) {
    if (typeof raw[region] !== "string") continue;
    try {
      await ctx.call("workspace.task.content.set", { id, region, text: raw[region] }, key(region));
    } catch (e) {
      warnings.push({ field: region, error: errOf(e) });
    }
  }
  const children: Obj[] = [];
  if (!update && Array.isArray(raw.children)) {
    for (const [j, c] of (raw.children as Obj[]).entries()) {
      try {
        const kid = (await ctx.call("workspace.task.create", { ...pick(c, ["name", "assignee_id", "due_date", "due_time", "priority", "estimate_min"]), parent_id: id }, key(`child${j}`))) as Obj;
        children.push({ ok: true, id: kid.id, version: kid.version });
      } catch (e) {
        children.push({ ok: false, error: errOf(e) });
      }
    }
  }
  if (raw.fields && typeof raw.fields === "object" && !Array.isArray(raw.fields) && Object.keys(raw.fields as Obj).length > 0) {
    try {
      await ctx.call("workspace.task.fields.set", { id, values: raw.fields }, key("fields"));
    } catch (e) {
      warnings.push({ field: "fields", error: errOf(e) });
    }
  }
  if (typeof raw.description === "string" || typeof raw.result === "string") version = ((await ctx.call("workspace.task.get", { id })) as Obj).version as number;
  return { id, version, name: task.name ?? merged.name ?? null, status: task.status ?? null, ...(task.assignee_id === null && !update ? { inbox: true } : {}), ...(children.length ? { children } : {}), ...(warnings.length ? { warnings } : {}) };
}

// ---- task_action -----------------------------------------------------------------------------------------------------------------

/** The custom-field values of a call, when given as an object. */
const fieldsOf = (a: Obj): Obj | undefined => (a.fields && typeof a.fields === "object" && !Array.isArray(a.fields) && Object.keys(a.fields as Obj).length > 0 ? (a.fields as Obj) : undefined);

const ACTIONS = ["start", "todo", "complete", "approve", "forward", "approve_forward", "return", "request_due", "withdraw_due", "accept_due", "reject_due", "cancel", "wont_do", "reopen"] as const;

const taskAction: ToolDef = {
  name: "task_action",
  description:
    "Do one step on a task as the connection's owner. Actions: start (Đang làm), todo, complete (tick Xong; if open sub-tasks exist the answer says so: call again with children 'complete' or 'keep'), approve / return (the current approver; return needs note; if the list has a configured approval chain, approve hands the task to the next approver of the chain and it stays in review until the last one approves: task_get approval_info.next_approvers shows who is next), forward (hand the approval to forward_to without approving) / approve_forward (approve, then hand it on; the task stays in review until the last person approves; max 10 turns, never to the receiver), request_due (the receiver asks a later deadline: due_date + note as reason), withdraw_due, accept_due / reject_due (the giver answers; reject needs note), cancel (needs note as reason), wont_do (self-assigned task), reopen. " +
    "The deadline stays the giver's: never move it for the receiver, use request_due. A task flagged human-only (for example onboarding tasks) is refused for AI: tell the user to do it themselves.",
  inputSchema: OBJ(
    {
      id: STR("Task id."),
      action: { type: "string", enum: [...ACTIONS] },
      version: { type: "integer", description: "Current version (recommended)." },
      note: STR("Reason or comment: required for return, reject_due, cancel, request_due; optional note to the next approver for forward / approve_forward."),
      forward_to: STR("forward / approve_forward: person id (from ws_find) who holds the approval next."),
      due_date: STR("request_due: the new date YYYY-MM-DD, after the current deadline."),
      due_time: STR("request_due: optional HH:MM."),
      children: { type: "string", enum: ["complete", "keep"], description: "complete: what to do with open sub-tasks." },
      recurrence: { type: "string", enum: ["continue", "stop"], description: "cancel of a repeating task: continue the chain or stop it." },
      fields: { type: "object", description: "complete: values of the Result custom fields by name; approve / return: the review form (Review fields by name). A required field left empty makes the step fail and lists the missing fields." },
    },
    ["id", "action"],
  ),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, title: "Task action" },
  need: { menus: ["workspace"], access: "write" },
  async run(ctx, a) {
    const id = a.id;
    const v = a.version !== undefined ? { version: a.version } : {};
    const note = typeof a.note === "string" ? a.note : undefined;
    switch (a.action as (typeof ACTIONS)[number]) {
      case "start":
        return ctx.call("workspace.task.status.set", { id, status: "doing", ...v });
      case "todo":
        return ctx.call("workspace.task.status.set", { id, status: "todo", ...v });
      case "complete":
        return ctx.call("workspace.task.complete", { id, ...v, ...(a.children ? { children: a.children } : {}), ...(fieldsOf(a) ? { fields: fieldsOf(a) } : {}) });
      case "approve":
        return ctx.call("workspace.task.approval.decide", { id, decision: "approve", ...(note ? { note } : {}), ...(fieldsOf(a) ? { fields: fieldsOf(a) } : {}), ...v });
      case "forward":
      case "approve_forward":
        return ctx.call("workspace.task.approval.decide", { id, decision: a.action, forward_to: a.forward_to, ...(note ? { note } : {}), ...(a.action === "approve_forward" && fieldsOf(a) ? { fields: fieldsOf(a) } : {}), ...v });
      case "return":
        return ctx.call("workspace.task.approval.decide", { id, decision: "return", ...(note ? { note } : {}), ...(fieldsOf(a) ? { fields: fieldsOf(a) } : {}), ...v });
      case "request_due":
        return ctx.call("workspace.task.due_request.create", { id, due_date: a.due_date, ...(a.due_time ? { due_time: a.due_time } : {}), reason: note });
      case "withdraw_due":
        return ctx.call("workspace.task.due_request.withdraw", { id });
      case "accept_due":
        return ctx.call("workspace.task.due_request.decide", { id, decision: "accept", ...(note ? { note } : {}), ...v });
      case "reject_due":
        return ctx.call("workspace.task.due_request.decide", { id, decision: "reject", ...(note ? { note } : {}), ...v });
      case "cancel":
        return ctx.call("workspace.task.cancel", { id, reason: note, ...v, ...(a.recurrence ? { recurrence: a.recurrence } : {}) });
      case "wont_do":
        return ctx.call("workspace.task.wont_do", { id, ...v });
      case "reopen":
        return ctx.call("workspace.task.reopen", { id, ...v });
      default:
        throw new AppError("validation_error", `Hành động "${String(a.action)}" không có.`, { reason: "unknown_action", valid: [...ACTIONS] });
    }
  },
};

// ---- task_comment ----------------------------------------------------------------------------------------------------------------

const taskComment: ToolDef = {
  name: "task_comment",
  description:
    "Write a comment, or a reply (parent_id of a top-level comment, two levels at most), on a task, a list or a Datahub row (object_type task | list | row; a row also needs table_id). Name people with mentions (person ids from ws_find): each must be able to see the object, otherwise the call fails and lists them. The comment is shown as written 'qua <connection name>'.",
  inputSchema: OBJ(
    {
      object_type: { type: "string", enum: ["task", "list", "row"] },
      object_id: STR("Task, list or row id."),
      table_id: STR("Required for object_type row."),
      body: STR("The comment text."),
      mentions: { type: "array", items: { type: "string" }, description: "Person ids to notify." },
      parent_id: STR("Reply to this top-level comment."),
    },
    ["object_type", "object_id", "body"],
  ),
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, title: "Comment" },
  need: { menus: ["workspace"], access: "write" },
  run: (ctx, a) => ctx.call("workspace.comment.create", pick(a, ["object_type", "object_id", "table_id", "body", "mentions", "parent_id"])),
};

export function workspaceTools(): ToolDef[] {
  return [wsFind, tasksList, taskGet, tasksSave, taskAction, taskComment];
}
