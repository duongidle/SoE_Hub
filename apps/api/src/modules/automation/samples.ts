import { sql } from "drizzle-orm";
import { AutomationSettingsSchema, idToPath, type Flow } from "@soe/shared";
import { automations, automationVersions, newId, type Db } from "@soe/db";
import { DEFAULT_RULES, rulesOf, samplesMarkerKey, type DueRule, type Milestone, type Who } from "../deal/due";
import { roleTable, type RoleTable } from "../deal/forecast";
import { addDays, GROUP_OVER, readSetting, whenText, writeSetting } from "../notification/due-engine";

/**
 * The sample automations of a tree (design module13 9). Made once per tree, when it has a Deals table: two ON (they replace the two due-date rules of `deal/due.ts`, same
 * milestones and recipients as the Manager set them) and the rest OFF (drafts the Manager fills in, then publishes). `samplesOf` tells `deal/due.ts` which rules are taken over.
 */
export const SAMPLE_KEYS = ["expected_close", "payment_due", "no_com_split", "won_handover", "deal_closed", "status_webhook", "money_in", "period_close"] as const;
export type SampleKey = (typeof SAMPLE_KEYS)[number];
const markerKey = samplesMarkerKey;
/** The hour the old rules sent at (the 08:30 job). */
const SEND_AT = "08:30";

interface Marker {
  made_at: string;
  ids: Partial<Record<SampleKey, string>>;
}

type Node = Flow["nodes"][number];
const node = (id: string, type: string, config: Record<string, unknown>, label?: string): Node => ({ id, type, label: label ?? "", config }) as Node;
type Handle = "body" | "true" | "false" | "done" | null;
const edge = (source: string, target: string, handle: Handle = null) => ({ source, target, handle });

interface Tree {
  managerId: string;
  deals: RoleTable;
  pay: RoleTable | null;
}

/** One milestone of an old rule as the offset of the trigger. */
const offsetOf = (m: Milestone) => ({ direction: m.kind === "before" ? ("before" as const) : ("after" as const), amount: m.kind === "on" ? 0 : m.days, unit: "day" as const });

function recipientsOf(who: Who[], managerId: string, rowVar: string) {
  const out: Record<string, unknown>[] = [];
  for (const w of who) {
    if (w === "leading") out.push({ kind: "deal_leading", row_id: rowVar });
    else if (w === "participants") out.push({ kind: "deal_participants", row_id: rowVar });
    else if (w === "leader") out.push({ kind: "deal_leader", row_id: rowVar });
    else out.push({ kind: "user", user_id: managerId });
  }
  return out;
}

/** The flow of a reminder: trigger on the date column with every milestone of the rule, then one message per milestone (a chain of conditions on `offset_index`). */
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
function reminderFlow(o: { tableId: string; column: string; condition: unknown; milestones: Milestone[]; managerId: string; dealVar: string; what: string; verb: string; link: string; noun: string; triggerName: string; action?: { object_type: "deal_payment"; object_id: string } }): Flow {
  const ms = o.milestones;
  const [first, ...rest] = ms;
  const nodes: Node[] = [node("t1", "trigger.date_offset", { table_id: o.tableId, column: o.column, ...offsetOf(first!), at_time: SEND_AT, more: rest.map(offsetOf), condition: o.condition }, o.triggerName)];
  const edges: Flow["edges"] = [];
  const message = (m: Milestone, i: number): Node =>
    node(`n${i}`, "notify.send", {
      recipients: recipientsOf(m.to, o.managerId, o.dealVar),
      title: `${o.what} "{t1.deal_name}" ${m.kind === "after" ? `${o.verb} ${whenText(m)}` : `${whenText(m)} ${o.verb}`}`,
      body: `${o.what} "{t1.deal_name}" ${o.verb} ngày {t1.date_vn} (${whenText(m)}).`,
      link: o.link,
      // As the old rule: only an instalment is something to do ("Cần xử lý", settled when its money is confirmed); over `GROUP_OVER` rows to one person in a tick, one notice with the count.
      mandatory: true, // like the old rule (`deal.due`): the Manager's reminder cannot be switched off by the people it names
      ...(o.action ? { action: o.action } : {}),
      group: { over: GROUP_OVER, title: `{count} ${o.noun} ${o.verb} ${whenText(m)}`, body: `Bạn có {count} ${o.noun} ${o.verb} ${whenText(m)}. Mở danh sách để xem.` },
    }, `Nhắc ${whenText(m)}`);
  let prev: { id: string; handle: Handle } = { id: "t1", handle: null };
  ms.forEach((m, i) => {
    const last = i === ms.length - 1;
    if (!last) {
      const c = node(`c${i}`, "logic.condition", { condition: { mode: "rules", match: "all", rules: [{ left: "{t1.offset_index}", op: "eq", right: String(i) }] } }, `${m.kind === "on" ? "Đúng ngày" : cap(whenText(m))}?`);
      nodes.push(c, message(m, i));
      edges.push(edge(prev.id, c.id, prev.handle), edge(c.id, `n${i}`, "true"));
      prev = { id: c.id, handle: "false" };
    } else {
      nodes.push(message(m, i));
      edges.push(edge(prev.id, `n${i}`, prev.handle));
    }
  });
  return { nodes, edges } as Flow;
}

interface Sample {
  key: SampleKey;
  name: string;
  description: string;
  on: boolean;
  build(t: Tree, rules: DueRule[], openNames: string[]): Flow | null;
}

const SAMPLES: Sample[] = [
  {
    key: "expected_close",
    name: "Nhắc ngày dự kiến chốt",
    description: "Thay quy tắc nhắc ngày dự kiến chốt của Quản lý Deal: cùng lần nhắc và người nhận đang cài. Sửa lần nhắc, người nhận, chữ ở đây.",
    on: true,
    build: (t, rules, open) => {
      const rule = rules.find((r) => r.key === "deal_expected_close") ?? DEFAULT_RULES[0]!;
      const date = t.deals.key("ngay_du_kien_chot");
      const status = t.deals.key("trang_thai");
      if (!date || rule.milestones.length === 0) return null;
      return reminderFlow({
        tableId: t.deals.tableId, column: date, managerId: t.managerId, milestones: rule.milestones, dealVar: "{t1.deal_id}", what: "Deal", noun: "deal", triggerName: "Theo ngày dự kiến chốt", verb: "dự kiến chốt",
        link: `/quan-ly-deal/${idToPath(t.deals.tableId)}`,
        condition: status && open.length ? { mode: "rules", match: "all", rules: [{ left: `{t1.row.${status}}`, op: "in", right: open.join(",") }] } : undefined,
      });
    },
  },
  {
    key: "payment_due",
    name: "Nhắc đợt thanh toán",
    description: "Thay quy tắc nhắc đợt thanh toán của Quản lý Deal: cùng lần nhắc và người nhận đang cài. Chỉ nhắc đợt chưa có ngày tiền về.",
    on: true,
    build: (t, rules) => {
      const rule = rules.find((r) => r.key === "payment_due") ?? DEFAULT_RULES[1]!;
      const due = t.pay?.key("han");
      const paid = t.pay?.key("ngay_tien_ve");
      if (!t.pay || !due || rule.milestones.length === 0) return null;
      return reminderFlow({
        tableId: t.pay.tableId, column: due, managerId: t.managerId, milestones: rule.milestones, dealVar: "{t1.deal_id}", what: "Đợt thanh toán của deal", noun: "đợt thanh toán", triggerName: "Theo ngày đến hạn thanh toán", verb: "đến hạn", action: { object_type: "deal_payment", object_id: "{t1.row_id}" },
        link: `/quan-ly-deal/${idToPath(t.deals.tableId)}`,
        condition: paid ? { mode: "rules", match: "all", rules: [{ left: `{t1.row.${paid}}`, op: "empty" }] } : undefined,
      });
    },
  },
  {
    key: "no_com_split",
    name: "Deal mới chưa chia com sau 1 ngày: nhắc Manager",
    description: "Mẫu tắt sẵn. Chọn cột cho biết deal đã chia com chưa rồi bật.",
    on: false,
    build: (t) => {
      const start = t.deals.key("ngay_bat_dau");
      return {
        nodes: [
          node("t1", "trigger.date_offset", { table_id: t.deals.tableId, column: start ?? "", direction: "after", amount: 1, unit: "day", at_time: "09:00", more: [], condition: { mode: "rules", match: "all", rules: [{ left: "", op: "empty" }] } }, "Sau ngày bắt đầu 1 ngày"),
          node("n1", "notify.send", { recipients: [{ kind: "user", user_id: t.managerId }], title: 'Deal "{t1.deal_name}" chưa chia com', body: 'Deal "{t1.deal_name}" bắt đầu ngày {t1.row.' + (start ?? "") + '} và chưa chia com.', link: `/quan-ly-deal/${idToPath(t.deals.tableId)}` }),
        ],
        edges: [edge("t1", "n1")],
      } as Flow;
    },
  },
  {
    key: "won_handover",
    name: "Deal Won: áp mẫu \"Bàn giao sau Won\"",
    description: "Mẫu tắt sẵn. Chọn mẫu list \"Bàn giao sau Won\" rồi bật.",
    on: false,
    build: (t) =>
      ({
        nodes: [node("t1", "trigger.deal.status_changed", { to: ["won"], from: [] }), node("a1", "task.apply_template", { template_id: "", row_table_id: t.deals.tableId, row_id: "{t1.deal_id}" }, 'Áp mẫu "Bàn giao sau Won"')],
        edges: [edge("t1", "a1")],
      }) as Flow,
  },
  {
    key: "deal_closed",
    name: "Deal đóng: đóng việc đang mở, báo Leader",
    description: "Mẫu tắt sẵn. Deal thua, loại, huỷ: các việc đang mở của deal được huỷ (lý do \"Deal đã đóng.\") và Leader được báo.",
    on: false,
    build: (t) =>
      ({
        nodes: [
          node("t1", "trigger.deal.status_changed", { to: ["lost", "disqualified", "cancelled"], from: [] }),
          node("o1", "operation.call", { operation: "workspace.row.tasks", input: { table_id: t.deals.tableId, row_id: "{t1.deal_id}", status: "open" } }, "Lấy việc đang mở của deal"),
          node("l1", "logic.loop", { source: "list", list: "{o1.result.items}" }),
          node("s1", "task.set_status", { task_id: "{l1.item.id}", status: "cancelled", reason: "Deal đã đóng." }),
          node("n1", "notify.send", { recipients: [{ kind: "deal_leader", row_id: "{t1.deal_id}" }], title: 'Deal "{t1.deal_name}" đã đóng', body: 'Deal "{t1.deal_name}" chuyển sang {t1.status_name}; các việc đang mở đã đóng.', link: `/quan-ly-deal/${idToPath(t.deals.tableId)}` }),
        ],
        edges: [edge("t1", "o1"), edge("o1", "l1"), edge("l1", "s1", "body"), edge("l1", "n1", "done")],
      }) as Flow,
  },
  {
    key: "status_webhook",
    name: "Trạng thái deal đổi: gọi địa chỉ ngoài",
    description: "Mẫu tắt sẵn. Điền địa chỉ nhận rồi bật.",
    on: false,
    build: () =>
      ({
        nodes: [
          node("t1", "trigger.deal.status_changed", { to: [], from: [] }),
          node("h1", "http.request", { method: "POST", url: "", headers: [], query: [], body_mode: "json", body: { deal_id: "{t1.deal_id}", status: "{t1.status}", status_name: "{t1.status_name}", previous_status: "{t1.previous_status}" }, sign_hmac: false }, "Gọi địa chỉ ngoài"),
        ],
        edges: [edge("t1", "h1")],
      }) as Flow,
  },
  {
    key: "money_in",
    name: "Tiền về từ webhook: ghép và xác nhận",
    description: "Mẫu tắt sẵn. Hệ thống ngân hàng gọi vào; đúng một đợt khớp mạnh thì xác nhận, không thì tạo việc cho Manager. Chọn list cho việc rồi bật.",
    on: false,
    build: (t) =>
      ({
        nodes: [
          node("t1", "trigger.webhook", { sync: false, sample: { amount: 55000000, content: "thanh toan hop dong", payer_name: "Công ty A", received_on: "2026-01-15" } }),
          node("m1", "payment.match", { amount: "{t1.body.amount}", reference: "{t1.body.content}", payer_name: "{t1.body.payer_name}", received_on: "{t1.body.received_on}" }, "Ghép tiền về"),
          node("c1", "logic.condition", { condition: { mode: "rules", match: "all", rules: [{ left: "{m1.strong_payment_id}", op: "not_empty" }] } }, "Đúng một đợt khớp mạnh?"),
          node("p1", "payment.confirm", { payment_id: "{m1.strong_payment_id}", amount: "{t1.body.amount}", received_on: "{t1.body.received_on}", payer_name: "{t1.body.payer_name}" }),
          node("k1", "task.create", { list_id: "", title: "Ghép tay khoản tiền về {t1.body.amount} ({t1.body.payer_name})", assignee_id: t.managerId }, "Việc cho Manager"),
        ],
        edges: [edge("t1", "m1"), edge("m1", "c1"), edge("c1", "p1", "true"), edge("c1", "k1", "false")],
      }) as Flow,
  },
  {
    key: "period_close",
    name: "Nhắc chốt kỳ",
    description: "Mẫu tắt sẵn. Mỗi tháng vào ngày đã chọn, nhắc Manager rà soát và chốt kỳ.",
    on: false,
    build: (t) =>
      ({
        nodes: [
          node("t1", "trigger.schedule", { frequency: "monthly", minute: 0, time: "09:00", day_of_month: 3 }),
          node("n1", "notify.send", { recipients: [{ kind: "user", user_id: t.managerId }], title: "Đến lúc rà soát và chốt kỳ", body: "Mở Quản lý Deal, rà soát kỳ vừa qua rồi chốt.", link: `/quan-ly-deal/${idToPath(t.deals.tableId)}` }),
        ],
        edges: [edge("t1", "n1")],
      }) as Flow,
  },
];

/** Names of the sample automations a tree gets (the list tags them "Mẫu của cây"). */
export const SAMPLE_NAMES: string[] = SAMPLES.map((s) => s.name);
const lastRunKey = (managerId: string): string => `deal.due_rules.last_run:${managerId}`;

/** From when an ON sample counts moments: the days the old rules have not covered yet (the day after their last run), so a switch-over loses and doubles nothing. */
async function coverFrom(db: Db, managerId: string, now: Date): Promise<Date> {
  const last = await readSetting<string>(db, lastRunKey(managerId));
  if (!last) return new Date(now.getTime() - 24 * 3600_000);
  const from = new Date(`${addDays(last, 1)}T00:00:00+07:00`);
  return from < now ? from : now;
}

/**
 * Makes the sample automations of one tree, once (marker in `system_settings`). Returns how many were made (0 when the tree has no Deals table, or has them already).
 * The two ON ones are published and running; the rest are drafts. Idempotent and safe to run in a loop.
 */
export async function ensureTreeSamples(db: Db, managerId: string, now = new Date()): Promise<number> {
  if (await readSetting<Marker>(db, markerKey(managerId))) return 0;
  const deals = await roleTable(db, managerId, "deals");
  if (!deals) return 0;
  const pay = await roleTable(db, managerId, "payments");
  const tree: Tree = { managerId, deals, pay };
  const rules = await rulesOf(db, managerId);
  const status = deals.options("trang_thai");
  const open = [...status.values()].filter((o) => !o.meaning || o.meaning === "open").map((o) => o.name);
  const from = await coverFrom(db, managerId, now);
  const ids: Marker["ids"] = {};
  await db.transaction(async (tx) => {
    for (const s of SAMPLES) {
      const flow = s.build(tree, rules, open);
      if (!flow) continue;
      const id = newId();
      const settings = AutomationSettingsSchema.parse({ rerun_same_record: true });
      let versionId: string | null = null;
      if (s.on) {
        versionId = newId();
        await tx.insert(automations).values({ id, kind: "tree", ownerUserId: null, treeManagerId: managerId, name: s.name, description: s.description, status: "draft", settings, draft: flow, draftEtag: newId(), createdBy: managerId, updatedBy: managerId });
        await tx.insert(automationVersions).values({ id: versionId, automationId: id, version: 1, flow, publishedBy: managerId });
        await tx.execute(sql`UPDATE automations SET /*scope:system*/ status = 'active', published_version_id = ${versionId}::uuid, updated_at = ${from.toISOString()}::timestamptz WHERE id = ${id}::uuid`);
      } else {
        await tx.insert(automations).values({ id, kind: "tree", ownerUserId: null, treeManagerId: managerId, name: s.name, description: s.description, status: "draft", settings, draft: flow, draftEtag: newId(), createdBy: managerId, updatedBy: managerId });
      }
      ids[s.key] = id;
    }
  });
  await writeSetting(db, markerKey(managerId), { made_at: now.toISOString(), ids } satisfies Marker);
  return Object.keys(ids).length;
}

/** Every Manager with a Deals table and no samples yet (the loop of the worker). */
export async function ensureTreeSamplesForAllTrees(db: Db, only?: string): Promise<number> {
  const r = await db.execute(sql`SELECT DISTINCT manager_id FROM dh_templates WHERE /*scope:system*/ role_set = 'deals' AND scope = 'tree' AND deleted_at IS NULL AND master_table_id IS NOT NULL ${only ? sql`AND manager_id = ${only}::uuid` : sql``}`);
  let n = 0;
  for (const x of r.rows as { manager_id: string }[]) n += await ensureTreeSamples(db, x.manager_id);
  return n;
}
