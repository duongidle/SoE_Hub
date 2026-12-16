import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13A-2: the trial run runs the steps on one transaction and rolls it back (design module13 8.5). Invented data only. */
let t: TestApp;
let org: Org;
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
});
afterAll(async () => {
  await t.close();
});
const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const edge = (source: string, target: string) => ({ source, target, handle: null });
const count = async (q: ReturnType<typeof sql>) => ((await t.c.db.db.execute(q)).rows[0] as { n: number }).n;
const nm = () => `T ${randomUUID().slice(0, 6)}`;

describe("automation.draft.test", () => {
  it("runs a draft for real (reads, writes, notices) and leaves nothing behind", async () => {
    const u = as(t, org.userA1.id);
    const a = await makeTable(u, { columns: [{ name: "Tên", type: "text" }] });
    const b = await makeTable(u, { columns: [{ name: "Tên", type: "text" }] });
    const row = await u("datahub.row.create", { table_id: a.tableId, data: { [a.cols["Tên"]!.key]: "Mẫu" } });
    const flow = {
      nodes: [
        node("t1", "trigger.row.created", { table_id: a.tableId }),
        node("n1", "data.row.create", { table_id: b.tableId, values: { [b.cols["Tên"]!.key]: { mode: "fixed", value: "x" } } }),
        node("n2", "notify.send", { recipients: [{ kind: "user", user_id: org.userA1.id }], title: "Thử", body: "{n1.row_id}" }),
      ],
      edges: [edge("t1", "n1"), edge("n1", "n2")],
    };
    const d = await u("automation.automation.create", { kind: "personal", name: nm(), flow });
    const q = (what: string, tbl: string, col: string, id: string) => count(sql.raw(`SELECT count(*)::int AS n FROM ${tbl} WHERE /*scope:system*/ ${col} = '${id}'`));
    const snap = async () => ({
      rows: await q("rows", "dh_rows", "table_id", b.tableId),
      notes: await q("notes", "notifications", "user_id", org.userA1.id),
      runs: await q("runs", "automation_runs", "automation_id", d.id),
    });
    const before = await snap();
    const r = await u("automation.draft.test", { id: d.id, sample: { row_id: row.id } });
    expect(r.rolled_back).toBe(true);
    expect(r.status).toBe("succeeded");
    expect(r.steps.map((x: { node_id: string; status: string }) => [x.node_id, x.status])).toEqual([["t1", "succeeded"], ["n1", "succeeded"], ["n2", "succeeded"]]);
    expect(r.steps[1].output.row_id).toBeTruthy();
    const after = await snap();
    expect(after).toEqual(before);
  });

  it("only the path to one node runs; a failing step is reported; others cannot test it", async () => {
    const u = as(t, org.userA1.id);
    const a = await makeTable(u, { columns: [{ name: "Tên", type: "text" }] });
    const flow = {
      nodes: [node("t1", "trigger.row.created", { table_id: a.tableId }), node("n1", "logic.set_variable", { variables: [{ name: "x", value: { mode: "fixed", value: 1 } }] }), node("n2", "data.row.delete", { table_id: a.tableId, row_id: { mode: "fixed", value: randomUUID() } })],
      edges: [edge("t1", "n1"), edge("n1", "n2")],
    };
    const d = await u("automation.automation.create", { kind: "personal", name: nm(), flow });
    const upTo = await u("automation.draft.test", { id: d.id, sample: {}, node_id: "n1" });
    expect(upTo.steps.map((x: { node_id: string }) => x.node_id)).toEqual(["t1", "n1"]);
    const full = await u("automation.draft.test", { id: d.id, sample: {} });
    expect(full.status).toBe("failed");
    expect(full.steps.at(-1).status).toBe("failed");
    expect(full.steps.at(-1).hint).toMatchObject({ action: expect.any(String), text: expect.any(String) });
    expect(full.steps.at(-1).hint.suggestions.length).toBeGreaterThan(0);
    // a failed step still says what it meant to do: its settings with the variables filled in
    expect(full.steps.at(-1).input).toMatchObject({ table_id: a.tableId });
    expect(full.steps[0].hint).toBeNull();
    await expect(as(t, org.userA2.id)("automation.draft.test", { id: d.id })).rejects.toBeTruthy();
  });
});
