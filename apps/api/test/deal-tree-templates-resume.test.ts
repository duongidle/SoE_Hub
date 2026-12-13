import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { drainOutbox, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";

/** ensureTreeTemplates (module4 "Lỗi phát hiện khi dựng dữ liệu demo"): a build that fails leaves nothing; a half-built table (no columns) is finished; an edited table is left alone. Tree B. */
let t: TestApp;
let org: Org;
const db = () => t.c.db.db;
const col = (name: string, extra: Record<string, unknown> = {}) => ({ name, type: "text", ...extra });
const table = (name: string, columns: unknown[], extra: Record<string, unknown> = {}) => ({ name, kind: "shared", member_permission: "view", columns, ...extra });
const set = (...tables: unknown[]) => tables as never;
const templates = async () => ((await db().execute(sql`SELECT name FROM dh_templates WHERE /*scope:system*/ manager_id = ${org.mgrB.id}::uuid AND scope = 'tree' AND deleted_at IS NULL ORDER BY name`)).rows as { name: string }[]).map((r) => r.name);
const masterOf = async (name: string) => ((await db().execute(sql`SELECT master_table_id FROM dh_templates WHERE /*scope:system*/ manager_id = ${org.mgrB.id}::uuid AND scope = 'tree' AND deleted_at IS NULL AND name = ${name}`)).rows[0] as { master_table_id: string }).master_table_id;
const liveNames = async (tableId: string) => ((await db().execute(sql`SELECT name FROM dh_columns WHERE /*scope:system*/ table_id = ${tableId}::uuid AND deleted_at IS NULL ORDER BY position`)).rows as { name: string }[]).map((r) => r.name);

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.mgrB.id);
});
afterAll(async () => {
  await t.close();
});

describe("ensureTreeTemplates: dựng cây dở", () => {
  it("lỗi giữa chừng thì không để lại bảng nào (một giao dịch)", async () => {
    const bad = set(table("Bảng một", [col("A"), col("B")]), table("Bảng hai", [col("C"), col("D", { role: "khong_co_vai_tro" })], { role_set: "deals" }));
    await expect(ensureTreeTemplates(db(), workerEmit(db()), org.mgrB.id, bad)).rejects.toThrow();
    expect(await templates()).toEqual([]);
  });

  it("bảng dựng dở (còn 0 cột của bộ) được bù đủ khi chạy lại; chạy lần nữa không đổi gì", async () => {
    const good = set(table("Bảng một", [col("A"), col("B", { hidden: true })]), table("Bảng hai", [col("C"), col("D")]));
    expect(await ensureTreeTemplates(db(), workerEmit(db()), org.mgrB.id, good)).toEqual(["Bảng một", "Bảng hai"]);
    await drainOutbox(t);
    const two = await masterOf("Bảng hai");
    // an older failed run left the table with no column of the set
    await db().execute(sql`DELETE FROM dh_columns WHERE /*scope:system*/ table_id = ${two}::uuid AND name IN ('C', 'D')`);
    expect(await liveNames(two)).not.toContain("C");
    expect(await ensureTreeTemplates(db(), workerEmit(db()), org.mgrB.id, good)).toEqual(["Bảng hai"]);
    expect(await liveNames(two)).toEqual(expect.arrayContaining(["C", "D"]));
    expect(await ensureTreeTemplates(db(), workerEmit(db()), org.mgrB.id, good)).toEqual([]);
    const cols = await liveNames(two);
    expect(cols.filter((n) => n === "C")).toHaveLength(1);
    expect(await templates()).toEqual(["Bảng hai", "Bảng một"]);
  });

  it("bảng Manager đã sửa (xoá một cột) không bị thêm lại cột", async () => {
    const good = set(table("Bảng một", [col("A"), col("B", { hidden: true })]), table("Bảng hai", [col("C"), col("D")]));
    const one = await masterOf("Bảng một");
    await db().execute(sql`UPDATE dh_columns SET deleted_at = now() WHERE /*scope:system*/ table_id = ${one}::uuid AND name = 'A' AND deleted_at IS NULL`);
    expect(await ensureTreeTemplates(db(), workerEmit(db()), org.mgrB.id, good)).toEqual([]);
    expect(await liveNames(one)).not.toContain("A");
  });
});
