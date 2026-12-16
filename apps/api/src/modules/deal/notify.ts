import { sql, type SQL } from "drizzle-orm";
import { idToPath, type ActorRef } from "@soe/shared";
import type { Db, OutboxRow } from "@soe/db";
import type { Subscriber } from "../../core/outbox-dispatcher";
import { loadViewer, rowAudience, seesColumn, tableAudience, type Level, type Viewer } from "../datahub/access";
import { STRUCTURE_EVENT } from "../datahub/shared";
import type { DhColumn } from "../datahub/types";
import { userIdsOf } from "../datahub/user-values";
import { CELL_GROUP_MINUTES, historyOf, NOTIFICATION_TYPES, roleSetOfTable, type RowEvent } from "../notification/catalog";
import { defineNotification, describeActor } from "../notification/notify";
import { DEAL_SETTINGS } from "./tree-templates";
import { leadingOfRows } from "./due";
import { roleTable } from "./forecast";

/**
 * Notifications of Quản lý Deal added in v1.2 (design module6 3.2). They listen to outbox events and go through `defineNotification` (the door drops the
 * person who did it, a switched-off type, and checks the rest). Bodies name the deal, the table, the columns or the month: never a cell value, money or com.
 * Columns are found by role.
 */

/** A write by the system: no actor (worker, backfill) or the worker's context. */
const bySystem = (ev: OutboxRow): boolean => {
  const a = ev.actor as ActorRef | null;
  return !a || a.via === "worker";
};

/**
 * Remembered for a minute, like `roleSetOfTable`: the lookups below run for every row event of a Deals or commission policy table, most of which change
 * nothing watched. Every entry is keyed by its table first: a structure change of that table (a column added, renamed, given or stripped of a role, layer
 * changed, owner changed: `datahub.structure.changed`, which `setTemplateColumnRole` and the backfills emit too) drops the table's entries through
 * `dealNotifyCacheSubscriber`, in the worker that reads them.
 */
const TTL_MS = 60_000;
const caches: Map<string, { value: unknown; at: number }>[] = [];
function remembered<T>(load: (db: Db, tableId: string, ...args: string[]) => Promise<T>): (db: Db, tableId: string, ...args: string[]) => Promise<T> {
  const cache = new Map<string, { value: unknown; at: number }>();
  caches.push(cache);
  return async (db, tableId, ...args) => {
    const k = [tableId, ...args].join("\u0000");
    const hit = cache.get(k);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
    const value = await load(db, tableId, ...args);
    cache.set(k, { value, at: Date.now() });
    if (cache.size > 2000) cache.delete(cache.keys().next().value!);
    return value;
  };
}

/** Drops what is remembered about one table (every table: null). */
export function forgetDealNotifyTable(tableId: string | null): void {
  for (const c of caches) {
    if (tableId === null) c.clear();
    else for (const k of [...c.keys()]) if (k === tableId || k.startsWith(`${tableId}\u0000`)) c.delete(k);
  }
}

/** Tests only: forgets everything remembered (a test that changes columns straight in the database). */
export const resetDealNotifyCaches = (): void => forgetDealNotifyTable(null);

/** Worker: a structure change of a table drops its remembered columns, owner and Manager; one of a whole datahub (no table) drops everything. */
export const dealNotifyCacheSubscriber: Subscriber = {
  name: "deal.notify.cache",
  match: (event) => event === STRUCTURE_EVENT,
  handle: async (ev) => {
    forgetDealNotifyTable((ev.payload as { table_id?: string | null }).table_id ?? null);
  },
};

/** The Manager whose tree a template table belongs to (the master table of a tree template of that role set). */
const managerOfTable = remembered(async (db, tableId, roleSet) => {
  const [t] = (await db.execute(sql`SELECT manager_id FROM dh_templates WHERE /*scope:system*/ master_table_id = ${tableId}::uuid AND scope = 'tree' AND role_set = ${roleSet!} AND deleted_at IS NULL LIMIT 1`)).rows as { manager_id: string }[];
  return t?.manager_id ?? null;
});

/** The owner of the datahub of a table: sees every template column (`seesColumn`). */
const ownerOfTable = remembered(async (db, tableId) => {
  const [t] = (await db.execute(sql`SELECT d.owner_id FROM dh_tables t JOIN dh_datahubs d ON d.id = t.datahub_id WHERE /*scope:system*/ t.id = ${tableId}::uuid`)).rows as { owner_id: string }[];
  return t?.owner_id ?? null;
});

interface RoleColumn {
  key: string;
  name: string;
  role: string;
  layer: DhColumn["layer"];
  layerRef: string | null;
  layerRoles: string[] | null;
  config: { options?: { id: string; meaning?: string }[] } | null;
}
/** The live columns of a table that hold a role, with their template layer (who sees them). */
const roleColumnsOf = remembered(async (db, tableId) =>
  ((await db.execute(sql`SELECT key, name, role, config, layer, layer_ref, layer_roles FROM dh_columns WHERE /*scope:system*/ table_id = ${tableId}::uuid AND deleted_at IS NULL AND role IS NOT NULL`)).rows as Record<string, unknown>[]).map(
    (r): RoleColumn => ({ key: r.key as string, name: r.name as string, role: r.role as string, config: (r.config as RoleColumn["config"]) ?? null, layer: (r.layer as DhColumn["layer"]) ?? null, layerRef: (r.layer_ref as string | null) ?? null, layerRoles: (r.layer_roles as string[] | null) ?? null }),
  ),
);

/** The event says which column keys it changed (`columns`): nothing watched among them, nothing to read. An event without the list is read in full. */
const touches = (p: RowEvent, keys: string[]): boolean => !Array.isArray(p.columns) || p.columns.some((k) => keys.includes(k));

const nameOf = (data: Record<string, unknown> | undefined, key: string | undefined): string => (key && typeof data?.[key] === "string" && (data[key] as string).trim() ? (data[key] as string) : "(chưa đặt tên)");
const ddmmyyyy = (d: string): string => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

// ---- Deal bạn Leading bị người khác sửa ----------------------------------------------------------------------------------------------------------

/** The columns watched, by role. A move of Status to or from Won is the system's (only the payment commands set Won), so it is not told. */
const WATCHED = ["trang_thai", "ngay_du_kien_chot", "doanh_thu_du_kien"] as const;

interface LeadingCtx {
  deal: string;
  columns: string[];
  tableId: string;
  rowId: string;
  group: string;
  /** Outbox events folded into the notice: a retried event finds itself here and tells nobody twice. */
  events: string[];
}

interface LastNotice {
  /** The person already has a notice of this event about this row (a retried event, or its group): nothing more to send. */
  hasEvent: boolean;
  /** The newest notice about the row that may take this edit: inside the window, unread, by the same person through the same channel. */
  open: { group: string; columns: string[]; events: string[] } | null;
}

/**
 * Grouping (design module6 5.3): an UNREAD notice of a person about a deal is rewritten with the union of the columns when the same editor (same `actor_id`
 * and channel `via`) edits the deal again within `CELL_GROUP_MINUTES` of the group's FIRST notice (its `created_at`; a rewrite does not move it). The
 * notice's `data.group` is its recipient key, so the send lands on the same row (`mergeKey` makes the send rewrite it, the way the onboarding daily summary
 * does, and only the first notice of the group is pushed). Another editor, a notice already read, or the window passed: a new notice, so a notice never
 * credits one editor with the columns of another.
 * Retries: `data.events` lists the events folded in; a person whose notices about the row already hold this event is skipped, so a retried event never
 * rewrites (and marks unread) a notice the person read meanwhile, and the new group key of an event (`row:event`) never meets a notice of another event.
 */
async function lastNotices(db: Db, userIds: string[], rowId: string, evId: string, actor: { actorId: string | null; via: string | null }): Promise<Map<string, LastNotice>> {
  if (userIds.length === 0) return new Map();
  const r = (await db.execute(sql`SELECT user_id,
      bool_or(coalesce(data -> 'events' ? ${evId}::text, false) OR coalesce(data ->> 'group' = ${`${rowId}:${evId}`}, false)) AS has_event,
      (array_agg(data ORDER BY created_at DESC) FILTER (WHERE read_at IS NULL AND created_at > now() - make_interval(mins => ${CELL_GROUP_MINUTES}::int)
        AND actor_id IS NOT DISTINCT FROM ${actor.actorId}::uuid AND via IS NOT DISTINCT FROM ${actor.via}::text))[1] AS open
    FROM notifications WHERE /*scope:system*/ type = ${NOTIFICATION_TYPES.dealLeadingEdited} AND user_id = ANY(${`{${userIds.join(",")}}`}::uuid[]) AND data ->> 'row_id' = ${rowId}
    GROUP BY user_id`)).rows as { user_id: string; has_event: boolean; open: { group?: unknown; columns?: unknown; events?: unknown } | null }[];
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return new Map(r.map((x) => [x.user_id, { hasEvent: x.has_event, open: x.open && typeof x.open.group === "string" ? { group: x.open.group, columns: list(x.open.columns), events: list(x.open.events) } : null }]));
}

defineNotification({
  type: NOTIFICATION_TYPES.dealLeadingEdited,
  category: "deal",
  label: "Deal bạn Leading bị người khác sửa",
  description: "Người khác sửa Status, Ngày dự kiến chốt hoặc Doanh thu dự kiến của deal bạn là Leading (chỉ tên cột bạn xem được, không có giá trị; các lần sửa của cùng một người trong 10 phút gộp vào tin chưa đọc).",
  on: "datahub.row.updated",
  // One source for the type: the recipient key (`group`) decides whether a send makes a new notice or rewrites the unread one of the group.
  mergeKey: () => NOTIFICATION_TYPES.dealLeadingEdited,
  recipients: async (ev, { db }) => {
    const p = ev.payload as RowEvent;
    // Cheapest first: no query for a system write, one remembered lookup for a table that is not Deals, no history read when no watched column changed.
    if (bySystem(ev) || (await roleSetOfTable(db, p.table_id)) !== "deals") return [];
    const cols = await roleColumnsOf(db, p.table_id);
    const watched = cols.filter((c) => (WATCHED as readonly string[]).includes(c.role));
    if (watched.length === 0 || !touches(p, watched.map((c) => c.key))) return [];
    const status = cols.find((c) => c.role === "trang_thai");
    const won = new Set((status?.config?.options ?? []).filter((o) => o.meaning === "won").map((o) => o.id));
    const changes = (await historyOf(ev, db))
      .filter((h) => h.op === "update")
      .map((h) => ({
        rowId: h.row_id,
        columns: watched.filter((c) => h.changes.some((ch) => ch.field === c.key && !(c.role === "trang_thai" && (won.has(ch.old as string) || won.has(ch.new as string))))),
      }))
      .filter((x) => x.columns.length > 0);
    if (changes.length === 0) return [];
    const managerId = await managerOfTable(db, p.table_id, "deals");
    if (!managerId) return [];
    const leading = await leadingOfRows(db, managerId, p.table_id, changes.map((c) => c.rowId));
    const nameKey = cols.find((c) => c.role === "ten_cong_ty")?.key;
    const rows = (await db.execute(sql`SELECT id, data FROM dh_rows WHERE /*scope:system*/ id = ANY(${`{${changes.map((c) => c.rowId).join(",")}}`}::uuid[])`)).rows as { id: string; data: Record<string, unknown> }[];
    const data = new Map(rows.map((r) => [r.id, r.data]));
    // The editor as the notices store it (`actor_id`, `via` with the connection's name): a group takes only edits of the same person through the same channel.
    const actor = await describeActor(db, ev.actor as ActorRef | null);
    const owner = await ownerOfTable(db, p.table_id);
    const viewers = new Map<string, Promise<Viewer>>();
    // Each person is told only the columns they see (a `role` or `team` column of the template is not seen by every member): `seesColumn`, the rule of the grid.
    const visible = async (userId: string, cs: RoleColumn[]): Promise<string[]> => {
      if (!viewers.has(userId)) viewers.set(userId, loadViewer(db, userId));
      const who = { actorId: userId, level: (userId === owner ? "owner" : "view") as Level, viewer: await viewers.get(userId)!, guest: null };
      return cs.filter((c) => seesColumn(who, c)).map((c) => c.name);
    };
    const out: { userId: string; key: string; ctx: LeadingCtx }[] = [];
    for (const c of changes) {
      const lead = leading.get(c.rowId) ?? [];
      if (lead.length === 0) continue;
      const seeing = new Set(await rowAudience(db, p.table_id, [c.rowId]));
      const ids = lead.filter((id) => seeing.has(id));
      const last = await lastNotices(db, ids, c.rowId, ev.id, actor);
      for (const id of ids) {
        const prev = last.get(id);
        if (prev?.hasEvent) continue;
        const mine = await visible(id, c.columns);
        if (mine.length === 0) continue;
        const open = prev?.open ?? null;
        const group = open?.group ?? `${c.rowId}:${ev.id}`;
        const columns = open ? [...open.columns, ...mine.filter((n) => !open.columns.includes(n))] : mine;
        const events = [...(open?.events ?? []), ev.id];
        out.push({ userId: id, key: group, ctx: { deal: nameOf(data.get(c.rowId), nameKey), columns, tableId: p.table_id, rowId: c.rowId, group, events } });
      }
    }
    return out;
  },
  render: (ev, _r, by, c) => {
    const x = c as LeadingCtx;
    // An automation acts under its owner's name; say so (the door adds the channel only for an AI connection).
    const who = (ev.actor as ActorRef | null)?.via === "automation" ? `${by} (qua Automation)` : by;
    return {
      title: "Deal bạn Leading vừa được sửa",
      body: `${who} đã sửa ${x.columns.length === 1 ? "cột" : "các cột"} ${x.columns.map((n) => `"${n}"`).join(", ")} ở deal "${x.deal}".`,
      link: `/quan-ly-deal/${idToPath(x.tableId)}`,
      data: { row_id: x.rowId, table_id: x.tableId, columns: x.columns, group: x.group, events: x.events },
    };
  },
});

// ---- Kỳ bị khoá hoặc mở lại ------------------------------------------------------------------------------------------------------------------------

/**
 * YYYY-MM of a stored date or datetime cell by the rule of the period lock itself, so people are told about exactly what gets frozen: the first 10
 * characters of the stored value when it starts with a date (`inLock` in datahub/period-guard.ts, `dateStr` in deal/period.ts); null otherwise.
 * Known follow-up, for both places together: a datetime cell is stored in UTC, so one between 00:00 and 07:00 Vietnam time counts in the UTC date (the
 * day before in Vietnam), and on the first of a month in the month before.
 */
const monthOfCell = (key: string): SQL => sql`(CASE WHEN data ->> ${key}::text ~ ${"^\\d{4}-\\d{2}-\\d{2}"} THEN substr(data ->> ${key}::text, 1, 7) END)`;

interface PeriodEv {
  manager_id: string;
  month: string;
  op: "closed" | "reopened";
}

defineNotification({
  type: NOTIFICATION_TYPES.dealPeriodChanged,
  category: "deal",
  label: "Kỳ bị khoá hoặc mở lại",
  description: "Manager chốt hoặc mở lại kỳ của một tháng có deal của bạn (deal đóng trong tháng hoặc có đợt tiền về trong tháng).",
  on: "deal.period.changed",
  recipients: async (ev, { db }) => {
    const p = ev.payload as PeriodEv;
    const deals = await roleTable(db, p.manager_id, "deals");
    if (!deals) return [];
    const people = deals.keys("nguoi_tham_gia");
    if (people.length === 0) return [];
    const ids = new Set<string>();
    // The same two things the period lock freezes (datahub/period-guard.ts): a deal whose closing date (role `ngay_chot`) is in the month, and an
    // instalment whose money arrived (role `ngay_tien_ve`, the received date, not the due date) in the month, with the guard's month rule (`monthOfCell`).
    const kClose = deals.key("ngay_chot");
    if (kClose) {
      const r = (await db.execute(sql`SELECT id FROM dh_rows WHERE /*scope:system*/ table_id = ${deals.tableId}::uuid AND deleted_at IS NULL AND ${monthOfCell(kClose)} = ${p.month}`)).rows as { id: string }[];
      for (const x of r) ids.add(x.id);
    }
    const pay = await roleTable(db, p.manager_id, "payments");
    const kIn = pay?.key("ngay_tien_ve");
    const kDeal = pay?.key("deal");
    if (pay && kIn && kDeal) {
      const r = (await db.execute(sql`SELECT DISTINCT data -> ${kDeal}::text ->> 0 AS deal_id FROM dh_rows WHERE /*scope:system*/ table_id = ${pay.tableId}::uuid AND deleted_at IS NULL AND ${monthOfCell(kIn)} = ${p.month}`)).rows as { deal_id: string | null }[];
      for (const x of r) if (x.deal_id) ids.add(x.deal_id);
    }
    if (ids.size === 0) return [];
    const rows = (await db.execute(sql`SELECT data FROM dh_rows WHERE /*scope:system*/ table_id = ${deals.tableId}::uuid AND deleted_at IS NULL AND id = ANY(${`{${[...ids].join(",")}}`}::uuid[])`)).rows as { data: Record<string, unknown> }[];
    const who = new Set<string>();
    for (const r of rows) for (const k of people) for (const id of userIdsOf(r.data[k])) who.add(id);
    return [...who].map((userId) => ({ userId, ctx: { tableId: deals.tableId } }));
  },
  render: (ev, _r, _by, c) => {
    const p = ev.payload as PeriodEv;
    const mm = `${p.month.slice(5, 7)}/${p.month.slice(0, 4)}`;
    const closed = p.op === "closed";
    return {
      title: closed ? `Kỳ tháng ${mm} đã chốt` : `Kỳ tháng ${mm} được mở lại`,
      body: closed
        ? `Manager đã chốt kỳ tháng ${mm}. Đợt tiền về và deal đóng trong tháng này không sửa được nữa.`
        : `Manager đã mở lại kỳ tháng ${mm}. Số liệu của tháng này có thể được sửa lại.`,
      link: `/quan-ly-deal/${idToPath((c as { tableId: string }).tableId)}`,
      data: { month: p.month, op: p.op, table_id: (c as { tableId: string }).tableId },
    };
  },
});

// ---- Chính sách com có phiên bản mới ----------------------------------------------------------------------------------------------------------------

interface PolicyCtx {
  tableId: string;
  table: string;
  date: string;
}

defineNotification({
  type: NOTIFICATION_TYPES.commissionPolicyVersion,
  category: "deal",
  label: "Chính sách com có phiên bản mới",
  description: "Bảng chính sách com của cây có thêm một ngày hiệu lực mới (không có tỉ lệ trong tin).",
  on: ["datahub.row.created", "datahub.row.updated"],
  // One per person per (table, date), whatever the number of rows or edits that bring that date.
  sourceKey: (ev) => `commission.policy.version:${(ev.payload as RowEvent).table_id}`,
  recipients: async (ev, { db }) => {
    const p = ev.payload as RowEvent;
    // Cheapest first, as for the Leading type: no history read when the event did not touch the date column.
    if (bySystem(ev) || (await roleSetOfTable(db, p.table_id)) !== "com_policy") return [];
    const col = (await roleColumnsOf(db, p.table_id)).find((c) => c.role === "hieu_luc_tu");
    if (!col || !touches(p, [col.key])) return [];
    const dates = new Set<string>();
    for (const h of await historyOf(ev, db)) {
      const ch = h.changes.find((c) => c.field === col.key);
      if (typeof ch?.new === "string" && /^\d{4}-\d{2}-\d{2}/.test(ch.new)) dates.add(ch.new.slice(0, 10));
    }
    // New for the table: no other live row that existed before this write holds that date.
    const fresh: string[] = [];
    for (const d of dates) {
      const other = await db.execute(sql`SELECT 1 FROM dh_rows WHERE /*scope:system*/ table_id = ${p.table_id}::uuid AND deleted_at IS NULL AND NOT (id = ANY(${`{${p.row_ids.join(",")}}`}::uuid[]))
        AND created_at < ${ev.createdAt.toISOString()}::timestamptz AND substr(data ->> ${col.key}::text, 1, 10) = ${d} LIMIT 1`);
      if (!other.rows[0]) fresh.push(d);
    }
    if (fresh.length === 0) return [];
    const managerId = await managerOfTable(db, p.table_id, "com_policy");
    if (!managerId) return [];
    const members = (await db.execute(sql`SELECT u.id FROM users u WHERE u.kind = 'person' AND u.status = 'active'
      AND (u.id = ${managerId}::uuid OR EXISTS (SELECT 1 FROM org_memberships m WHERE m.user_id = u.id AND m.manager_id = ${managerId}::uuid AND m.valid_to IS NULL))`)).rows as { id: string }[];
    const seeing = new Set(await tableAudience(db, p.table_id));
    const [t] = (await db.execute(sql`SELECT name FROM dh_tables WHERE /*scope:system*/ id = ${p.table_id}::uuid`)).rows as { name: string }[];
    return members.filter((m) => seeing.has(m.id)).flatMap((m) => fresh.map((date) => ({ userId: m.id, key: date, ctx: { tableId: p.table_id, table: t?.name ?? "", date } satisfies PolicyCtx })));
  },
  render: (_ev, _r, _by, c) => {
    const x = c as PolicyCtx;
    return {
      title: "Chính sách com có phiên bản mới",
      body: `Có chính sách com mới hiệu lực từ ${ddmmyyyy(x.date)} (bảng "${x.table}"). Mở bảng để xem chi tiết.`,
      link: `/quan-ly-deal/${idToPath(x.tableId)}`,
      data: { table_id: x.tableId, date: x.date },
    };
  },
});

// ---- Template Quản lý Deal thay đổi ----------------------------------------------------------------------------------------------------------------

interface TemplateEv {
  template_id: string;
  template_name: string;
  manager_id: string;
  scope: "tree" | "team";
  change: string;
  column: string | null;
  actor: string;
}

const CHANGE_TEXT: Record<string, (column: string | null) => string> = {
  created: () => "tạo template",
  updated: () => "sửa tên hoặc quyền của template",
  archived: () => "lưu trữ template",
  restored: () => "khôi phục template",
  column_created: (c) => `thêm cột "${c}" vào template`,
  column_updated: (c) => `sửa cột "${c}" của template`,
  column_type_changed: (c) => `đổi kiểu cột "${c}" của template`,
  column_deleted: (c) => `bỏ cột "${c}" của template`,
  column_restored: (c) => `khôi phục cột "${c}" của template`,
  column_role_set: (c) => `đổi vai trò cột "${c}" của template`,
};

defineNotification({
  type: NOTIFICATION_TYPES.dealTemplateChanged,
  category: "deal",
  label: "Template Quản lý Deal thay đổi",
  description: "Người khác sửa một bảng template của cây bạn quản lý (Deals, Đợt thanh toán, Chính sách com...), hoặc Admin sửa bộ template mặc định của Quản lý Deal.",
  on: ["datahub.template.changed", "system.setting.changed"],
  recipients: async (ev, { db }) => {
    if (ev.event === "system.setting.changed") {
      if ((ev.payload as { key: string }).key !== DEAL_SETTINGS.defaultTemplates.key || bySystem(ev)) return [];
      const r = (await db.execute(sql`SELECT id FROM users WHERE kind = 'person' AND status = 'active' AND 'manager' = ANY(roles)`)).rows as { id: string }[];
      return r.map((x) => x.id);
    }
    const p = ev.payload as TemplateEv;
    // A tree template changed by someone else than its Manager (a Leader's team column); the Manager's own edits tell nobody.
    if (p.scope !== "tree" || p.actor === p.manager_id || bySystem(ev)) return [];
    return [p.manager_id];
  },
  render: (ev, _r, by) => {
    if (ev.event === "system.setting.changed")
      return { title: "Bộ template mặc định của Quản lý Deal đã đổi", body: `${by} đã sửa bộ template mặc định của Quản lý Deal. Cây tạo sau dùng bộ mới. Bảng có trong bộ mà cây đang chạy chưa có sẽ được thêm vào cây đó; bảng cây đã có không đổi.`, link: "/quan-ly-deal/template", data: { key: DEAL_SETTINGS.defaultTemplates.key } };
    const p = ev.payload as TemplateEv;
    return {
      title: "Template của cây vừa được sửa",
      body: `${by} đã ${(CHANGE_TEXT[p.change] ?? (() => "sửa template"))(p.column)} "${p.template_name}".`,
      link: "/quan-ly-deal/template",
      data: { template_id: p.template_id, change: p.change },
    };
  },
});
