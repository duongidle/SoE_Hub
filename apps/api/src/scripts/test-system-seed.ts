import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import { DH_BATCH_MAX } from "@soe/shared";
import { dhUserLimits, users } from "@soe/db";
import type { Actor } from "@soe/shared";
import { hashPassword } from "../auth/password";
import { createContainer, type Container } from "../bootstrap";
import { dispatchOutboxOnce } from "../core/outbox-dispatcher";
import { defaultSubscribers } from "../core/subscribers";
import { ensureAllTrees } from "../modules/deal/tree-templates";
import { addIndexMonths } from "../modules/deal/index-months";
import { snapshotTree } from "../modules/deal/forecast";
import { processPendingColumns, processPendingMerges, processPendingRefills } from "../modules/datahub";
import pg from "pg";
import { columnTx, nextChangeSeq } from "../modules/datahub/change-queue";
import { recordChanges } from "../modules/datahub/partial";
import { resetTestSystem } from "./test-system-reset";
import { SEED_DIR_DEFAULT, addDays, loadSeedFile, monthEnd, monthOf, nextMonth, planDeals, readWorkbook, type DealPlan, type PeopleFile, type PersonCfg, type PolicyCfg, type PolicyRow, type Vocab } from "./test-system-gen";

/**
 * Hệ thống test cho team (design/du-lieu-he-thong-test.md, phần A: tài khoản, deal, com, thanh toán, chốt kỳ, snapshot).
 *   pnpm --filter @soe/api test-system:seed --reset        sao lưu trước rồi: làm sạch DB dev, tạo 5 tài khoản, dựng cây Deal, seed deal 01/2024 - hôm nay
 *   pnpm --filter @soe/api test-system:seed --plan-only    chỉ sinh kế hoạch và in thống kê (không đụng DB)
 *   tuỳ chọn: --target N (số deal, mặc định 5300), --seed N, --seed-dir <thư mục>, --months-limit N (chỉ chạy N tháng đầu, để thử)
 * Mọi con số tự tính (com, doanh thu, Won, rollup, Index) đi qua lệnh của hệ thống (datahub.row.batch, payment.schedule, payment.confirm,
 * period.close, snapshot) và worker tính lại: không có SQL chèn số. Chạy theo thứ tự thời gian từng tháng nên snapshot và chốt kỳ phản ánh
 * đúng trạng thái của tháng đó. Dữ liệu ngoài repo (../SoE_hub_seed/: people.json, policy.json, vocab.json) và file Excel thật trong examples/ đọc lúc chạy.
 */
const arg = (n: string): string | undefined => { const i = process.argv.indexOf("--" + n); return i >= 0 ? process.argv[i + 1] : undefined; };
const has = (n: string): boolean => process.argv.includes("--" + n);
const repoParent = fileURLToPath(new URL("../../../../../", import.meta.url));
const SEED_DIR = (arg("seed-dir") ?? process.env.TEST_SYSTEM_SEED_DIR ?? SEED_DIR_DEFAULT).replace(/\/?$/, "/");
const ACCOUNTS_FILE = process.env.DEMO_ACCOUNTS_FILE ?? repoParent + "SoE_hub_tai-khoan-dev.txt";
const DEALS_FILE = process.env.DEMO_DEALS_FILE ?? fileURLToPath(new URL("../../../../examples/Quản lý Deal SoE (Dương TVD).xlsx", import.meta.url));
const FORBIDDEN = /mẫu|thử|demo|test|tạm/i;

const actorOf = (userId: string): Actor => ({ userId, via: "web", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: null });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = (name: string, input?: Record<string, unknown>) => Promise<any>;
const as = (c: Container, userId: string): Call => async (name, input = {}) => (await c.executor.execute(name, input, { actor: actorOf(userId), requestId: randomUUID() })).result;
const fmt = (n: number): string => Math.round(n).toLocaleString("en-US");
const t0 = Date.now();
const stamp = (): string => ((Date.now() - t0) / 1000).toFixed(0) + "s";
const log = (...a: unknown[]): void => console.log("[" + stamp() + "]", ...a);

async function drain(c: Container): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const n = await dispatchOutboxOnce(c.db.db, defaultSubscribers(c.events, c.config.AUTH_SECRET), c.logger, { batchSize: 1000 });
    const m = await processPendingColumns(c.db.db);
    const g = await processPendingMerges(c.db.db);
    const f = await processPendingRefills(c.db.db);
    if (n === 0 && m === 0 && g === 0 && f === 0) return;
  }
  throw new Error("Hàng đợi tính lại không hết sau 200 vòng.");
}

function summarize(plans: DealPlan[], today: string): void {
  const by = (f: (d: DealPlan) => string): Map<string, number> => { const m = new Map<string, number>(); for (const d of plans) m.set(f(d), (m.get(f(d)) ?? 0) + 1); return m; };
  const show = (n: string, m: Map<string, number>): void => log(n + ": " + [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => k + " " + v).join(", "));
  log("Kế hoạch " + plans.length + " deal, tới " + today);
  show("theo người", by((d) => d.owner)); show("theo năm", by((d) => d.start.slice(0, 4))); show("kết cục", by((d) => d.outcome)); show("loại", by((d) => d.type));
  const won = plans.filter((d) => d.outcome === "won");
  const rev = (y: string): number => won.reduce((s, d) => s + d.instalments.filter((x) => x.paidOn?.startsWith(y)).reduce((t, x) => t + x.amount, 0), 0);
  log("doanh thu đã về (chưa VAT): 2024 " + fmt(rev("2024")) + ", 2025 " + fmt(rev("2025")) + ", 2026 " + fmt(rev("2026")) + "; Won " + won.length + "; deal lớn nhất " + fmt(Math.max(...won.map((d) => d.instalments.reduce((s, x) => s + x.amount, 0)))));
  const names = plans.map((d) => d.company + " " + d.note + " " + d.sale);
  const bad = names.filter((x) => FORBIDDEN.test(x));
  if (bad.length) throw new Error("Có " + bad.length + " tên chứa chữ cấm (mẫu/thử/demo/test/tạm): " + bad[0]);
  void today;
}


/** Đối chiếu độc lập: số hệ thống tính (Sổ com, Doanh thu theo người, Deals) so với số tính thẳng từ kế hoạch + chính sách đọc từ file Excel/PDF. */
async function verify(mgr: Call, tables: Record<string, string>, ids: Record<string, string>, plans: DealPlan[], combos: PolicyRow[], policy: PolicyCfg, today: string, people: PersonCfg[]): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Row = { id: string; data: Record<string, any> };
  const rowsOf = async (t: string): Promise<Row[]> => {
    const out: Row[] = [];
    for (let cursor: string | undefined; ;) {
      const r = await mgr("datahub.row.list", { table_id: t, limit: 200, ...(cursor ? { cursor } : {}) });
      out.push(...r.items);
      cursor = r.nextCursor ?? r.next_cursor ?? undefined;
      if (!cursor || r.items.length === 0) break;
    }
    return out;
  };
  const keys = async (t: string): Promise<(r: Row, name: string) => unknown> => {
    const cols = (await mgr("datahub.table.get", { table_id: t })).columns as { key: string; name: string; config?: { options?: { id: string; name: string }[] }; type: string }[];
    const m = new Map(cols.map((x) => [x.name, x]));
    return (r, name) => {
      const c = m.get(name);
      const v = c ? r.data[c.key] : undefined;
      if (c?.type === "single_select" && typeof v === "string") return c.config?.options?.find((o) => o.id === v)?.name ?? v;
      return v;
    };
  };
  const nameOf = new Map(people.map((p) => [ids[p.key]!, p.name]));
  const rate = (d: DealPlan): number => (d.type === "POD bán mới" ? combos.find((x) => x.lead === d.source && x.level === d.level && x.perf === d.perf)!.rate : policy.ps_pod_rate);
  // kỳ vọng từ kế hoạch
  const expCom = new Map<string, number>(), expRev = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, v: number): void => { m.set(k, (m.get(k) ?? 0) + v); };
  const closedBefore = monthOf(today);
  let lines = 0, revLines = 0;
  for (const d of plans) d.instalments.forEach((x) => {
    if (!x.paidOn) return;
    const ym = monthOf(x.paidOn);
    for (const p of d.people) {
      if (p.com > 0) { const com = x.amount * rate(d) * p.com; add(expCom, ids[p.key] + "|" + ym, ym < closedBefore ? Math.round(com) : com); lines++; }
      if (p.dt > 0) { add(expRev, ids[p.key] + "|" + ym, x.amount * p.dt); revLines++; }
    }
  });
  const led = await keys(tables.ledger!), ledRows = await rowsOf(tables.ledger!);
  const gotCom = new Map<string, number>();
  for (const r of ledRows) { const who = led(r, "Người"); const com = Number(led(r, "Com") ?? 0); const ky = String(led(r, "Kỳ") ?? "").slice(0, 7); add(gotCom, (Array.isArray(who) ? who[0] : who) + "|" + ky, com); }
  const rv = await keys(tables.revenue!), revRows = await rowsOf(tables.revenue!);
  const gotRev = new Map<string, number>();
  for (const r of revRows) { const who = rv(r, "Người"); const dt = String(rv(r, "Ngày tiền về") ?? "").slice(0, 7); add(gotRev, (Array.isArray(who) ? who[0] : who) + "|" + dt, Number(rv(r, "Doanh thu") ?? 0)); }
  const diff = (a: Map<string, number>, b: Map<string, number>, tol: number): string[] => {
    const bad: string[] = [];
    for (const k of new Set([...a.keys(), ...b.keys()])) if (Math.abs((a.get(k) ?? 0) - (b.get(k) ?? 0)) > tol) bad.push(nameOf.get(k.split("|")[0]!) + " " + k.split("|")[1] + ": hệ thống " + fmt(b.get(k) ?? 0) + " ≠ kỳ vọng " + fmt(a.get(k) ?? 0));
    return bad;
  };
  const badCom = diff(expCom, gotCom, 1), badRev = diff(expRev, gotRev, 1);
  log("Sổ com: " + ledRows.length + " dòng (kỳ vọng " + lines + " dòng com > 0); Doanh thu theo người: " + revRows.length + " dòng (kỳ vọng " + revLines + ")");
  log("Đối chiếu com theo người × tháng: " + (badCom.length ? badCom.length + " lệch, ví dụ: " + badCom.slice(0, 5).join(" | ") : "khớp hết") + "; doanh thu: " + (badRev.length ? badRev.length + " lệch, ví dụ: " + badRev.slice(0, 5).join(" | ") : "khớp hết"));
  // theo người × năm
  for (const y of ["2024", "2025", "2026"]) {
    const row = people.map((p) => {
      let c = 0, r = 0;
      for (const [k, v] of gotCom) if (k.startsWith(ids[p.key] + "|" + y)) c += v;
      for (const [k, v] of gotRev) if (k.startsWith(ids[p.key] + "|" + y)) r += v;
      return p.name + ": doanh thu " + fmt(r / 1e6) + "tr, com " + fmt(c / 1e6) + "tr";
    });
    log("Năm " + y + " — " + row.join("; "));
  }
  // Thẻ "Doanh thu tính cho tôi" của dashboard Deals = tổng cột Doanh thu tính cho tôi của Deals (Doanh thu = Đã thu nếu Won, ngược lại Doanh thu dự kiến; nhân % doanh thu của người)
  const dashRev = new Map<string, number>(), dashDeals = new Map<string, number>();
  for (const d of plans) {
    const base = d.outcome === "won" ? d.instalments.filter((x) => x.paidOn).reduce((s, x) => s + x.amount, 0) : d.forecast > 0 && !(d.clearForecast && (d.outcome === "lost" || d.outcome === "disq")) ? d.forecast : 0;
    for (const p of d.people) { if (p.dt > 0) add(dashRev, p.key, base * p.dt); if (p.deal) add(dashDeals, p.key, 1); }
  }
  log("Kỳ vọng thẻ dashboard (Doanh thu tính cho tôi / Số deal của tôi): " + people.map((p) => p.name + " " + fmt(dashRev.get(p.key) ?? 0) + " / " + (dashDeals.get(p.key) ?? 0)).join("; "));
  // Deals: số dòng, Won khớp, tổng Đã thu
  const dl = await keys(tables.deals!), dealRows = await rowsOf(tables.deals!);
  const stat = new Map<string, number>();
  let collected = 0;
  for (const r of dealRows) { const s = String(dl(r, "Status")); stat.set(s, (stat.get(s) ?? 0) + 1); if (s === "Won") collected += Number(dl(r, "Đã thu") ?? 0); }
  const planWon = plans.filter((d) => d.outcome === "won"), planCollected = planWon.reduce((s, d) => s + d.instalments.filter((x) => x.paidOn).reduce((t, x) => t + x.amount, 0), 0);
  log("Deals: " + dealRows.length + " dòng (kế hoạch " + plans.length + "); trạng thái " + JSON.stringify(Object.fromEntries(stat)) + "; Won kế hoạch " + planWon.length + "; Đã thu của deal Won: hệ thống " + fmt(collected) + " / kế hoạch " + fmt(planCollected));
  // kiểm tay 5 deal POD + 2 PS
  const idByKey = new Map<string, Row>();
  for (const r of dealRows) idByKey.set(String(dl(r, "Tên công ty")) + "|" + String(dl(r, "Start date")).slice(0, 10) + "|" + String(dl(r, "Loại deal")), r);
  const pickDeals = (pod: boolean, k: number, assoc = false): DealPlan[] => { const l = planWon.filter((d) => (d.type === "POD bán mới") === pod && d.instalments.length >= 2 && d.instalments[1]!.paidOn && d.people.some((x) => x.role === "Associate") === assoc); return Array.from({ length: k }, (_, i) => l[Math.floor(((i + 1) * l.length) / (k + 1))]!); };
  // PS chỉ có một SoE (Module 4 mục 9) nên deal "có Associate" kiểm trên POD
  for (const d of [...pickDeals(true, 3), ...pickDeals(true, 2, true), ...pickDeals(false, 2)]) {
    const row = idByKey.get(d.company + "|" + d.start + "|" + d.type);
    const mine = row ? ledRows.filter((r) => JSON.stringify(led(r, "Deal") ?? "").includes(row.id)) : [];
    log("  " + d.company + " (" + d.type + (d.source ? " " + d.source + " " + d.level + " " + d.perf : "") + ", tỉ lệ com sale " + rate(d) + ", " + d.instalments.filter((x) => x.paidOn).length + " đợt về)");
    for (const p of d.people.filter((x) => x.com > 0)) {
      const exp = d.instalments.filter((x) => x.paidOn).reduce((s, x) => s + Math.round(x.amount * rate(d) * p.com), 0);
      const got = mine.filter((r) => { const w = led(r, "Người"); return (Array.isArray(w) ? w[0] : w) === ids[p.key]; }).reduce((s, r) => s + Number(led(r, "Com") ?? 0), 0);
      log("    " + nameOf.get(ids[p.key]!) + " " + p.role + " " + p.com * 100 + "%: com kỳ vọng " + fmt(exp) + " / hệ thống " + fmt(got) + (Math.abs(exp - got) <= d.instalments.length ? " khớp" : " LỆCH"));
    }
  }
}

/**
 * Đặt lại mốc thời gian do engine ghi (giờ chạy seed) về ngày nghiệp vụ, rồi cho engine tính lại các cột phụ thuộc bằng đường chuẩn (hàng đợi tính lại của recordChanges).
 * Chỉ đổi mốc thời gian (created_at, updated_at, nhật ký dòng, các cột "Ngày sửa của cột", ngày chụp snapshot); không đổi số liệu. Bảng chỉ-thêm (row_history, snapshots) cần chủ schema.
 * Xoá thông báo sinh lúc seed (B seed bộ thông báo gần đây riêng).
 */
async function tidy(c: Container): Promise<void> {
  const owner = new pg.Client({ connectionString: process.env.DATABASE_MIGRATE_URL });
  await owner.connect();
  try {
    const one = async <T,>(q: string, p: unknown[] = []): Promise<T[]> => (await owner.query(q, p)).rows as T[];
    const tableId = async (name: string): Promise<string> => (await one<{ id: string }>("SELECT master_table_id AS id FROM dh_templates WHERE scope = 'tree' AND deleted_at IS NULL AND name = $1", [name]))[0]!.id;
    const colKey = async (table: string, name: string): Promise<string> => (await one<{ key: string }>("SELECT key FROM dh_columns WHERE table_id = $1 AND name = $2 AND deleted_at IS NULL", [table, name]))[0]!.key;
    const rnd = (salt: string): string => "((('x' || substr(md5(id::text || '" + salt + "'), 1, 8))::bit(32)::bigint & 2147483647)::float8 / 2147483647)";
    const vn = (e: string): string => "((" + e + ") AT TIME ZONE 'Asia/Ho_Chi_Minh')";
    const iso = (e: string): string => "to_char(" + e + " AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')";
    const deals = await tableId("Deals");
    const K = { start: await colKey(deals, "Start date"), closing: await colKey(deals, "Closing date"), bant: await colKey(deals, "Budget"), st: await colKey(deals, "Ngày đổi Status"), bc: await colKey(deals, "Chấm BANT lần cuối"), dd: await colKey(deals, "Ngày đổi dữ liệu deal") };
    const watch = [K.st, K.bc, K.dd];
    const before = await one<{ id: string; data: Record<string, unknown> }>("SELECT id, data FROM dh_rows WHERE table_id = $1 AND deleted_at IS NULL", [deals]);
    await owner.query("BEGIN");
    // Deals: created = Start date; đã đóng thì đổi Status = ngày đóng; đang mở thì chấm BANT rải 0-30 ngày gần đây (một phần deal có dữ liệu đổi sau lần chấm cuối)
    const sqlDeals = `
      WITH b AS (SELECT id, (data->>'${K.start}')::date AS st, nullif(data->>'${K.closing}', '')::date AS cl, (data ? '${K.bant}') AS hb, ${rnd("a")} AS ra, ${rnd("b")} AS rb, ${rnd("c")} AS rc
        FROM dh_rows WHERE table_id = '${deals}' AND deleted_at IS NULL),
      t AS (SELECT id, hb, rc, least(now(), ${vn("st + time '08:00' + ra * interval '9 hours'")}) AS cr, ${vn("cl + time '09:00' + rb * interval '8 hours'")} AS cls FROM b),
      u AS (SELECT id, hb, rc, cr, cls, coalesce(least(now(), cls), cr) AS stt,
        CASE WHEN NOT hb THEN NULL WHEN cls IS NOT NULL THEN greatest(cr, least(now(), cls) - (1 + rc * 9) * interval '1 day')
             ELSE least(now(), greatest(cr + interval '1 day', now() - ((rc * 30.0) * interval '1 day'))) END AS bc FROM t),
      w AS (SELECT id, hb, cr, stt, bc, CASE WHEN cls IS NULL AND hb AND rc < 0.15 THEN least(now(), bc + interval '2 days') ELSE stt END AS dd FROM u)
      UPDATE dh_rows r SET created_at = w.cr, updated_at = greatest(w.cr, w.stt, coalesce(w.bc, w.cr), w.dd),
        data = r.data || jsonb_strip_nulls(jsonb_build_object('${K.st}', ${iso("w.stt")}, '${K.dd}', ${iso("w.dd")}, '${K.bc}', CASE WHEN w.hb THEN ${iso("w.bc")} END))
      FROM w WHERE r.id = w.id`;
    await owner.query(sqlDeals);
    // các bảng thanh toán: created theo ngày phát sinh
    const dateSql: Record<string, string> = {
      "Tiền về": "(data->>'" + (await colKey(await tableId("Tiền về"), "Ngày nhận")) + "')::date + time '10:30'",
      "Doanh thu theo người": "(data->>'" + (await colKey(await tableId("Doanh thu theo người"), "Ngày tiền về")) + "')::date + time '11:00'",
      "Sổ com": "(data->>'" + (await colKey(await tableId("Sổ com"), "Kỳ")) + "')::date + interval '20 days 11:00'",
    };
    const dots = await tableId("Đợt thanh toán");
    dateSql["Đợt thanh toán"] = "coalesce((data->>'" + (await colKey(dots, "Ngày tiền về")) + "')::date, (data->>'" + (await colKey(dots, "Hạn")) + "')::date - 21) + time '09:30'";
    const kpi = await tableId("Probation KPI");
    dateSql["Probation KPI"] = "make_date((data->>'" + (await colKey(kpi, "Năm")) + "')::int, 1, 12) + time '09:00'";
    const ids: string[] = [deals];
    for (const [name, expr] of Object.entries(dateSql)) {
      const t = await tableId(name);
      ids.push(t);
      await owner.query("UPDATE dh_rows SET created_at = least(now(), " + vn(expr) + "), updated_at = least(now(), " + vn(expr) + ") WHERE table_id = '" + t + "' AND deleted_at IS NULL");
    }
    // nhật ký dòng đi theo mốc của dòng (bảng chỉ-thêm: tắt trigger trong giao dịch này)
    await owner.query("SET LOCAL session_replication_role = replica");
    const h = await owner.query("UPDATE row_history h SET at = CASE WHEN h.op = 'create' THEN r.created_at ELSE r.updated_at END FROM dh_rows r WHERE r.id = h.row_id AND r.table_id::text = ANY($1::text[])", [ids]);
    const s = await owner.query("UPDATE snapshots SET taken_at = ((note::jsonb ->> 'taken_on') || ' 23:55:00+07')::timestamptz WHERE kind = 'deal_forecast' AND note IS NOT NULL");
    const n = await owner.query("DELETE FROM notifications");
    await owner.query("COMMIT");
    log("Mốc thời gian: " + h.rowCount + " dòng nhật ký, " + s.rowCount + " snapshot đặt lại; xoá " + n.rowCount + " thông báo seed.");
    // tính lại các cột phụ thuộc (Cần chấm lại, Mức ưu tiên...) bằng hàng đợi chuẩn
    const after = await one<{ id: string; data: Record<string, unknown> }>("SELECT id, data FROM dh_rows WHERE table_id = $1 AND deleted_at IS NULL", [deals]);
    const was = new Map(before.map((r) => [r.id, r.data]));
    const changes = after.map((r) => ({ rowId: r.id, kind: "update" as const, old: Object.fromEntries(watch.map((k) => [k, was.get(r.id)?.[k] ?? null])), new: Object.fromEntries(watch.map((k) => [k, r.data[k] ?? null])) }));
    await columnTx(c.db.db, async (tx) => { const seq = await nextChangeSeq(tx); await recordChanges(tx, deals, changes, seq, { includeApiFormulas: true }); }, { bulk: true });
    await drain(c);
    const rc = await one<{ n: number }>("SELECT count(*)::int AS n FROM dh_rows WHERE table_id = $1 AND nullif(data->>$2, '') IS NOT NULL", [deals, await colKey(deals, "Cần chấm lại")]);
    log("Đã tính lại cột phụ thuộc; deal có \"Cần chấm lại\": " + rc[0]!.n);
  } finally { await owner.end(); }
}

async function main(): Promise<void> {
  const people = loadSeedFile<PeopleFile>(SEED_DIR, "people.json");
  const policy = loadSeedFile<PolicyCfg>(SEED_DIR, "policy.json");
  const vocab = loadSeedFile<Vocab>(SEED_DIR, "vocab.json");
  const today = people.today;
  const { policy: combos, profile } = await readWorkbook(DEALS_FILE);
  const target = Number(arg("target") ?? 5300);
  const plans = planDeals({ people: people.people, profile, vocab, policy, combos, today, target, seed: Number(arg("seed") ?? 20261129) });
  summarize(plans, today);
  if (has("plan-only")) return;
  if (has("verify") || has("finish")) {
    const cv = createContainer({}, "test-system-verify");
    try {
      if (has("finish")) await tidy(cv);
      const idsV: Record<string, string> = {};
      for (const p of people.people) idsV[p.key] = (await cv.db.db.select({ id: users.id }).from(users).where(eq(users.email, p.email)).limit(1))[0]!.id;
      const mv = as(cv, idsV[people.people.find((p) => p.role === "manager")!.key]!);
      const tp = (await mv("datahub.template.list")) as { name: string; master_table_id: string }[];
      const Tn = (n: string): string => tp.find((x) => x.name === n)!.master_table_id;
      await verify(mv, { deals: Tn("Deals"), ledger: Tn("Sổ com"), revenue: Tn("Doanh thu theo người") }, idsV, plans, combos, policy, today, people.people);
    } finally { await cv.db.close(); }
    return;
  }

  // ---- DB ---------------------------------------------------------------------------------------
  if (new URL(process.env.DATABASE_URL ?? "").pathname !== new URL(process.env.DATABASE_MIGRATE_URL ?? "").pathname) throw new Error("DATABASE_URL và DATABASE_MIGRATE_URL phải cùng một DB.");
  if (has("reset")) { await resetTestSystem(true); log("Đã làm sạch DB."); }
  const c = createContainer({}, "test-system-seed");
  const db = c.db.db;
  try {
    const [admin] = await db.select({ id: users.id }).from(users).where(and(sql`'admin' = ANY(${users.roles})`, eq(users.status, "active"))).limit(1);
    if (!admin) throw new Error("Cần một Admin đã kích hoạt trong DB (pnpm cli admin:create).");
    const exist = await db.execute(sql`SELECT count(*)::int AS n FROM dh_templates WHERE /*scope:system*/ scope = 'tree' AND deleted_at IS NULL`);
    if (!has("reset") && (exist.rows[0] as { n: number }).n > 0) throw new Error("DB đã có cây Deal. Chạy lại với --reset (làm sạch rồi dựng lại).");

    // 1. tài khoản ----------------------------------------------------------------------------------
    const ids: Record<string, string> = {};
    const created: { email: string; password: string }[] = [];
    const adminCall = as(c, admin.id);
    for (const p of people.people) {
      const [have] = await db.select({ id: users.id }).from(users).where(eq(users.email, p.email)).limit(1);
      if (have) { ids[p.key] = have.id; continue; }
      const mgrOf = p.role === "manager" ? null : ids[p.manager ?? people.people.find((x) => x.key === p.leader)!.manager!]!;
      const u = await adminCall("org.member.create", { email: p.email, full_name: p.name, roles: [p.role], manager_id: mgrOf, leader_id: p.leader ? ids[p.leader] : null });
      const password = "Base-" + randomBytes(5).toString("hex") + "-" + randomBytes(2).toString("hex").toUpperCase();
      await db.update(users).set({ status: "active", passwordHash: await hashPassword(password) }).where(eq(users.id, u.id));
      ids[p.key] = u.id;
      created.push({ email: p.email, password });
    }
    for (const id of Object.values(ids)) await db.insert(dhUserLimits).values({ userId: id, maxDatahubs: 100, maxTables: 50, maxColumns: 200 }).onConflictDoNothing();
    if (created.length) {
      appendFileSync(ACCOUNTS_FILE, "\nTài khoản bổ sung cho hệ thống dữ liệu thật (" + today + ", tạo bằng test-system:seed):\n" + created.map((x) => "  " + x.email + " / " + x.password).join("\n") + "\n", { mode: 0o600 });
      log("Đã tạo " + created.length + " tài khoản (" + created.map((x) => x.email).join(", ") + "); mật khẩu ghi vào file tài khoản dev ngoài repo.");
    }
    const mgrKey = people.people.find((p) => p.role === "manager")!.key;
    const mgrId = ids[mgrKey]!;
    const mgr = as(c, mgrId);

    // 2. cây Deal, chính sách com -------------------------------------------------------------------
    // Worker của dev đang chạy thì nó tự dựng cây của Manager (vòng startDealDefaultsLoop, mỗi giây): chờ nó dựng xong thay vì dựng song song (hai giao dịch cùng dựng sẽ ra bảng đôi).
    const alive = async (): Promise<boolean> => { const r = await db.execute(sql`SELECT (value #>> '{}') AS v FROM system_settings WHERE key = 'worker.last_heartbeat'`); const v = (r.rows[0] as { v: string } | undefined)?.v; return !!v && Date.now() - Date.parse(v) < 20_000; };
    const treeBuilt = async (): Promise<number> => ((await db.execute(sql`SELECT count(*)::int AS n FROM dh_templates WHERE /*scope:system*/ manager_id = ${mgrId}::uuid AND scope = 'tree' AND deleted_at IS NULL`)).rows[0] as { n: number }).n;
    if (await alive()) {
      log("Worker đang chạy: chờ nó dựng cây Deal.");
      for (let i = 0; i < 90 && (await treeBuilt()) === 0; i++) await new Promise((r) => setTimeout(r, 2000));
    }
    try {
      await ensureAllTrees(db, mgrId); // không làm gì nếu cây đã có
    } catch (e) {
      // worker (vừa khởi động lại, nhịp tim chưa mới) dựng cùng lúc: giao dịch của mình thua, chờ cây của worker xong
      if (!(e instanceof Error) || !/đã có một bảng template/.test(e.message)) throw e;
      log("Worker dựng cây cùng lúc; chờ nó xong.");
      for (let i = 0; i < 90; i++) { await new Promise((r) => setTimeout(r, 2000)); if ((await treeBuilt()) >= 9) break; }
    }
    await drain(c);
    const dup = await db.execute(sql`SELECT name, count(*)::int AS n FROM dh_templates WHERE /*scope:system*/ manager_id = ${mgrId}::uuid AND scope = 'tree' AND deleted_at IS NULL GROUP BY name HAVING count(*) > 1`);
    if (dup.rows.length) throw new Error("Cây Deal có bảng trùng tên (hai bên cùng dựng): " + JSON.stringify(dup.rows) + ". Chạy lại với --reset.");
    const tpls = (await mgr("datahub.template.list")) as { name: string; master_table_id: string }[];
    const T = (n: string): string => tpls.find((x) => x.name === n)!.master_table_id;
    const tables = { deals: T("Deals"), dots: T("Đợt thanh toán"), receipts: T("Tiền về"), ledger: T("Sổ com"), revenue: T("Doanh thu theo người"), kpi: T("Probation KPI"), params: T("Tham số com"), policy: T("Chính sách com") };
    const from = policy.policy_from;
    await mgr("datahub.row.batch", { table_id: tables.params, ops: [
      { op: "create", data: { "Hiệu lực từ": from, "Tên tham số": "Tỉ lệ SoE", "Giá trị": policy.soe_rate } },
      { op: "create", data: { "Hiệu lực từ": from, "Tên tham số": "Tỉ lệ PS POD", "Giá trị": policy.ps_pod_rate } },
      { op: "create", data: { "Hiệu lực từ": from, "Tên tham số": "Trần chia PS", "Giá trị": 1 } },
    ] });
    await mgr("datahub.row.batch", { table_id: tables.policy, ops: combos.map((p) => ({ op: "create", data: { "Hiệu lực từ": from, "Nguồn lead": p.lead, Level: p.level, Performance: p.perf, ...(p.min ? { "Doanh thu tối thiểu": p.min } : {}), "Tỉ lệ": p.rate } })) });
    await drain(c);
    log("Cây Deal và chính sách com xong (" + combos.length + " dòng chính sách).");

    // 3. replay theo tháng --------------------------------------------------------------------------
    const startedAt = Date.now();
    const handle = new Map<number, { id: string; version: number }>();
    const payIds = new Map<number, string[]>();
    const peopleCell = (d: DealPlan): unknown => d.people.map((x) => ({ id: ids[x.key]!, attrs: { vai_tro: x.role, ty_le_dt: x.dt, ty_le_com: x.com, tinh_deal: x.deal } }));
    const dealData = (d: DealPlan): Record<string, unknown> => ({
      "Tên công ty": d.company, "Loại deal": d.type, "Start date": d.start, "Ngày dự kiến chốt": d.expected, ...(d.forecast ? { "Doanh thu dự kiến": d.forecast } : {}), Sale: d.sale, "Mã số thuế": d.tax,
      ...(d.note ? { "Ghi chú": d.note } : {}), ...(d.source ? { "Nguồn lead": d.source, "Level BC": d.level, "Performance BC": d.perf } : {}),
      ...(d.bant ? { Budget: d.bant[0], Authority: d.bant[1], Need: d.bant[2], Timeline: d.bant[3] } : {}), ...(d.outcome === "pending" ? { Status: "Pending" } : {}), "Người tham gia": peopleCell(d),
    });
    const months: string[] = [];
    for (let m = "2024-01"; m <= monthOf(today); m = nextMonth(m)) months.push(m);
    const limit = Number(arg("months-limit") ?? months.length);
    const chunk = Math.min(DH_BATCH_MAX, 200);
    const stats = { schedules: 0, confirms: 0, closes: 0, closeItems: 0, snapshots: 0 };
    for (const ym of months.slice(0, limit)) {
      const tm = Date.now();
      const ph: number[] = [];
      let last = tm;
      const lap = (): void => { ph.push(Math.round((Date.now() - last) / 100) / 10); last = Date.now(); };
      const end = monthEnd(ym) < today ? monthEnd(ym) : today;
      // (a) tạo deal có Start date trong tháng
      const born = plans.filter((d) => monthOf(d.start) === ym);
      for (let i = 0; i < born.length; i += chunk) {
        const part = born.slice(i, i + chunk);
        const res = (await mgr("datahub.row.batch", { table_id: tables.deals, ops: part.map((d) => ({ op: "create", data: dealData(d) })) })) as { results: { id: string; row: { version: number } }[] };
        res.results.forEach((x, j) => handle.set(part[j]!.n, { id: x.id, version: x.row.version }));
      }
      await drain(c);
      lap();
      // (b) lập lịch thanh toán theo ngày ký
      const sched = plans.filter((d) => d.signOn && monthOf(d.signOn) === ym && handle.has(d.n)).sort((a, b) => a.signOn!.localeCompare(b.signOn!) || a.n - b.n);
      for (const d of sched) {
        const r = await mgr("payment.schedule", { deal_id: handle.get(d.n)!.id, payments: d.instalments.map((x) => ({ legal_entity: d.legal, tax_code: d.tax, contract_no: d.contract, seq: x.seq, amount: x.amount, due: x.due })) });
        payIds.set(d.n, (r.payments as { id: string; seq: number }[]).sort((a, b) => a.seq - b.seq).map((x) => x.id));
        stats.schedules++;
      }
      await drain(c);
      lap();
      // (c) xác nhận tiền về theo ngày
      const pays: { d: DealPlan; k: number; on: string }[] = [];
      for (const d of plans) d.instalments.forEach((x, k) => { if (x.paidOn && monthOf(x.paidOn) === ym) pays.push({ d, k, on: x.paidOn }); });
      pays.sort((a, b) => a.on.localeCompare(b.on) || a.d.n - b.d.n || a.k - b.k);
      for (const p of pays) {
        const x = p.d.instalments[p.k]!;
        const paymentId = payIds.get(p.d.n)?.[p.k];
        if (!paymentId) throw new Error("Deal " + p.d.n + " chưa có lịch đợt " + (p.k + 1));
        const gross = Math.round(x.amount * (1 + p.d.vat));
        await mgr("payment.confirm", { received_on: p.on, receipt: { amount: gross, payer_name: p.d.payer, account_no: p.d.account, bank: p.d.bank, content: p.d.payer + " thanh toan " + p.d.contract + " dot " + x.seq }, allocations: [{ payment_id: paymentId, amount: x.amount, amount_received: gross }] });
        stats.confirms++;
      }
      await drain(c);
      lap();
      // (d) deal Lost / Disqualified đóng trong tháng
      const closing = plans.filter((d) => (d.outcome === "lost" || d.outcome === "disq") && d.closeOn && monthOf(d.closeOn) === ym);
      for (let i = 0; i < closing.length; i += chunk) {
        const part = closing.slice(i, i + chunk);
        await mgr("datahub.row.batch", { table_id: tables.deals, ops: part.map((d) => ({ op: "update", id: handle.get(d.n)!.id, version: handle.get(d.n)!.version, data: { Status: d.outcome === "lost" ? "Lost" : "Disqualified", "Ngày đóng (sửa tay)": d.closeOn, ...(d.clearForecast ? { "Doanh thu dự kiến": null } : {}) } })) });
      }
      await drain(c);
      lap();
      // (e) chốt kỳ các tháng đã qua, snapshot cuối tháng
      let closed = "";
      if (ym < monthOf(today)) {
        const rv = await mgr("period.review", { month: ym });
        await mgr("period.close", { month: ym, close_anyway: true });
        stats.closes++; stats.closeItems += rv.total;
        closed = ", chốt kỳ (" + rv.total + " mục " + JSON.stringify(rv.counts) + ")";
        await drain(c);
      }
      await snapshotTree(db, mgrId, mgrId, end, { auto: false, note: "Dự báo cuối tháng " + ym });
      stats.snapshots++;
      log(ym + ": " + born.length + " deal, " + sched.length + " lịch, " + pays.length + " tiền về, " + closing.length + " đóng" + closed + " (" + ((Date.now() - tm) / 1000).toFixed(1) + "s; tạo/lịch/tiền về/đóng " + ph.join("/") + ")");
    }
    log("Replay xong: " + JSON.stringify(stats) + " trong " + ((Date.now() - startedAt) / 60000).toFixed(1) + " phút.");

    // 4. tiền về chờ kiểm của tháng đang mở (chưa ghép đợt nào) -------------------------------------
    const thisMonth = monthOf(today) + "-01";
    const rx = plans.filter((d) => (d.outcome === "open" || d.outcome === "pending") && d.signOn && d.instalments.length && d.instalments[0]!.due <= addDays(today, 7) && d.instalments[0]!.due >= thisMonth)
      .filter((d) => (d.n * 2654435761) % 100 < 45);
    if (rx.length && limit >= months.length) {
      await mgr("datahub.row.batch", { table_id: tables.receipts, ops: rx.map((d) => { const x = d.instalments[0]!; const on = x.due <= today ? x.due : today; return { op: "create", data: { "Ngày nhận": on, "Số tiền (gồm VAT)": Math.round(x.amount * (1 + d.vat)), "Tên đơn vị trả": d.payer, "Số tài khoản": d.account, "Ngân hàng": d.bank, "Nội dung chuyển khoản": d.payer + " thanh toan " + d.contract + " dot 1" } }; }) });
      log("Tiền về chưa ghép của tháng đang mở: " + rx.length);
    }

    // 5. Index theo tháng ------------------------------------------------------------------------
    const added = await addIndexMonths(db, new Date(today + "T12:00:00Z"));
    await drain(c);
    log("Index: thêm " + added + " dòng tháng.");

    // 6. Probation KPI: mỗi người mỗi năm một dòng, kế hoạch tự đặt quanh kết quả thật -------------
    for (const p of people.people) {
      for (const yr of [2024, 2025, 2026]) {
        if (p.from.slice(0, 4) > String(yr)) continue;
        const rows = plans.filter((d) => d.outcome === "won" && d.people.some((x) => x.key === p.key && x.dt > 0));
        const share = (d: DealPlan): number => d.people.find((x) => x.key === p.key)!.dt;
        const rev = (soft: boolean): number => rows.filter((d) => (d.type === "POD bán mới") === soft).reduce((s, d) => s + d.instalments.filter((x) => x.paidOn?.startsWith(String(yr))).reduce((t, x) => t + x.amount, 0) * share(d), 0);
        const sw = rev(true), ps = rev(false);
        if (sw + ps === 0) continue;
        const adj = yr === 2026 ? 12 / 11 : 1;
        const kpiSw = Math.max(50e6, Math.round((sw * adj * (0.85 + ((p.rate * yr) % 7) / 20)) / 10e6) * 10e6), kpiPs = Math.max(10e6, Math.round((ps * adj * 1.05) / 10e6) * 10e6);
        const dealsWon = rows.filter((d) => d.closeOn?.startsWith(String(yr))).length || 1;
        await mgr("datahub.row.create", { table_id: tables.kpi, data: { "Người": ids[p.key], "Năm": yr, "KPI Software": kpiSw, "KPI Non-software": kpiPs, "% Q1": 0.2, "% Q2": 0.25, "% Q3": 0.25, "% Q4": 0.3, "Deal size": Math.round((sw + ps) / dealsWon / 1e6) * 1e6, CR1: 0.9, CR2: 0.3, "Cycle (ngày) cam kết": 60, "Trạng thái": "Đã commit" } });
      }
    }
    await drain(c);
    log("Probation KPI xong.");
    if (limit >= months.length) await tidy(c);
    await verify(mgr, tables, ids, plans, combos, policy, today, people.people);
    log("HOÀN TẤT (phần A). Tổng " + ((Date.now() - t0) / 60000).toFixed(1) + " phút.");
  } finally {
    await c.db.close();
  }
}
await main();
