import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";

/**
 * Làm sạch DB dev để dựng hệ thống test (design/du-lieu-he-thong-test.md mục 1).
 *   pnpm --filter @soe/api test-system:reset            xem trước (chỉ đếm, không xoá)
 *   pnpm --filter @soe/api test-system:reset --yes      xoá thật
 * Xoá mọi dữ liệu nghiệp vụ (datahub, bảng, dòng, lịch sử dòng, view, dashboard, form, onboarding, knowledge, AI Hub, thông báo,
 * nhắc hẹn, feedback, tuỳ chọn người dùng, token AI, file, nhật ký, outbox, job). GIỮ tài khoản, mật khẩu, phiên, vai trò, cây tổ chức,
 * quyền bổ sung, cấu hình hệ thống, hạn mức datahub, lịch (cron) của hàng đợi. Không DROP bảng: TRUNCATE một lần toàn bộ nhóm bảng
 * nghiệp vụ (các bảng giữ chỉ có khoá ngoại tới users, không bảng nghiệp vụ nào được giữ lại tham chiếu tới bảng bị xoá).
 * Cần DATABASE_MIGRATE_URL (chủ schema, siêu người dùng: tắt trigger chỉ-thêm của nhật ký/lịch sử dòng trong giao dịch này).
 * Từ chối chạy trên DB `soe_hub_test` và `soe_hub_e2e` (DB của vitest và e2e). Sao lưu trước: pg_dump ra ../SoE_hub_backups/.
 */
const KEEP = new Set(["users", "org_memberships", "user_permissions", "sessions", "auth_codes", "system_settings", "service_accounts", "dh_user_limits", "notification_settings"]);
const PGBOSS_CLEAR = ["pgboss.job", "pgboss.job_common", "pgboss.job_dependency", "pgboss.warning", "pgboss.bam"];

export async function resetTestSystem(yes: boolean): Promise<void> {
  const url = process.env.DATABASE_MIGRATE_URL;
  if (!url) throw new Error("Thiếu DATABASE_MIGRATE_URL.");
  const dbName = new URL(url).pathname.slice(1);
  if (dbName.startsWith("soe_hub_test") || dbName === "soe_hub_e2e") throw new Error(`Từ chối: ${dbName} là DB của vitest/e2e.`);
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const tables = (await client.query<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows.map((r) => r.t).filter((t) => !KEEP.has(t));
    const all = [...tables.map((t) => `public.${t}`), ...PGBOSS_CLEAR];
    // an toàn khoá ngoại: bảng giữ không được tham chiếu bảng bị xoá
    const bad = (await client.query<{ a: string; b: string }>(`SELECT conrelid::regclass::text AS a, confrelid::regclass::text AS b FROM pg_constraint WHERE contype = 'f' AND conrelid::regclass::text = ANY($1) AND confrelid::regclass::text = ANY($2)`, [[...KEEP], tables.map((t) => t)])).rows;
    if (bad.length) throw new Error(`Bảng giữ tham chiếu bảng bị xoá: ${JSON.stringify(bad)}`);
    const others = (await client.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state <> 'idle' AND backend_type = 'client backend'")).rows[0]!.n;
    console.log(`DB: ${dbName}; ${tables.length} bảng nghiệp vụ sẽ bị xoá; giữ: ${[...KEEP].join(", ")}`);
    const nViews = (await client.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_views WHERE schemaname = 'dh_views'")).rows[0]!.n;
    console.log(`  view SQL (schema dh_views): ${nViews}`);
    for (const t of all) {
      const n = (await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${t}`)).rows[0]!.n;
      if (Number(n) > 0) console.log(`  ${t}: ${n} dòng`);
    }
    if (others > 0) throw new Error(`Còn ${others} kết nối đang chạy lệnh trên DB này (worker/api?). Dừng worker trước.`);
    if (!yes) { console.log("Chỉ xem trước. Thêm --yes để xoá."); return; }
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = replica"); // tắt trigger chỉ-thêm / chống TRUNCATE của audit_log, row_history, snapshots
    await client.query(`TRUNCATE ${all.join(", ")} RESTART IDENTITY`);
    // view SQL của từng bảng (schema dh_views, do soe_dh_regenerate_view tạo): bảng đã xoá thì view cũng bỏ, không thì lần dựng lại báo "already exists"
    await client.query("DO $$ DECLARE v text; BEGIN FOR v IN SELECT viewname FROM pg_views WHERE schemaname = 'dh_views' LOOP EXECUTE format('DROP VIEW dh_views.%I', v); END LOOP; END $$");
    await client.query("COMMIT");
    const dir = join(process.cwd(), process.env.STORAGE_LOCAL_DIR ?? ".local-storage");
    if (existsSync(dir)) for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true, force: true });
    console.log("Đã làm sạch dữ liệu nghiệp vụ.");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    await client.end();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await resetTestSystem(process.argv.includes("--yes"));
