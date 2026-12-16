import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { as, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { resetSpamState } from "../src/modules/form";

/** Response summary by question kind (V1.2-F): levels of a rating/scale, yes/no of a checkbox, range of a date, files, people. Fake data only. */

let t: TestApp;
let org: Org;
let a: ReturnType<typeof as>; // the owner of the forms
let u: ReturnType<typeof as>; // a person who fills them
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.userA2.id);
  a = as(t, org.userA1.id, "web");
  u = as(t, org.userA2.id, "web");
});
afterAll(async () => {
  await t.close();
});
beforeEach(() => resetSpamState());

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
const cfgOf = (blocks: unknown[]) => ({ schema: "soe-form/1", title: "Form", description: "", appearance: {}, blocks });
async function setup(blocks: unknown[]) {
  const dh = await a("datahub.datahub.create", { name: `DH ${randomUUID().slice(0, 8)}` });
  const f = await a("form.form.create", { name: `Form ${randomUUID().slice(0, 6)}`, datahub_id: dh.id });
  await a("form.form.save_draft", { form_id: f.id, config: cfgOf(blocks) });
  await a("form.question.create_columns", { form_id: f.id });
  await a("form.form.publish", { form_id: f.id });
  return { id: f.id as string, code: f.code as string, tableId: f.table_id as string };
}
const submit = async (code: string, answers: Record<string, unknown>) => (await u("form.response.submit", { code, answers, attempt_id: randomUUID() })).row_id as string;
const byId = (sm: any) => Object.fromEntries((sm.questions as { question_id: string }[]).map((z) => [z.question_id, z])) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
/** Column key of a question (the form writes it there). */
const keyOf = async (formId: string, qid: string) => {
  const r = await t.c.db.db.execute(sql`SELECT /*scope:system*/ b->>'column_id' AS k FROM forms f, jsonb_array_elements(f.draft->'blocks') b WHERE f.id = ${formId}::uuid AND b->>'id' = ${qid}`);
  return (r.rows[0] as { k: string }).k;
};
/** Writes a cell straight into the row (a shape the form does not send, or files without an upload). */
const setCell = (rowId: string, key: string, value: unknown) => t.c.db.db.execute(sql`UPDATE dh_rows SET data = data || jsonb_build_object(${key}::text, ${JSON.stringify(value)}::jsonb) WHERE /*scope:system*/ id = ${rowId}::uuid`);

const KINDS = [
  q("k", "single_select", { options: [{ label: "Có" }, { label: "Không" }] }),
  q("r", "rating"),
  q("sc", "scale", { scale: { min: 0, max: 3 } }),
  q("cb", "checkbox"),
  q("cc", "checkbox", { show_if: { field: "k", op: "eq", value: "Có" } }),
  q("d", "date"),
  q("f", "attachment"),
  q("e", "email"),
];

describe("form.response.summary by question kind", () => {
  it("rating / scale levels (every step, 0 too), checkbox yes/no (a condition-hidden box is not a no), date range, file count, latest email; question gives the same", async () => {
    const x = await setup(KINDS);
    const r1 = await submit(x.code, { k: "Có", r: 5, sc: 0, cb: true, cc: true, d: "2026-01-05", e: "mot@vidu.vn" });
    const r2 = await submit(x.code, { k: "Có", r: 5, sc: 3, cb: false, cc: false, d: "2026-03-01" });
    await submit(x.code, { k: "Không", r: 3, cc: true, d: "2025-12-31" }); // cc is hidden here: the server drops it
    await submit(x.code, { k: "Có", e: "hai@vidu.vn" }); // cc shown but left untouched: nothing stored
    const fk = await keyOf(x.id, "f");
    await setCell(r1, fk, [randomUUID(), randomUUID(), randomUUID()]);
    await setCell(r2, fk, [randomUUID()]);

    const sm = await a("form.response.summary", { form_id: x.id });
    expect(sm.total).toBe(4);
    const by = byId(sm);
    expect(by.r).toMatchObject({ answered: 3, number: { avg: 4.33, min: 3, max: 5 } });
    expect(by.r.levels).toEqual([
      { value: 1, count: 0, percent: 0 }, { value: 2, count: 0, percent: 0 }, { value: 3, count: 1, percent: 33.33 },
      { value: 4, count: 0, percent: 0 }, { value: 5, count: 2, percent: 66.67 },
    ]);
    expect(by.sc.levels).toEqual([{ value: 0, count: 1, percent: 50 }, { value: 1, count: 0, percent: 0 }, { value: 2, count: 0, percent: 0 }, { value: 3, count: 1, percent: 50 }]);
    // asked of everyone: every response without a tick is a no (r2 unticked it, r3 and r4 never ticked)
    expect(by.cb.yes_no).toEqual({ yes: 1, no: 3 });
    // behind a condition: only a stored false is a no (r3 never saw it, r4 left it untouched)
    expect(by.cc.yes_no).toEqual({ yes: 1, no: 1 });
    // the card's count is the bar's yes + no (not only the stored ticks)
    expect(by.cb.answered).toBe(4);
    expect(by.cc.answered).toBe(2);
    expect(by.d.range).toEqual({ min: "2025-12-31", max: "2026-03-01" });
    expect(by.f).toMatchObject({ answered: 2, files: 4 });
    expect(by.e.latest).toEqual(["hai@vidu.vn", "mot@vidu.vn"]);
    for (const k of ["r", "cb", "d", "f", "e"]) for (const f of ["levels", "yes_no", "range", "files", "people"]) if (!(k === "r" && f === "levels") && !(k === "cb" && f === "yes_no") && !(k === "d" && f === "range") && !(k === "f" && f === "files")) expect(by[k][f]).toBeUndefined();

    // the question view carries the very same statistics
    for (const qid of ["r", "sc", "cb", "cc", "d", "f"]) {
      const one = await a("form.response.question", { form_id: x.id, question_id: qid });
      const { answers: _a, next_cursor: _n, total: _t, ...stat } = one;
      expect(stat).toEqual(by[qid]);
    }
    expect((await a("form.response.question", { form_id: x.id, question_id: "cc" })).answers.map((z: { value: unknown }) => z.value).sort()).toEqual([false, true]);
    expect((await fails(u("form.response.question", { form_id: x.id, question_id: "r" }))).code).toBe("not_found");
  });

  it("people: top 5 by count then name, the rest as a count, both cell shapes (one id, a list of { id, attrs })", async () => {
    const x = await setup([q("p", "user")]);
    const ids: string[] = [];
    for (let n = 0; n < 6; n++) ids.push(await submit(x.code, { p: org.userA1.id })); // the form only takes members of the table
    // other people written straight into the cells (the summary reads whatever the column holds); one cell in the list shape
    // of a people column with attributes: two more people, counted once each
    const pk = await keyOf(x.id, "p");
    const others = [org.mgrA, org.admin, org.leaderB, org.userB1];
    for (const [n, p] of others.entries()) await setCell(ids[n + 2]!, pk, p.id);
    await setCell(ids[2]!, pk, [{ id: org.leaderA.id, attrs: {} }, { id: org.mgrB.id, attrs: {} }]);

    const sm = await a("form.response.summary", { form_id: x.id });
    const p = byId(sm).p;
    expect(p.answered).toBe(6);
    // counts: userA1 2; admin, leaderB, userB1, leaderA, mgrB 1 each (mgrA was replaced by the list)
    const ones = [org.admin, org.leaderB, org.userB1, org.leaderA, org.mgrB].map((z) => z.name).sort((m, n) => m.localeCompare(n));
    expect(p.people).toEqual({
      top: [{ label: org.userA1.name, count: 2, percent: 33.33 }, ...ones.slice(0, 4).map((label) => ({ label, count: 1, percent: 16.67 }))],
      others: 1,
    });
    const one = await a("form.response.question", { form_id: x.id, question_id: "p" });
    expect(one.people).toEqual(p.people);
  });

  it("checkbox nobody ticked: asked of everyone, every response is a no and counts as answered; behind a condition, nothing stored is 0", async () => {
    const x = await setup([q("k", "single_select", { options: [{ label: "Có" }, { label: "Không" }] }), q("cb", "checkbox"), q("cc", "checkbox", { show_if: { field: "k", op: "eq", value: "Có" } })]);
    await submit(x.code, { k: "Có" });
    await submit(x.code, { k: "Không" });
    await submit(x.code, { k: "Có" });
    const by = byId(await a("form.response.summary", { form_id: x.id }));
    expect(by.cb).toMatchObject({ answered: 3, yes_no: { yes: 0, no: 3 } });
    expect(by.cc).toMatchObject({ answered: 0, yes_no: { yes: 0, no: 0 } });
    const one = await a("form.response.question", { form_id: x.id, question_id: "cb" });
    expect(one).toMatchObject({ answered: 3, total: 3, yes_no: { yes: 0, no: 3 } });
  });

  it("no responses: every step at 0, yes/no 0, no range, 0 files, no people", async () => {
    const x = await setup([...KINDS, q("p", "user")]);
    const sm = await a("form.response.summary", { form_id: x.id });
    expect(sm).toMatchObject({ total: 0, today: 0, last_at: null });
    const by = byId(sm);
    expect(by.r.levels).toEqual([1, 2, 3, 4, 5].map((value) => ({ value, count: 0, percent: 0 })));
    expect(by.sc.levels.map((z: { value: number }) => z.value)).toEqual([0, 1, 2, 3]);
    expect(by.r.number).toBeUndefined();
    expect(by.cb.yes_no).toEqual({ yes: 0, no: 0 });
    expect(by.cc.yes_no).toEqual({ yes: 0, no: 0 });
    expect(by.d.range).toBeUndefined();
    expect(by.f.files).toBe(0);
    expect(by.e.latest).toEqual([]);
    expect(by.p.people).toEqual({ top: [], others: 0 });
  });
});
