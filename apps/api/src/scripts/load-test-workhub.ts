import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import os from "node:os";
import pg from "pg";
import { orgMemberships, users, dhUserLimits } from "@soe/db";
import { runMigrations } from "@soe/db/migrate";
import type { Actor, Role } from "@soe/shared";
import { createContainer, type Container } from "../bootstrap";
import { ensureAllTrees } from "../modules/deal/tree-templates";

/**
 * Load test của Workhub (design/module10-workspace.md 12.2). Chạy trên Postgres RIÊNG (không phải DB dev hay DB test):
 *   bash apps/api/src/scripts/load-test-pg.sh start          cấu hình như VPS 4 GB (shared_buffers 1GB, work_mem 4MB, không song song)
 *   pnpm --filter @soe/api load-test:workhub                 dựng dữ liệu (xoá và tạo lại DB soe_loadtest), đo, in bảng và so ngưỡng
 *   --skip-seed: chỉ đo trên dữ liệu đã dựng. --docs-only: chỉ dựng và đo Tài liệu (10S; LOADTEST_DOCS, mặc định 50000).  Biến: LOADTEST_ADMIN_URL (mặc định postgres://<user>@localhost:5544/postgres),
 *   LOADTEST_TASKS (500000), LOADTEST_DEALS (20000), LOADTEST_PEOPLE (100), LOADTEST_ITER (60 lượt mỗi phép đo; p95 tính trên 60 lượt, Opus 10/12 câu 33: với 20 lượt p95 là lượt chậm nhất nên một lượt lẻ làm trượt).
 * Phân bố dữ liệu (design 12.2, Opus 10/12 câu 30):
 *   - 100 người: 1 Manager, 10% Leader (mỗi Leader có một team), còn lại User; 20.000 deal qua lệnh datahub.row.batch của cây Deal.
 *   - 500.000 việc sinh bằng SQL: 80% đã đóng, 20% đang mở (≈ 1.000 việc mở mỗi người, "xấu hơn thực tế"); 30% tự giao; 85% nằm trong một list;
 *     10% gắn deal; 10% không có ưu tiên; 5% không có hạn; riêng tư theo luật (tự giao, không list, không deal).
 *   - List team: LOADTEST_TASKS / 500 list (1.000 ở 500k việc), mỗi list do một Leader quản lý; MỖI NGƯỜI (cả Leader) là thành viên của 10–20 list team
 *     (không phải 85 như lần 10G đầu), chọn ngẫu nhiên; công tắc "thấy việc người khác" để mặc định (bật).
 *   - 30% việc có người theo dõi (một người ngẫu nhiên), lịch sử một dòng cho mỗi việc đã xong.
 * 10P-B: thêm dữ liệu custom field và cây tag (`seedExtras`) và 25 phép đo của đợt 2 (`runExtras`); chạy migration cả khi `--skip-seed`.
 * Đo ở mức lệnh của hệ thống (executor, không tính HTTP).
 * Ngưỡng (một phần ba ngưỡng VPS): màn chính < 100 ms, tìm kiếm < 150 ms, ghi < 20 ms (p95). Thoát mã 1 khi có phép đo trượt.
 */
const arg = (n: string): boolean => process.argv.includes("--" + n);
const num = (n: string, d: number): number => Number(process.env[n] ?? d);
const N = num("LOADTEST_TASKS", 500_000);
const DEALS = num("LOADTEST_DEALS", 20_000);
const PEOPLE = num("LOADTEST_PEOPLE", 100);
const ITER = num("LOADTEST_ITER", 60);
const LISTS = Math.max(50, Math.round(N / 500));
const DB = "soe_loadtest";
const ROLE = "soe_app";
const PASS = "soe_app_loadtest";
const adminUrl = process.env.LOADTEST_ADMIN_URL ?? "postgres://" + os.userInfo().username + "@localhost:5544/postgres";
const ownerUrl = new URL(adminUrl);
ownerUrl.pathname = "/" + DB;
const appUrl = new URL(ownerUrl);
appUrl.username = ROLE;
appUrl.password = PASS;

const t0 = Date.now();
const log = (...a: unknown[]): void => console.log("[" + ((Date.now() - t0) / 1000).toFixed(0) + "s]", ...a);
const actorOf = (userId: string): Actor => ({ userId, via: "web", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: null });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Call = (name: string, input?: Record<string, unknown>) => Promise<any>;
const as = (c: Container, userId: string): Call => async (name, input = {}) => (await c.executor.execute(name, input, { actor: actorOf(userId), requestId: randomUUID() })).result;
const arr = (a: string[]): string => "{" + a.join(",") + "}";

interface World { mgr: string; leaders: string[]; staff: string[]; dealsTable: string; dealRows: string[]; lists: string[] }

const TASK_SQL = "INSERT INTO ws_tasks (id, created_at, created_by, updated_at, name, list_id, row_table_id, row_id, is_private, assigner_id, assignee_id, priority, due_date, status, completed_at, current_approver_id) " +
  "SELECT id, created_at, assigner, CASE WHEN closed THEN completed ELSE created_at END, name, list_id, CASE WHEN row_id IS NOT NULL THEN $5::uuid END, row_id, " +
  "(assigner = assignee AND list_id IS NULL AND row_id IS NULL), assigner, assignee, priority, " +
  "CASE WHEN r_due < 0.05 THEN NULL WHEN closed THEN (created_at + (floor(random() * 14) || ' days')::interval)::date ELSE current_date + (floor(random() * 90) - 30)::int END, " +
  "CASE WHEN closed THEN 'done' WHEN r_state < 0.6 THEN 'todo' WHEN r_state < 0.85 THEN 'doing' ELSE 'review' END, " +
  "CASE WHEN closed THEN completed END, CASE WHEN NOT closed AND r_state >= 0.85 THEN assigner END " +
  "FROM (SELECT gen_random_uuid() AS id, g, assignee, r_due, r_state, closed, " +
  "CASE WHEN r_self < 0.3 THEN assignee ELSE ($2::uuid[])[1 + floor(random() * $6::int)::int] END AS assigner, " +
  "CASE WHEN r_list < 0.85 THEN ($3::uuid[])[1 + floor(random() * $7::int)::int] END AS list_id, " +
  "CASE WHEN r_row < 0.10 THEN ($4::uuid[])[1 + floor(random() * $8::int)::int] END AS row_id, " +
  "CASE WHEN r_prio < 0.9 THEN (ARRAY['high','medium','low'])[1 + floor(random() * 3)::int] END AS priority, " +
  "ts AS created_at, ts + (floor(random() * 7) || ' days')::interval AS completed, " +
  "(ARRAY['Gửi báo giá','Gọi lại khách','Chuẩn bị demo','Soạn hợp đồng','Họp nội bộ','Cập nhật CRM','Theo dõi thanh toán','Review đề xuất','Làm báo cáo tuần','Đào tạo khách'])[1 + (g % 10)] || ' #' || g AS name " +
  "FROM (SELECT g, ($1::uuid[])[1 + floor(random() * $9::int)::int] AS assignee, random() AS r_self, random() AS r_list, random() AS r_row, random() AS r_state, random() AS r_prio, random() AS r_due, " +
  "(random() < 0.8) AS closed, now() - (floor(random() * 1825) || ' days')::interval - (floor(random() * 86400) || ' seconds')::interval AS ts " +
  "FROM generate_series($10::int, $11::int) g) b) x";

async function seed(c: Container, owner: pg.Client): Promise<World> {
  const db = c.db.db;
  const leadersN = Math.max(2, Math.round(PEOPLE / 10));
  const mk = async (i: number, roles: Role[]): Promise<string> => {
    const [u] = await db.insert(users).values({ email: "lt" + i + "." + Date.now().toString(36) + "@base.vn", fullName: "Người tải " + i, roles, status: "active" }).returning({ id: users.id });
    return u!.id;
  };
  const mgr = await mk(0, ["manager"]);
  await db.insert(orgMemberships).values({ userId: mgr, managerId: mgr, leaderId: null });
  const leaders: string[] = [];
  for (let i = 1; i <= leadersN; i++) { const id = await mk(i, ["leader"]); leaders.push(id); await db.insert(orgMemberships).values({ userId: id, managerId: mgr, leaderId: null }); }
  const staff: string[] = [];
  for (let i = leadersN + 1; i < PEOPLE; i++) { const id = await mk(i, ["user"]); staff.push(id); await db.insert(orgMemberships).values({ userId: id, managerId: mgr, leaderId: leaders[i % leadersN]! }); }
  for (const id of [mgr, ...leaders, ...staff]) await db.insert(dhUserLimits).values({ userId: id, maxDatahubs: 100, maxTables: 50, maxColumns: 200 }).onConflictDoNothing();
  log("người: 1 Manager, " + leaders.length + " Leader, " + staff.length + " User");

  await ensureAllTrees(db, mgr);
  log("cây Deal đã dựng");
  const [tb] = (await owner.query("SELECT t.id FROM dh_tables t JOIN dh_datahubs d ON d.id = t.datahub_id WHERE t.role_set = 'deals' AND d.owner_id = $1 LIMIT 1", [mgr])).rows as { id: string }[];
  if (!tb) throw new Error("Không có bảng Deals của cây");
  const dealsTable = tb.id;
  const callMgr = as(c, mgr);
  const dealRows: string[] = [];
  const all = [...leaders, ...staff];
  for (let done = 0; done < DEALS; ) {
    const n = Math.min(200, DEALS - done);
    const ops = Array.from({ length: n }, (_, k) => ({ op: "create", data: { "Tên công ty": "Công ty tải " + (done + k), "Loại deal": "POD bán mới", "Start date": "2026-0" + (1 + ((done + k) % 9)) + "-1" + ((done + k) % 9), "Nguồn lead": "ML", "Người tham gia": [{ id: all[(done + k) % all.length]!, attrs: { vai_tro: "Leading", ty_le_com: 0.2 } }] } }));
    const res = (await callMgr("datahub.row.batch", { table_id: dealsTable, ops })) as { results: { id: string }[] };
    for (const r of res.results) dealRows.push(r.id);
    done += n;
    if (done % 1000 === 0 || done === DEALS) log("deal " + done + "/" + DEALS);
  }

  await owner.query("INSERT INTO ws_lists (id, name, kind, tree_id, owner_id, status, approval, name_key, created_by) SELECT gen_random_uuid(), 'List tải ' || g, 'team', $1::uuid, ($2::uuid[])[1 + (g % $3::int)], 'active', 'required', 'lt-' || g, $1::uuid FROM generate_series(1, $4::int) g", [mgr, arr(leaders), leaders.length, LISTS]);
  const listIds = ((await owner.query("SELECT id FROM ws_lists WHERE tree_id = $1 ORDER BY name_key", [mgr])).rows as { id: string }[]).map((l) => l.id);
  await owner.query("INSERT INTO ws_list_members (list_id, user_id, role) SELECT id, owner_id, 'manager' FROM ws_lists WHERE tree_id = $1", [mgr]);
  // Mỗi người là thành viên của 10–20 list team ngẫu nhiên (LATERAL: random() chạy lại cho từng người).
  await owner.query("INSERT INTO ws_list_members (list_id, user_id, role) SELECT l.id, u, 'member' FROM unnest($2::uuid[]) u, LATERAL (SELECT id FROM ws_lists WHERE tree_id = $1 ORDER BY random() LIMIT 10 + floor(random() * 11)::int) l ON CONFLICT DO NOTHING", [mgr, arr(all)]);
  log("list: " + listIds.length);

  const givers = arr([mgr, ...leaders]);
  log("sinh " + N + " việc bằng SQL…");
  for (let from = 1; from <= N; from += 100_000) {
    const to = Math.min(N, from + 99_999);
    await owner.query(TASK_SQL, [arr(all), givers, arr(listIds), arr(dealRows), dealsTable, leaders.length + 1, listIds.length, dealRows.length, all.length, from, to]);
    log("việc " + to + "/" + N);
  }
  await owner.query("UPDATE ws_tasks SET created_at = now() - (floor(random() * 120) || ' days')::interval, updated_at = now() WHERE status IN ('todo','doing','review')");
  await owner.query("INSERT INTO ws_task_watchers (task_id, user_id) SELECT t.id, ($1::uuid[])[1 + floor(random() * $2::int)::int] FROM (SELECT id FROM ws_tasks TABLESAMPLE SYSTEM (30)) t ON CONFLICT DO NOTHING", [arr(all), all.length]);
  await owner.query("INSERT INTO ws_task_history (id, task_id, actor_id, via, field, old_value, new_value) SELECT gen_random_uuid(), id, assignee_id, 'web', 'status', '\"todo\"'::jsonb, '\"done\"'::jsonb FROM ws_tasks WHERE status = 'done'");
  log("VACUUM ANALYZE…");
  await owner.query("VACUUM (ANALYZE) ws_tasks, ws_task_watchers, ws_task_history, ws_lists, ws_list_members");
  return { mgr, leaders, staff, dealsTable, dealRows, lists: listIds };
}

interface Stat { name: string; kind: "main" | "search" | "write"; limit: number; p50: number; p95: number; max: number; n: number }
const stats: Stat[] = [];

async function measure(name: string, kind: Stat["kind"], runs: (i: number) => Promise<unknown>): Promise<void> {
  // LOADTEST_ONLY=Workload: measure only the tests whose name contains this text (a re-measure of one part).
  if (process.env.LOADTEST_ONLY && !process.env.LOADTEST_ONLY.split("|").some((p) => name.includes(p))) return;
  const ms: number[] = [];
  await runs(-1).catch(() => undefined); // một lượt nóng máy, không tính
  for (let i = 0; i < ITER; i++) { const s = performance.now(); await runs(i); ms.push(performance.now() - s); }
  ms.sort((a, b) => a - b);
  const q = (p: number): number => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]!;
  const limit = kind === "main" ? 100 : kind === "search" ? 150 : 20;
  const st = { name, kind, limit, p50: q(0.5), p95: q(0.95), max: ms[ms.length - 1]!, n: ms.length };
  stats.push(st);
  log((st.p95 > limit ? "TRƯỢT " : "ok     ") + name.padEnd(46) + " p50 " + st.p50.toFixed(1).padStart(7) + "  p95 " + st.p95.toFixed(1).padStart(7) + "  max " + st.max.toFixed(1).padStart(7) + " ms (ngưỡng " + limit + ")");
}

async function run(c: Container, owner: pg.Client, w: World): Promise<void> {
  const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  const pick = <T>(a: T[], i: number): T => a[(i + 1000) % a.length]!;
  const peopleAll = [...w.leaders, ...w.staff];
  const callOf = new Map<string, Call>();
  const as_ = (u: string): Call => { let f = callOf.get(u); if (!f) { f = as(c, u); callOf.set(u, f); } return f; };

  await measure("Việc của tôi (User, mở, 50 dòng)", "main", (i) => as_(pick(w.staff, i))("workspace.task.list", { assignee_id: pick(w.staff, i), status: "open", limit: 50 }));
  await measure("Hôm nay (User, hạn đến hôm nay)", "main", (i) => as_(pick(w.staff, i))("workspace.task.list", { assignee_id: pick(w.staff, i), status: "open", due_to: today, limit: 50 }));
  await measure("Tôi giao (Leader)", "main", (i) => as_(pick(w.leaders, i))("workspace.task.list", { assigner_id: pick(w.leaders, i), status: "open", limit: 50 }));
  await measure("Inbox (User)", "main", (i) => as_(pick(w.staff, i))("workspace.task.inbox", { limit: 50 }));
  await measure("Danh sách list của tôi (thanh bên)", "main", (i) => as_(pick(w.staff, i))("workspace.list.list", {}));
  const memberLists = (await owner.query("SELECT list_id, user_id FROM ws_list_members WHERE role = 'member' LIMIT 200")).rows as { list_id: string; user_id: string }[];
  await measure("Mở một list (get + việc của list)", "main", async (i) => { const m = pick(memberLists, i); const f = as_(m.user_id); await f("workspace.list.get", { id: m.list_id }); await f("workspace.task.list", { list_id: m.list_id, status: "open", limit: 100 }); });
  await measure("Nhân viên của tôi: tổng quan (Leader)", "main", (i) => as_(pick(w.leaders, i))("workspace.staff.overview", {}));
  await measure("Nhân viên của tôi: tổng quan (Manager, cả cây)", "main", () => as_(w.mgr)("workspace.staff.overview", {}));
  const team = (await owner.query("SELECT user_id, leader_id FROM org_memberships WHERE leader_id IS NOT NULL")).rows as { user_id: string; leader_id: string }[];
  await measure("Nhân viên của tôi: việc một người (Leader)", "main", (i) => { const m = pick(team, i); return as_(m.leader_id)("workspace.staff.tasks", { person_id: m.user_id, type: "open", limit: 50 }); });
  await measure("Việc theo deal (50 deal, Manager)", "main", (i) => as_(w.mgr)("workspace.deal.tasks", { table_id: w.dealsTable, row_ids: w.dealRows.slice((i + 1) * 50, (i + 2) * 50), limit: 100 }));
  await measure("Việc của một dòng deal (ngăn dòng)", "main", (i) => as_(w.mgr)("workspace.row.tasks", { table_id: w.dealsTable, row_id: pick(w.dealRows, i * 37) }));
  await measure("Mở một việc (task.get)", "main", async (i) => {
    const t = (await owner.query("SELECT id, assignee_id FROM ws_tasks WHERE assignee_id = $1 AND status = 'todo' AND deleted_at IS NULL LIMIT 1 OFFSET $2", [pick(w.staff, i), (i + 1) % 20])).rows[0] as { id: string; assignee_id: string } | undefined;
    if (t) await as_(t.assignee_id)("workspace.task.get", { id: t.id });
  });

  const search = (term: string): Record<string, unknown> => ({ status: "all", filter: { field: "name", op: "contains", value: term }, limit: 50 });
  await measure("Workload (User, 14 ngày)", "main", (i) => as_(pick(w.staff, i))("workspace.workload.get", { days: 14 }));
  await measure("Workload (Leader xem một nhân viên, 14 ngày)", "main", (i) => { const m = pick(team, i); return as_(m.leader_id)("workspace.workload.get", { person_id: m.user_id, days: 14 }); });
  await measure("Workload nhân viên (Leader)", "main", (i) => as_(pick(w.leaders, i))("workspace.workload.staff", { days: 14 }));
  await measure("Workload nhân viên (Manager, một trang 20 người)", "main", () => as_(w.mgr)("workspace.workload.staff", { days: 14 }));
  await measure("Tìm 'giá' (từ thường gặp, User)", "search", (i) => as_(pick(w.staff, i))("workspace.task.list", search("giá")));
  await measure("Tìm 'giá' (Manager, mọi việc trong cây)", "search", () => as_(w.mgr)("workspace.task.list", search("giá")));
  await measure("Tìm '#4821x' (từ hiếm, Leader)", "search", (i) => as_(pick(w.leaders, i))("workspace.task.list", search("#4821" + (i % 10))));
  await measure("Tìm 'báo cáo tuần' (Leader)", "search", (i) => as_(pick(w.leaders, i))("workspace.task.list", search("báo cáo tuần")));

  const mine = (await owner.query("SELECT id, version, assignee_id FROM ws_tasks WHERE assigner_id = assignee_id AND status IN ('todo','doing') AND list_id IS NOT NULL AND deleted_at IS NULL ORDER BY random() LIMIT $1", [(ITER + 1) * 3 + 8])).rows as { id: string; version: number; assignee_id: string }[];
  let at = 0;
  await measure("Sửa một việc (đổi tên, kèm lịch sử)", "write", async () => { const t = mine[at++]!; await as_(t.assignee_id)("workspace.task.update", { id: t.id, version: t.version, name: "Đã sửa " + at }); });
  await measure("Đổi trạng thái Đang làm", "write", async () => { const t = mine[at++]!; await as_(t.assignee_id)("workspace.task.status.set", { id: t.id, status: "doing" }); });
  await measure("Báo xong (việc tự giao)", "write", async () => { const t = mine[at++]!; await as_(t.assignee_id)("workspace.task.complete", { id: t.id }); });
  await measure("Tạo việc (có list, hạn, ưu tiên)", "write", async (i) => { const l = pick(memberLists, i); await as_(l.user_id)("workspace.task.create", { name: "Việc mới " + i, assignee_id: l.user_id, list_id: l.list_id, priority: "medium", due_date: today }); });
  await measure("Tạo việc gắn dòng deal", "write", async (i) => { await as_(w.mgr)("workspace.task.create", { name: "Việc deal " + i, assignee_id: pick(peopleAll, i), row_table_id: w.dealsTable, row_id: pick(w.dealRows, i * 11), priority: "high", due_date: today }); });
}

/** Focus history for the Workload median (10N): each person with finished tasks gets Focus sessions on up to 300 of them (once; skipped when there are sessions). */
async function seedFocus(owner: pg.Client): Promise<void> {
  const have = ((await owner.query("SELECT count(*)::int AS n FROM ws_focus_sessions")).rows[0] as { n: number }).n;
  if (have > 0) return;
  log("dựng lịch sử Focus (tối đa 300 việc đã xong mỗi người)…");
  await owner.query(`INSERT INTO ws_focus_sessions (id, user_id, task_id, kind, state, started_at, ended_at, active_sec, created_at, updated_at)
    SELECT gen_random_uuid(), x.assignee_id, x.id, 'stopwatch', 'ended', x.completed_at - interval '1 hour' * (1 + random()), x.completed_at, (300 + floor(random() * 7000))::int, x.completed_at, x.completed_at
    FROM (SELECT t.id, t.assignee_id, coalesce(t.completed_at, t.updated_at) AS completed_at, row_number() OVER (PARTITION BY t.assignee_id ORDER BY t.id) AS rn FROM ws_tasks t WHERE t.status = 'done' AND t.assignee_id IS NOT NULL) x WHERE x.rn <= 300`);
  await owner.query("ANALYZE ws_focus_sessions");
}

interface Extras { fieldLists: { list_id: string; owner_id: string; select_id: string; num_id: string; high_option: string }[]; rootTag: string; childTags: string[] }
const cfName = (id: string): string => "cf_" + id.replaceAll("-", "");

/**
 * 10P-B: data for the screens that arrived in round 2 (once; skipped when it exists): custom fields (a select in the Mô tả zone, a number in the Kết quả zone) on 20 lists with a value on EVERY task of the list,
 * and a tag tree (one root with 5 children; ~25% of the tasks carry a child tag, ~5% the root).
 */
async function seedExtras(c: Container, owner: pg.Client, w: World): Promise<Extras> {
  const have = (await owner.query("SELECT d.list_id, d.id, d.type FROM ws_field_defs d WHERE d.name IN ('Mức độ tải', 'Giá trị tải') AND d.deleted_at IS NULL")).rows as { list_id: string; id: string; type: string }[];
  const lists = (await owner.query("SELECT l.id, l.owner_id, (SELECT count(*) FROM ws_tasks t WHERE t.list_id = l.id) AS n FROM ws_lists l WHERE l.tree_id = $1 ORDER BY n DESC, l.id LIMIT 20", [w.mgr])).rows as { id: string; owner_id: string; n: string }[];
  const fieldLists: Extras["fieldLists"] = [];
  if (have.length === 0) {
    log("dựng custom field trên " + lists.length + " list…");
    for (const l of lists) {
      const f = as(c, l.owner_id);
      const sel = await f("workspace.field.create", { list_id: l.id, region: "description", type: "single_select", name: "Mức độ tải", config: { options: [{ name: "Thấp" }, { name: "Vừa" }, { name: "Cao" }] } });
      const num = await f("workspace.field.create", { list_id: l.id, region: "result", type: "number", name: "Giá trị tải" });
      const opts = (sel.config?.options ?? []) as { id: string; name: string }[];
      await owner.query("INSERT INTO ws_field_values (task_id, field_id, round, value) SELECT t.id, $1::uuid, 0, to_jsonb(($3::text[])[1 + floor(random() * 3)::int]) FROM ws_tasks t WHERE t.list_id = $2 ON CONFLICT DO NOTHING", [sel.id, l.id, opts.map((o) => o.id)]);
      await owner.query("INSERT INTO ws_field_values (task_id, field_id, round, value) SELECT t.id, $1::uuid, 0, to_jsonb(floor(random() * 1000)::int) FROM ws_tasks t WHERE t.list_id = $2 ON CONFLICT DO NOTHING", [num.id, l.id]);
    }
    await owner.query("ANALYZE ws_field_values");
  }
  const defs = (await owner.query("SELECT d.list_id, d.id, d.name, d.config FROM ws_field_defs d WHERE d.name IN ('Mức độ tải', 'Giá trị tải') AND d.deleted_at IS NULL")).rows as { list_id: string; id: string; name: string; config: { options?: { id: string; name: string }[] } }[];
  for (const l of lists) {
    const s = defs.find((d) => d.list_id === l.id && d.name === "Mức độ tải");
    const n = defs.find((d) => d.list_id === l.id && d.name === "Giá trị tải");
    if (s && n) fieldLists.push({ list_id: l.id, owner_id: l.owner_id, select_id: s.id, num_id: n.id, high_option: s.config.options!.find((o) => o.name === "Cao")!.id });
  }
  let root = ((await owner.query("SELECT id FROM ws_tags WHERE tree_id = $1 AND name = 'Khách tải' AND parent_id IS NULL AND deleted_at IS NULL", [w.mgr])).rows[0] as { id: string } | undefined)?.id;
  if (!root) {
    log("dựng cây tag…");
    const m = as(c, w.mgr);
    root = (await m("workspace.tag.create", { name: "Khách tải", scope: "shared" })).id as string;
    for (const n of ["Ngân hàng", "Bán lẻ", "Bảo hiểm", "Giáo dục", "Y tế"]) await m("workspace.tag.create", { name: n, scope: "shared", parent_id: root });
    const kids = ((await owner.query("SELECT id FROM ws_tags WHERE parent_id = $1", [root])).rows as { id: string }[]).map((r) => r.id);
    await owner.query("INSERT INTO ws_task_tags (task_id, tag_id) SELECT t.id, ($1::uuid[])[1 + floor(random() * 5)::int] FROM (SELECT id FROM ws_tasks TABLESAMPLE SYSTEM (25)) t ON CONFLICT DO NOTHING", [arr(kids)]);
    await owner.query("INSERT INTO ws_task_tags (task_id, tag_id) SELECT t.id, $1::uuid FROM (SELECT id FROM ws_tasks TABLESAMPLE SYSTEM (5)) t ON CONFLICT DO NOTHING", [root]);
    await owner.query("ANALYZE ws_task_tags");
  }
  const childTags = ((await owner.query("SELECT id FROM ws_tags WHERE parent_id = $1", [root])).rows as { id: string }[]).map((r) => r.id);
  return { fieldLists, rootTag: root, childTags };
}

/** 10P-B: the measures of round 2 (custom fields, advanced filter, totals, Ctrl+K search, the Các list page, the metric source, Workload for comparison). */
async function runExtras(c: Container, owner: pg.Client, w: World, x: Extras): Promise<void> {
  const pick = <T>(a: T[], i: number): T => a[(i + 1000) % a.length]!;
  const team = (await owner.query("SELECT user_id, leader_id FROM org_memberships WHERE leader_id IS NOT NULL")).rows as { user_id: string; leader_id: string }[];
  const callOf = new Map<string, Call>();
  const as_ = (u: string): Call => { let f = callOf.get(u); if (!f) { f = as(c, u); callOf.set(u, f); } return f; };
  const FL = x.fieldLists;
  if (FL.length === 0) throw new Error("Không có list có custom field");
  const adv = { and: [{ field: "priority", op: "in", value: ["high", "medium"] }, { or: [{ field: "tag", op: "in", value: [x.rootTag] }, { field: "due", op: "next_n_days", value: 7 }, { field: "due", op: "last_n_days", value: 3 }] }] };

  // Custom fields: a list that has them (the owner of the list, as the screen is opened by the people who manage it).
  await measure("List có custom field: lọc theo trường chọn", "main", (i) => { const l = pick(FL, i); return as_(l.owner_id)("workspace.task.list", { list_id: l.list_id, status: "all", adv: { and: [{ field: cfName(l.select_id), op: "eq", value: l.high_option }] }, limit: 100 }); });
  await measure("List có custom field: sắp theo trường số", "main", (i) => { const l = pick(FL, i); return as_(l.owner_id)("workspace.task.list", { list_id: l.list_id, status: "all", sort: cfName(l.num_id), dir: "desc", limit: 100 }); });
  await measure("List có custom field: nhóm theo trường (field_groups)", "main", (i) => { const l = pick(FL, i); return as_(l.owner_id)("workspace.task.field_groups", { field_id: l.select_id, list_id: l.list_id, status: "all" }); });
  await measure("List có custom field: giá trị cả list (field.values)", "main", (i) => { const l = pick(FL, i); return as_(l.owner_id)("workspace.field.values", { field_id: l.select_id, list_id: l.list_id, status: "all" }); });
  await measure("List có custom field: mở list (task.list + field.list)", "main", async (i) => { const l = pick(FL, i); const f = as_(l.owner_id); await f("workspace.field.list", { list_id: l.list_id }); await f("workspace.task.list", { list_id: l.list_id, status: "open", limit: 100 }); });

  // Advanced filter: AND/OR, a tag with its children, relative dates.
  await measure("Bộ lọc nâng cao AND/OR + tag gồm con + ngày tương đối (Manager)", "main", () => as_(w.mgr)("workspace.task.list", { status: "open", adv, limit: 50 }));
  await measure("Bộ lọc nâng cao AND/OR + tag gồm con + ngày tương đối (Leader)", "main", (i) => as_(pick(w.leaders, i))("workspace.task.list", { status: "open", adv, limit: 50 }));
  await measure("Bộ lọc nâng cao AND/OR + tag gồm con + ngày tương đối (User)", "main", (i) => as_(pick(w.staff, i))("workspace.task.list", { status: "open", adv, limit: 50 }));
  await measure("Lọc theo tag cha (gồm 5 tag con, Manager)", "main", () => as_(w.mgr)("workspace.task.list", { status: "open", adv: { and: [{ field: "tag", op: "in", value: [x.rootTag] }] }, limit: 50 }));
  await measure("Số việc khớp bộ lọc nâng cao (filter.count, Manager)", "main", () => as_(w.mgr)("workspace.filter.count", { status: "open", adv }));

  // Totals of a column for the same set as the list.
  await measure("Tổng cột (task.totals, Manager, cả cây, bộ lọc nâng cao)", "main", () => as_(w.mgr)("workspace.task.totals", { status: "open", adv, columns: [{ field: "estimate_min", agg: "sum" }, { field: "child_total", agg: "sum" }] }));
  await measure("Tổng cột (task.totals, User, Việc của tôi)", "main", (i) => as_(pick(w.staff, i))("workspace.task.totals", { status: "open", assignee_id: pick(w.staff, i), columns: [{ field: "estimate_min", agg: "sum" }] }));
  await measure("Tổng cột trường số của list (task.totals, cf_)", "main", (i) => { const l = pick(FL, i); return as_(l.owner_id)("workspace.task.totals", { list_id: l.list_id, status: "all", columns: [{ field: cfName(l.num_id), agg: "sum" }, { field: cfName(l.num_id), agg: "avg" }] }); });

  // Ctrl+K.
  await measure("Ctrl+K: workspace.search 'giá' (User)", "search", (i) => as_(pick(w.staff, i))("workspace.search", { q: "giá" }));
  await measure("Ctrl+K: workspace.search 'giá' (Manager)", "search", () => as_(w.mgr)("workspace.search", { q: "giá" }));
  await measure("Ctrl+K: workspace.search 'list tải 1' (Leader)", "search", (i) => as_(pick(w.leaders, i))("workspace.search", { q: "list tải 1" }));
  await measure("Ctrl+K: workspace.search 'khách' (User, cả tag, list, việc)", "search", (i) => as_(pick(w.staff, i))("workspace.search", { q: "khách" }));

  // The Các list page (a lot of lists).
  await measure("Các list: trang 1 (User)", "main", (i) => as_(pick(w.staff, i))("workspace.list.overview", {}));
  await measure("Các list: trang 1 (Manager, 1.000 list)", "main", () => as_(w.mgr)("workspace.list.overview", {}));
  await measure("Các list: Manager sắp theo cờ", "main", () => as_(w.mgr)("workspace.list.overview", { sort: "flags" }));
  await measure("Các list: Manager nhóm theo trạng thái", "main", () => as_(w.mgr)("workspace.list.overview", { sort: "status" }));
  await measure("Các list: Leader lọc cờ cần chú ý", "main", (i) => as_(pick(w.leaders, i))("workspace.list.overview", { flag: "cold" }));

  // The metric source workhub:tasks: one chart, count by person.
  await measure("Nguồn chỉ số Việc: đếm việc theo người nhận (Manager)", "main", () => as_(w.mgr)("metrics.query", { metric: { name: "Việc", source: "workhub:tasks", measure: { agg: "count" }, group_by: ["Người nhận"] } }));
  // Cold every time: each lap has another filter (always true), so the answer cache never has it (the cost after any change of a task).
  await measure("Nguồn chỉ số Việc: Manager, cache lạnh mỗi lượt", "main", (i) => as_(w.mgr)("metrics.query", { metric: { name: "Việc", source: "workhub:tasks", measure: { agg: "count" }, group_by: ["Người nhận"], filter: { and: [{ field: "Số lần dời hạn", op: "gte", value: -1 - i }] } } }));
  await measure("Nguồn chỉ số Việc: đếm việc theo người nhận (Leader)", "main", (i) => as_(pick(w.leaders, i))("metrics.query", { metric: { name: "Việc", source: "workhub:tasks", measure: { agg: "count" }, group_by: ["Người nhận"] } }));
  await measure("Nguồn chỉ số Việc: việc Xong theo người (User)", "main", (i) => as_(pick(w.staff, i))("metrics.query", { metric: { name: "Việc", source: "workhub:tasks", measure: { agg: "count" }, group_by: ["Người nhận"], filter: { and: [{ field: "Trạng thái", op: "eq", value: "Xong" }] } } }));
  void team;
}

// ---- 10S: Tài liệu của list (design 2.5, 12.2) -----------------------------------------------------------------------------------------------------
const DOCS = num("LOADTEST_DOCS", 50_000);
const VOCAB = ["báo", "cáo", "tháng", "khách", "hàng", "hợp", "đồng", "giá", "doanh", "thu", "kế", "hoạch", "quý", "tuần", "dự", "án", "phê", "duyệt", "bảng", "tổng", "hợp", "chính", "sách", "com", "deal", "đối", "tác", "thanh", "toán", "nghiệm", "thu", "triển", "khai", "mục", "tiêu", "kết", "quả", "phân", "tích", "thị", "trường", "đề", "xuất", "biên", "bản", "họp", "nhân", "sự", "đào", "tạo"];

interface DocWorld { bigList: string; lists: string[]; hiddenFrom: string; outsider: string; member: string; leader: string }

/** 50.000 tài liệu: một list lớn 10.000 + các list 1.000; 10% là file có văn bản trích (1 KB–100 KB chữ), còn lại link Drive; 10% đính kèm của việc; 5% ẩn với một người, 5% thêm một người ngoài list. */
async function seedDocs(owner: pg.Client, w: World): Promise<DocWorld> {
  const have = Number(((await owner.query("SELECT count(*) n FROM ws_list_docs")).rows[0] as { n: string }).n);
  const lists = (await owner.query("SELECT l.id, (SELECT user_id FROM ws_list_members m WHERE m.list_id = l.id AND m.role = 'manager' LIMIT 1) AS mgr FROM ws_lists l WHERE l.tree_id = $1 AND l.kind = 'team' AND EXISTS (SELECT 1 FROM ws_list_members m WHERE m.list_id = l.id AND m.role = 'manager') ORDER BY l.id LIMIT 60", [w.mgr])).rows as { id: string; mgr: string }[];
  if (lists.length < 41) throw new Error("cần ít nhất 41 list team có Quản lý list");
  const big = lists[0]!;
  const plan = [{ l: big, n: Math.round(DOCS / 5) }, ...lists.slice(1, 1 + Math.ceil((DOCS * 0.8) / 1000)).map((l) => ({ l, n: 1000 }))];
  if (have < DOCS / 2) {
    log("dựng " + DOCS + " tài liệu trên " + plan.length + " list (10% có văn bản)…");
    for (const { l, n } of plan) {
      await owner.query(`
        WITH g AS (SELECT gs, gen_random_uuid() AS did, gen_random_uuid() AS fid, gen_random_uuid() AS wid, (gs % 10 = 0) AS is_file, gs % 10 = 5 AS on_task FROM generate_series(1, $2::int) gs),
        tk AS (SELECT array_agg(id) AS ids FROM (SELECT id FROM ws_tasks WHERE list_id = $1::uuid ORDER BY id LIMIT 200) q),
        fd AS (INSERT INTO file_docs (id, current_file_id, last_version, created_by, updated_by) SELECT did, fid, 1, $3::uuid, $3::uuid FROM g WHERE is_file),
        ff AS (INSERT INTO files (id, owner_id, storage_key, filename, content_type, size_bytes, status, doc_id, doc_version, created_by, updated_by)
          SELECT fid, $3::uuid, 'loadtest/' || fid, 'bao-cao-' || gs || '.txt', 'text/plain', 5000, 'ready', did, 1, $3::uuid, $3::uuid FROM g WHERE is_file),
        ft AS (INSERT INTO file_texts (file_id, status, body, truncated, extracted_at, tsv)
          SELECT fid, 'done', b, false, now(), to_tsvector('soe_simple', b) FROM (
            SELECT fid, repeat((SELECT string_agg(($4::text[])[1 + floor(random() * ${VOCAB.length})::int], ' ') FROM generate_series(1, 150 + (g.gs % 3)) k WHERE g.gs > 0), 1 + floor(random() * 100)::int) || ' hồ-sơ-' || gs AS b
            FROM g WHERE is_file) s)
        INSERT INTO ws_list_docs (id, list_id, task_id, region, kind, file_doc_id, drive_url, name, note, drive_file_id, drive_mime, drive_icon, created_by, updated_by, created_at, updated_at)
        SELECT did, CASE WHEN on_task THEN NULL ELSE $1::uuid END, CASE WHEN on_task THEN (SELECT ids[1 + (g.gs % 200)] FROM tk) END, CASE WHEN on_task THEN 'description' END,
          CASE WHEN is_file THEN 'file' ELSE 'drive' END, CASE WHEN is_file THEN did END, CASE WHEN NOT is_file THEN 'https://drive.google.com/file/d/' || wid END,
          'Báo cáo tháng ' || gs || ' khu vực ' || (gs % 17), CASE WHEN gs % 50 = 0 THEN 'ghi chú đặc biệt ' || gs END,
          CASE WHEN NOT is_file THEN wid::text END, CASE WHEN NOT is_file THEN 'application/pdf' END, CASE WHEN NOT is_file THEN 'pdf' END,
          $3::uuid, $3::uuid, now() - (random() * 400 || ' days')::interval, now() - (random() * 400 || ' days')::interval
        FROM g`, [l.id, n, l.mgr, arr(VOCAB)]);
    }
    // Rights: 5% of the big list hidden from one member, 5% open to an outsider (same tree, not a member).
  }
  await owner.query("INSERT INTO ws_list_members (list_id, user_id, role) SELECT $1::uuid, u, 'member' FROM unnest($2::uuid[]) u ON CONFLICT DO NOTHING", [big.id, arr(w.staff.slice(0, 3))]);
  const m = (await owner.query("SELECT user_id FROM ws_list_members WHERE list_id = $1 AND role = 'member' ORDER BY user_id LIMIT 2", [big.id])).rows as { user_id: string }[];
  const hiddenFrom = m[0]?.user_id ?? w.staff[0]!;
  const member = m[1]?.user_id ?? w.staff[1]!;
  const outsider = ((await owner.query("SELECT u.id FROM users u JOIN org_memberships o ON o.user_id = u.id WHERE o.manager_id = $1 AND u.roles @> ARRAY['user']::text[] AND NOT EXISTS (SELECT 1 FROM ws_list_members x WHERE x.list_id = $2 AND x.user_id = u.id) ORDER BY u.id LIMIT 1", [w.mgr, big.id])).rows[0] as { id: string }).id;
  const nperm = Number(((await owner.query("SELECT count(*) n FROM ws_doc_perms")).rows[0] as { n: string }).n);
  if (nperm === 0) {
    await owner.query("INSERT INTO ws_doc_perms (doc_id, user_id, kind, added_by) SELECT id, $2::uuid, 'hide', $3::uuid FROM ws_list_docs WHERE list_id = $1::uuid AND deleted_at IS NULL AND created_by <> $2::uuid AND (hashtext(id::text) % 20) = 0 ON CONFLICT DO NOTHING", [big.id, hiddenFrom, plan[0]!.l.mgr]);
    await owner.query("INSERT INTO ws_doc_perms (doc_id, user_id, kind, added_by) SELECT id, $2::uuid, 'view', $3::uuid FROM ws_list_docs WHERE list_id = $1::uuid AND deleted_at IS NULL AND (hashtext(id::text) % 20) = 1 ON CONFLICT DO NOTHING", [big.id, outsider, plan[0]!.l.mgr]);
  }
  log("VACUUM ANALYZE tài liệu…");
  await owner.query("VACUUM (ANALYZE) ws_list_docs, ws_doc_perms, file_docs, files, file_texts");
  const c = (await owner.query("SELECT (SELECT count(*) FROM ws_list_docs) docs, (SELECT count(*) FROM file_texts WHERE status = 'done') texts, (SELECT pg_size_pretty(pg_total_relation_size('file_texts'))) size, (SELECT count(*) FROM ws_doc_perms) perms")).rows[0];
  log("tài liệu: " + JSON.stringify(c));
  return { bigList: big.id, lists: plan.map((p) => p.l.id), hiddenFrom, outsider, member, leader: big.mgr ?? w.mgr } as DocWorld;
}

async function runDocs(c: Container, owner: pg.Client, w: World, d: DocWorld): Promise<void> {
  const as_ = (u: string): Call => as(c, u);
  const pick = <T,>(a: T[], i: number): T => a[(i + 1000) % a.length]!;
  const listsOf = (await owner.query("SELECT m.list_id, m.user_id FROM ws_list_members m WHERE m.list_id = ANY($1::uuid[]) AND m.role IN ('manager','member')", [arr(d.lists)])).rows as { list_id: string; user_id: string }[];
  // the first page (limit 100), and the page after a cursor
  await measure("Tài liệu: list lớn (10.000), trang 1, thành viên", "main", () => as_(d.member)("workspace.doc.list", { list_id: d.bigList, limit: 100 }));
  await measure("Tài liệu: list thường (1.000), trang 1", "main", (i) => { const m = pick(listsOf, i * 7); return as_(m.user_id)("workspace.doc.list", { list_id: m.list_id, limit: 100 }); });
  let cursor: string | undefined;
  { const p = await as_(d.member)("workspace.doc.list", { list_id: d.bigList, limit: 100 }); cursor = p.nextCursor; }
  await measure("Tài liệu: list lớn, trang sau (cursor)", "main", () => as_(d.member)("workspace.doc.list", { list_id: d.bigList, limit: 100, cursor }));
  await measure("Tài liệu: lọc theo loại file (list lớn)", "main", () => as_(d.member)("workspace.doc.list", { list_id: d.bigList, kind: "file", limit: 100 }));
  await measure("Tài liệu: quyền riêng, người bị ẩn 5% (list lớn)", "main", () => as_(d.hiddenFrom)("workspace.doc.list", { list_id: d.bigList, limit: 100 }));
  const shared = ((await owner.query("SELECT doc_id FROM ws_doc_perms WHERE user_id = $1 AND kind = 'view' LIMIT 1", [d.outsider])).rows[0] as { doc_id: string }).doc_id;
  await measure("Tài liệu: người ngoài list được thêm mở tài liệu (doc.get)", "main", () => as_(d.outsider)("workspace.doc.get", { id: shared }));
  await measure("Tìm tài liệu theo tên trong list lớn", "search", (i) => as_(d.member)("workspace.doc.search", { q: "bao cao thang " + (1 + (i + 61) * 13 % 9000), list_id: d.bigList, limit: 20 }));
  await measure("Tìm tài liệu theo tên, mọi list (member)", "search", (i) => as_(d.member)("workspace.doc.search", { q: "bao cao thang " + (1 + (i + 61) * 17 % 900) + " khu vuc", limit: 20 }));
  await measure("Tìm tài liệu theo ghi chú", "search", (i) => as_(d.member)("workspace.doc.search", { q: "ghi chu dac biet " + (50 * (1 + (i + 61) % 18)), limit: 20 }));
  await measure("Tìm tài liệu theo nội dung, trong list lớn", "search", () => as_(d.member)("workspace.doc.search", { q: "hợp đồng phê duyệt", list_id: d.bigList, limit: 20 }));
  await measure("Tìm tài liệu theo nội dung, mọi list", "search", () => as_(d.member)("workspace.doc.search", { q: "hợp đồng phê duyệt", limit: 20 }));
  await measure("Tìm tài liệu theo nội dung, từ hiếm (hồ-sơ-n)", "search", (i) => as_(d.member)("workspace.doc.search", { q: "hồ-sơ-" + (10 * (1 + (i + 61) % 900)), limit: 20 }));
  await measure("Tìm tài liệu theo nội dung, người bị ẩn 5%", "search", () => as_(d.hiddenFrom)("workspace.doc.search", { q: "hợp đồng phê duyệt", limit: 20 }));
  await measure("Tìm tài liệu theo nội dung, người được thêm", "search", () => as_(d.outsider)("workspace.doc.search", { q: "hợp đồng phê duyệt", limit: 20 }));
  await measure("Ctrl+K có nguồn tài liệu: 'báo cáo tháng' (member)", "search", () => as_(d.member)("workspace.search", { q: "báo cáo tháng" }));
  await measure("Ctrl+K nhóm tài liệu: nội dung (member)", "search", () => as_(d.member)("workspace.search", { q: "hợp đồng phê duyệt", groups: "docs" }));
  await measure("Ctrl+K nhóm tài liệu (Manager)", "search", () => as_(w.mgr)("workspace.search", { q: "báo cáo tháng", groups: "docs" }));
}

async function main(): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  const skip = arg("skip-seed");
  if (!skip) {
    await admin.query("DROP DATABASE IF EXISTS " + DB + " WITH (FORCE)");
    await admin.query("CREATE DATABASE " + DB);
  }
  const ver = (await admin.query("SELECT current_setting('shared_buffers') sb, current_setting('work_mem') wm, current_setting('max_parallel_workers_per_gather') mp, version() v")).rows[0] as Record<string, string>;
  log("Postgres: shared_buffers " + ver.sb + ", work_mem " + ver.wm + ", parallel/gather " + ver.mp + " (" + ver.v!.slice(0, 40) + ")");
  await admin.end();
  // Also on data that is already built (--skip-seed): the database may be behind the newest migration (10P-B).
  await runMigrations({ url: ownerUrl.toString(), appPassword: PASS, appRole: ROLE });
  process.env.DATABASE_URL = appUrl.toString();
  process.env.NODE_ENV = "development";
  const c = createContainer({ queryGuard: false, DB_POOL_MAX: 4, LOG_LEVEL: "warn" } as never, "load-test");
  const owner = new pg.Client({ connectionString: ownerUrl.toString() });
  await owner.connect();
  try {
    let w: World;
    if (skip) {
      const ids = async (role: string): Promise<string[]> => ((await owner.query("SELECT id FROM users WHERE roles @> ARRAY[$1]::text[] ORDER BY created_at", [role])).rows as { id: string }[]).map((r) => r.id);
      const dealsTable = ((await owner.query("SELECT id FROM dh_tables WHERE role_set = 'deals' LIMIT 1")).rows[0] as { id: string }).id;
      const dealRows = ((await owner.query("SELECT DISTINCT row_id FROM ws_tasks WHERE row_id IS NOT NULL LIMIT 20000")).rows as { row_id: string }[]).map((r) => r.row_id);
      w = { mgr: (await ids("manager"))[0]!, leaders: await ids("leader"), staff: await ids("user"), dealsTable, dealRows, lists: [] };
    } else w = await seed(c, owner);
    const counts = (await owner.query("SELECT (SELECT count(*) FROM ws_tasks) tasks, (SELECT count(*) FROM ws_tasks WHERE status IN ('todo','doing','review')) open, (SELECT count(*) FROM ws_lists) lists, (SELECT pg_size_pretty(pg_total_relation_size('ws_tasks'))) size")).rows[0];
    log("dữ liệu: " + JSON.stringify(counts));
    if (arg("docs-only")) {
      await runDocs(c, owner, w, await seedDocs(owner, w));
    } else {
      await seedFocus(owner);
      const x = await seedExtras(c, owner, w);
      await run(c, owner, w);
      await runExtras(c, owner, w, x);
      await runDocs(c, owner, w, await seedDocs(owner, w));
    }
    const bad = stats.filter((s) => s.p95 > s.limit);
    log(bad.length ? "TRƯỢT " + bad.length + "/" + stats.length + " phép đo: " + bad.map((b) => b.name).join("; ") : "ĐẠT cả " + stats.length + " phép đo");
    process.exitCode = bad.length ? 1 : 0;
  } finally {
    await owner.end();
    await c.db.close();
  }
}
main().catch((e) => { console.error(e); process.exit(2); });
