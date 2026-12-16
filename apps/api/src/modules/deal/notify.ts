import { sql, type SQL } from "drizzle-orm";
import { idToPath, type ActorRef } from "@soe/shared";
import type { Db, OutboxRow } from "@soe/db";
import { rowAudience, tableAudience } from "../datahub/access";
import { userIdsOf } from "../datahub/user-values";
import { CELL_GROUP_MINUTES, historyOf, NOTIFICATION_TYPES, roleSetOfTable, type RowEvent } from "../notification/catalog";
import { defineNotification } from "../notification/notify";
import { DEAL_SETTINGS } from "./tree-templates";
import { dateOfCell, leadingOfRows } from "./due";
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
 * nothing watched. A column renamed or a role moved shows in the notices within that minute.
 */
const TTL_MS = 60_000;
function remembered<T>(load: (db: Db, ...args: string[]) => Promise<T>): (db: Db, ...args: string[]) => Promise<T> {
  const cache = new Map<string, { value: T; at: number }>();
  return async (db, ...args) => {
    const k = args.join("\u0000");
    const hit = cache.get(k);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    const value = await load(db, ...args);
    cache.set(k, { value, at: Date.now() });
    return value;
  };
}

/** The Manager whose tree a template table belongs to (the master table of a tree template of that role set). */
const managerOfTable = remembered(async (db, tableId, roleSet) => {
  const [t] = (await db.execute(sql`SELECT manager_id FROM dh_templates WHERE /*scope:system*/ master_table_id = ${tableId}::uuid AND scope = 'tree' AND role_set = ${roleSet} AND deleted_at IS NULL LIMIT 1`)).rows as { manager_id: string }[];
  return t?.manager_id ?? null;
});

interface RoleColumn {
  key: string;
  name: string;
  role: string;
  config: { options?: { id: string; meaning?: string }[] } | null;
}
/** The live columns of a table that hold a role. */
const roleColumnsOf = remembered(async (db, tableId) => (await db.execute(sql`SELECT key, name, role, config FROM dh_columns WHERE /*scope:system*/ table_id = ${tableId}::uuid AND deleted_at IS NULL AND role IS NOT NULL`)).rows as unknown as RoleColumn[]);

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
}

/**
 * Grouping (design module6 5.3): within `CELL_GROUP_MINUTES` of a person's last notice about the same deal, an UNREAD notice is rewritten with the union of
 * the columns (its `data.group` is its recipient key, so the send lands on the same row; `mergeKey` makes the send rewrite it, the way the onboarding daily
 * summary does). A notice already read is left as it is and a new one is sent.
 */
async function lastNotices(db: Db, userIds: string[], rowId: string): Promise<Map<string, { unread: boolean; group: string | null; columns: string[] }>> {
  if (userIds.length === 0) return new Map();
  const r = (await db.execute(sql`SELECT DISTINCT ON (user_id) user_id, read_at IS NULL AS unread, data FROM notifications WHERE /*scope:system*/ type = ${NOTIFICATION_TYPES.dealLeadingEdited}
    AND user_id = ANY(${`{${userIds.join(",")}}`}::uuid[]) AND data->>'row_id' = ${rowId} AND created_at > now() - make_interval(mins => ${CELL_GROUP_MINUTES}::int)
    ORDER BY user_id, created_at DESC`)).rows as { user_id: string; unread: boolean; data: { group?: string; columns?: string[] } }[];
  return new Map(r.map((x) => [x.user_id, { unread: x.unread, group: typeof x.data?.group === "string" ? x.data.group : null, columns: Array.isArray(x.data?.columns) ? x.data.columns : [] }]));
}

defineNotification({
  type: NOTIFICATION_TYPES.dealLeadingEdited,
  category: "deal",
  label: "Deal bạn Leading bị người khác sửa",
  description: "Người khác sửa Status, Ngày dự kiến chốt hoặc Doanh thu dự kiến của deal bạn là Leading (chỉ tên cột, không có giá trị; các lần sửa trong 10 phút gộp vào tin chưa đọc).",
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
        columns: watched.filter((c) => h.changes.some((ch) => ch.field === c.key && !(c.role === "trang_thai" && (won.has(ch.old as string) || won.has(ch.new as string))))).map((c) => c.name),
      }))
      .filter((x) => x.columns.length > 0);
    if (changes.length === 0) return [];
    const managerId = await managerOfTable(db, p.table_id, "deals");
    if (!managerId) return [];
    const leading = await leadingOfRows(db, managerId, p.table_id, changes.map((c) => c.rowId));
    const nameKey = cols.find((c) => c.role === "ten_cong_ty")?.key;
    const rows = (await db.execute(sql`SELECT id, data FROM dh_rows WHERE /*scope:system*/ id = ANY(${`{${changes.map((c) => c.rowId).join(",")}}`}::uuid[])`)).rows as { id: string; data: Record<string, unknown> }[];
    const data = new Map(rows.map((r) => [r.id, r.data]));
    const out: { userId: string; key: string; ctx: LeadingCtx }[] = [];
    for (const c of changes) {
      const lead = leading.get(c.rowId) ?? [];
      if (lead.length === 0) continue;
      const seeing = new Set(await rowAudience(db, p.table_id, [c.rowId]));
      const ids = lead.filter((id) => seeing.has(id));
      const last = await lastNotices(db, ids, c.rowId);
      for (const id of ids) {
        const prev = last.get(id);
        const rewrite = prev?.unread && prev.group ? prev : null;
        const group = rewrite?.group ?? `${c.rowId}:${ev.id}`;
        const columns = rewrite ? [...rewrite.columns, ...c.columns.filter((n) => !rewrite.columns.includes(n))] : c.columns;
        out.push({ userId: id, key: group, ctx: { deal: nameOf(data.get(c.rowId), nameKey), columns, tableId: p.table_id, rowId: c.rowId, group } });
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
      data: { row_id: x.rowId, table_id: x.tableId, columns: x.columns, group: x.group },
    };
  },
});

// ---- Kỳ bị khoá hoặc mở lại ------------------------------------------------------------------------------------------------------------------------

/** YYYY-MM of a stored date or datetime cell, read as a Vietnam date (`dateOfCell`); null for a cell that holds no date. */
const monthOfCell = (key: string): SQL => sql`(CASE WHEN data ->> ${key}::text ~ ${"^\\d{4}-\\d{2}-\\d{2}"} THEN to_char(${dateOfCell(key)}, 'YYYY-MM') END)`;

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
    // instalment whose money arrived (role `ngay_tien_ve`, the received date, not the due date) in the month. Dates are read as Vietnam dates (the guard
    // reads the first 10 characters of the stored value: the same for a date cell, the UTC date for a datetime cell).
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
