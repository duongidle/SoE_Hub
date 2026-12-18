import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { users, newId } from "@soe/db";
import { as, drainOutbox, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { processJobs } from "../src/modules/datahub";

let t: TestApp;
let org: Org;
let host: ReturnType<typeof as>;
let p1: ReturnType<typeof as>;
let p2: ReturnType<typeof as>;
let coorg: ReturnType<typeof as>;
let stranger: ReturnType<typeof as>;

beforeAll(async () => {
  t = await makeApp({}, { sse: true });
  org = await seedOrg(t);
  host = as(t, org.userA1.id, "web");
  p1 = as(t, org.userA2.id, "web");
  p2 = as(t, org.userB1.id, "web");
  coorg = as(t, org.leaderA.id, "web");
  stranger = as(t, org.leaderB.id, "web");
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await t.c.db.db.execute(sql`/*scope:system*/ UPDATE game_rooms SET status = 'cancelled', ended_at = now() WHERE status NOT IN ('ended', 'cancelled')`);
});

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
const opts = (n = 3) => Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, label: `Đáp án ${i + 1}` }));
const raw = (blocks: unknown[]) => ({ schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks });
const QUESTIONS = [
  q("q1", "single_select", { options: opts(3), answer: "o2", time_limit: 10, points_mode: 1000 }),
  q("q2", "single_select", { options: opts(2), time_limit: 5, points_mode: 0 }),
];
const run = (s: ReturnType<typeof sql>) => t.c.db.db.execute(s);
const env = () => ({ db: t.c.db.db, executor: t.c.executor, storage: t.c.storage, logger: t.c.logger, config: t.c.config });

async function newGame(blocks: unknown[] = QUESTIONS) {
  const g = await host("game.game.create", { name: `Game ${randomUUID().slice(0, 6)}` });
  await host("form.form.save_draft", { form_id: g.id, config: raw(blocks), version: 1 });
  await host("form.form.publish", { form_id: g.id });
  return g.id as string;
}
const seqOf = async (id: string) => ((await run(sql`/*scope:system*/ SELECT seq FROM game_rooms WHERE id = ${id}::uuid`)).rows[0] as { seq: number }).seq;
/** A room played with two players, ended. */
async function playedRoom(formId?: string) {
  formId ??= await newGame();
  const r = await host("game.room.open", { form_id: formId });
  const id = r.state.room_id as string;
  await p1("game.room.join", { pin: r.state.pin, nickname: "Hà Vy" });
  await p2("game.room.join", { pin: r.state.pin, nickname: "Minh" });
  await host("game.room.start", { room_id: id, seq: r.state.seq });
  await run(sql`/*scope:system*/ UPDATE game_rooms SET answers_open_at = now() - interval '1 second', deadline = now() + interval '10 seconds' WHERE id = ${id}::uuid`);
  await p1("game.answer.submit", { room_id: id, question_index: 0, answer: "o2" });
  await p2("game.answer.submit", { room_id: id, question_index: 0, answer: "o1" });
  await host("game.room.next", { room_id: id, seq: await seqOf(id) });
  await host("game.room.next", { room_id: id, seq: await seqOf(id) });
  await host("game.room.end", { room_id: id, seq: await seqOf(id) });
  return { formId, id };
}
async function finish(call: ReturnType<typeof as>, jobId: string) {
  await processJobs(env());
  await drainOutbox(t);
  const j = await call("datahub.job.get", { job_id: jobId });
  return j;
}
/** The rows of a table with the cells under the NAME of the column. */
const rowsOf = async (call: ReturnType<typeof as>, tableId: string) => {
  const names = new Map(((await call("datahub.table.get", { table_id: tableId })).columns as { key: string; name: string }[]).map((c) => [c.key, c.name]));
  const items = (await call("datahub.row.list", { table_id: tableId, limit: 500, labels: "true" })).items as { id: string; data: Record<string, unknown> }[];
  return items.map((r) => ({ id: r.id, data: Object.fromEntries(Object.entries(r.data).map(([k, v]) => [names.get(k) ?? k, v])) }));
};

describe("game.room.export", () => {
  it("writes the Tổng kết and Chi tiết tables, and again without doubling the rows", async () => {
    const { id, formId } = await playedRoom();
    expect((await fails(host("game.room.export", { room_id: id }))).details.reason).toBe("no_target");
    expect((await fails(stranger("game.room.export", { room_id: id }))).code).toBe("not_found");
    const dh = await host("datahub.datahub.create", { name: `Kết quả ${randomUUID().slice(0, 6)}` });
    const job = await host("game.room.export", { room_id: id, datahub_id: dh.id });
    expect(job).toMatchObject({ kind: "game_export", status: "pending" });
    const done = await finish(host, job.id);
    expect(done).toMatchObject({ status: "done", progress: { done: 4, total: 4 } });
    const f = (await run(sql`/*scope:system*/ SELECT table_id, options FROM forms WHERE id = ${formId}::uuid`)).rows[0] as { table_id: string; options: { game_detail_table_id: string } };
    const summary = await rowsOf(host, f.table_id);
    const detail = await rowsOf(host, f.options.game_detail_table_id);
    expect(summary).toHaveLength(2);
    expect(detail).toHaveLength(2);
    const byNick = (n: string) => summary.find((r) => r.data["Biệt danh"] === n)!;
    expect(byNick("Hà Vy").data).toMatchObject({ "Điểm": expect.any(Number), "Hạng": 1, "Số câu đúng": 1, "Số câu": 1 });
    expect(byNick("Minh").data).toMatchObject({ "Điểm": 0, "Hạng": 2, "Số câu đúng": 0 });
    const d = detail.find((r) => r.data["Đáp án đã chọn"] === "B. Đáp án 2")!;
    expect(d.data).toMatchObject({ "Câu số": 1, "Loại câu": "Một đáp án", "Đúng/Sai": "Đúng" });
    expect(detail.find((r) => r.data["Đáp án đã chọn"] === "A. Đáp án 1")!.data["Đúng/Sai"]).toBe("Sai");
    expect(JSON.stringify(d.data["Tổng kết"])).toContain(byNick("Hà Vy").id);
    const room = (await run(sql`/*scope:system*/ SELECT exported_at FROM game_rooms WHERE id = ${id}::uuid`)).rows[0] as { exported_at: Date | null };
    expect(room.exported_at).not.toBeNull();
    // the second time: no choice needed (the game remembers), the rows are updated
    const again = await finish(host, (await host("game.room.export", { room_id: id })).id);
    expect(again.status).toBe("done");
    expect(await rowsOf(host, f.table_id)).toHaveLength(2);
    expect(await rowsOf(host, f.options.game_detail_table_id)).toHaveLength(2);
    const ev = (await run(sql`SELECT count(*)::int AS n FROM outbox WHERE event = 'game.room.exported' AND aggregate_id = ${id}`)).rows[0] as { n: number };
    expect(ev.n).toBe(2);
  });

  it("only a finished, real room; a trial room never", async () => {
    const formId = await newGame();
    const r = await host("game.room.open", { form_id: formId });
    expect((await fails(host("game.room.export", { room_id: r.state.room_id }))).details.reason).toBe("not_ended");
    const tr = await host("game.room.open", { form_id: formId, trial: true });
    expect((await fails(host("game.room.export", { room_id: tr.state.room_id }))).details.reason).toBe("trial_room");
  });

  it("existing tables: the missing columns are added; a column of another type stops it", async () => {
    const { id } = await playedRoom();
    const dh = await host("datahub.datahub.create", { name: `Có sẵn ${randomUUID().slice(0, 6)}` });
    const a = await host("datahub.table.create", { datahub_id: dh.id, name: "Tổng" });
    const b = await host("datahub.table.create", { datahub_id: dh.id, name: "Chi" });
    await host("datahub.column.create", { table_id: a.id, name: "Điểm", type: "number" });
    const job = await host("game.room.export", { room_id: id, summary_table_id: a.id, detail_table_id: b.id });
    expect((await finish(host, job.id)).status).toBe("done");
    const cols = ((await host("datahub.table.get", { table_id: a.id })).columns as { name: string }[]).map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(["Điểm", "Biệt danh", "Hạng", "Khoá game"]));
    expect(cols.filter((c) => c === "Điểm")).toHaveLength(1);
    // a clash of types
    const { id: id2 } = await playedRoom();
    const c = await host("datahub.table.create", { datahub_id: dh.id, name: "Sai kiểu" });
    await host("datahub.column.create", { table_id: c.id, name: "Biệt danh", type: "number" });
    const bad = await finish(host, (await host("game.room.export", { room_id: id2, summary_table_id: c.id, detail_table_id: b.id })).id);
    expect(bad.status).toBe("failed");
    expect(bad.error).toContain("Biệt danh");
    // tables that are not the owner's
    const mine = await p1("datahub.datahub.create", { name: `Của người khác ${randomUUID().slice(0, 6)}` });
    const other = await p1("datahub.table.create", { datahub_id: mine.id, name: "X" });
    expect((await fails(host("game.room.export", { room_id: id2, summary_table_id: other.id, detail_table_id: b.id }))).details.reason).toBe("export_target");
  });

  it("100 players x 20 questions: 100 + 2000 rows in the background", async () => {
    const blocks = Array.from({ length: 20 }, (_, i) => q(`q${i}`, "single_select", { options: opts(4), answer: "o1", time_limit: 10, points_mode: 1000 }));
    const formId = await newGame(blocks);
    const r = await host("game.room.open", { form_id: formId });
    const id = r.state.room_id as string;
    const db = t.c.db.db;
    const ids: string[] = [];
    for (let i = 0; i < 100; i++) ids.push(newId());
    await db.insert(users).values(ids.map((uid, i) => ({ id: uid, email: `g${i}.${randomUUID().slice(0, 8)}@base.vn`, fullName: `Người chơi ${i}`, roles: ["user"], status: "active" })));
    await run(sql`/*scope:system*/ INSERT INTO game_players (id, room_id, user_id, nickname, score, correct_count) SELECT gen_random_uuid(), ${id}::uuid, u, 'N' || n, n * 10, n FROM unnest(${`{${ids.join(",")}}`}::uuid[]) WITH ORDINALITY AS x(u, n)`);
    await run(sql`/*scope:system*/ INSERT INTO game_answers (room_id, question_index, player_id, answer, elapsed_ms, correct, points)
      SELECT ${id}::uuid, qi, p.id, '"o1"'::jsonb, 1000, (qi % 2 = 0), CASE WHEN qi % 2 = 0 THEN 900 ELSE 0 END FROM game_players p, generate_series(0, 19) AS qi WHERE p.room_id = ${id}::uuid`);
    await run(sql`/*scope:system*/ UPDATE game_rooms SET status = 'ended', ended_at = now(), current_index = 19 WHERE id = ${id}::uuid`);
    const dh = await host("datahub.datahub.create", { name: `Tải ${randomUUID().slice(0, 6)}` });
    const job = await host("game.room.export", { room_id: id, datahub_id: dh.id });
    const t0 = Date.now();
    const done = await finish(host, job.id);
    const secs = (Date.now() - t0) / 1000;
    expect(done).toMatchObject({ status: "done", progress: { done: 2100, total: 2100 } });
    const f = (await run(sql`/*scope:system*/ SELECT table_id, options FROM forms WHERE id = ${formId}::uuid`)).rows[0] as { table_id: string; options: { game_detail_table_id: string } };
    const count = async (tid: string) => ((await run(sql`/*scope:system*/ SELECT count(*)::int AS n FROM dh_rows WHERE table_id = ${tid}::uuid AND deleted_at IS NULL`)).rows[0] as { n: number }).n;
    expect(await count(f.table_id)).toBe(100);
    expect(await count(f.options.game_detail_table_id)).toBe(2000);
    console.warn(`game export 100x20: ${secs.toFixed(1)} s`);
    expect(secs).toBeLessThan(120);
  }, 180_000);
});

describe("co-organisers", () => {
  it("the owner shares the editing; the co-organiser edits, opens and runs a room, but cannot share or delete", async () => {
    const formId = await newGame();
    expect((await fails(coorg("form.form.get", { form_id: formId }))).code).toBe("not_found");
    expect((await fails(coorg("form.editor.add", { form_id: formId, user_id: org.leaderA.id }))).code).toBe("not_found");
    await host("form.editor.add", { form_id: formId, user_id: org.leaderA.id });
    const list = await coorg("form.editor.list", { form_id: formId });
    expect(list).toMatchObject({ role: "editor", owner: { user_id: org.userA1.id } });
    expect(list.editors.map((e: { user_id: string }) => e.user_id)).toEqual([org.leaderA.id]);
    // sees the game, edits it, with the version
    const mine = (await coorg("game.game.list", {})).items as { id: string; role: string }[];
    expect(mine.find((g) => g.id === formId)!.role).toBe("editor");
    const got = await coorg("form.form.get", { form_id: formId });
    expect((await fails(coorg("form.form.save_draft", { form_id: formId, config: raw(QUESTIONS) }))).details.reason).toBe("version_required");
    await coorg("form.form.save_draft", { form_id: formId, config: raw([...QUESTIONS, q("q9", "single_select", { options: opts(2), answer: "o1" })]), version: got.version ?? 1 }).catch(() => null);
    // two people saving from the same version: the second is told
    const cur = ((await run(sql`/*scope:system*/ SELECT version FROM forms WHERE id = ${formId}::uuid`)).rows[0] as { version: number }).version;
    await coorg("form.form.save_draft", { form_id: formId, config: raw(QUESTIONS), version: cur });
    const stale = await fails(host("form.form.save_draft", { form_id: formId, config: raw(QUESTIONS), version: cur }));
    expect(stale.code).toBe("conflict");
    expect(stale.message).toBe("Đã có người sửa, tải lại.");
    await coorg("form.form.publish", { form_id: formId });
    // runs rooms (trial and real)
    const trial = await coorg("game.room.open", { form_id: formId, trial: true });
    await host("game.room.join", { pin: trial.state.pin, nickname: "Chủ chơi thử" });
    expect((await p1("game.room.join", { pin: trial.state.pin, nickname: "Lạ" })).nickname).toBe("Lạ");
    const real = await coorg("game.room.open", { form_id: formId });
    // the owner, not playing, runs the room of the co-organiser, and the other way round
    const st = await host("game.room.state", { room_id: real.state.room_id });
    expect(st.host).toBeDefined();
    await p1("game.room.join", { pin: real.state.pin, nickname: "Chơi" });
    await host("game.room.start", { room_id: real.state.room_id, seq: await seqOf(real.state.room_id) });
    // not the owner's things
    expect((await fails(coorg("form.editor.add", { form_id: formId, user_id: org.userB1.id }))).code).toBe("not_found");
    expect((await fails(coorg("form.form.delete", { form_id: formId }))).code).toBe("not_found");
    // a stranger and a player are not organisers of the room
    expect((await fails(stranger("game.room.start", { room_id: real.state.room_id, seq: 1 }))).code).toBe("forbidden");
    expect((await fails(p1("game.room.start", { room_id: real.state.room_id, seq: 1 }))).code).toBe("forbidden");
    expect((await fails(host("form.editor.add", { form_id: formId, user_id: org.guestData.id }))).details.reason).toBe("editor_not_member");
    expect((await fails(host("form.editor.add", { form_id: formId, user_id: org.userA1.id }))).details.reason).toBe("editor_is_owner");
  });

  it("the result tables are shared at edit_data with a mark; removing the person takes back only that share", async () => {
    const { id, formId } = await playedRoom();
    await host("form.editor.add", { form_id: formId, user_id: org.leaderA.id });
    const dh = await host("datahub.datahub.create", { name: `Chung ${randomUUID().slice(0, 6)}` });
    await finish(host, (await host("game.room.export", { room_id: id, datahub_id: dh.id })).id);
    const f = (await run(sql`/*scope:system*/ SELECT table_id, options FROM forms WHERE id = ${formId}::uuid`)).rows[0] as { table_id: string; options: { game_detail_table_id: string } };
    const shares = async () => (await run(sql`/*scope:system*/ SELECT table_id, permission, source_form_id FROM dh_shares WHERE grantee_id = ${org.leaderA.id}::uuid AND table_id = ANY(${`{${f.table_id},${f.options.game_detail_table_id}}`}::uuid[])`)).rows as { table_id: string; permission: string; source_form_id: string | null }[];
    let s = await shares();
    expect(s).toHaveLength(2);
    expect(s.every((x) => x.permission === "edit_data" && x.source_form_id === formId)).toBe(true);
    expect((await rowsOf(coorg, f.table_id)).length).toBe(2);
    // the owner of the table had also shared the Chi tiết table by hand: that share stays
    await run(sql`/*scope:system*/ UPDATE dh_shares SET source_form_id = NULL WHERE grantee_id = ${org.leaderA.id}::uuid AND table_id = ${f.options.game_detail_table_id}::uuid`);
    await host("form.editor.remove", { form_id: formId, user_id: org.leaderA.id });
    s = await shares();
    expect(s.map((x) => x.table_id)).toEqual([f.options.game_detail_table_id]);
    expect((await fails(coorg("form.form.get", { form_id: formId }))).code).toBe("not_found");
  });

  it("a transfer of the owner keeps the other co-organisers; the new owner stops being one", async () => {
    const formId = await newGame();
    await host("form.editor.add", { form_id: formId, user_id: org.leaderA.id });
    await host("form.editor.add", { form_id: formId, user_id: org.userA2.id });
    const { formTransferHandler } = await import("../src/modules/form/transfer");
    await t.c.db.db.transaction(async (tx) => {
      await formTransferHandler.execute(tx as never, org.userA1.id, org.userA2.id, {} as never, { userId: org.admin.id } as never);
    });
    const owner = ((await run(sql`/*scope:system*/ SELECT owner_id FROM forms WHERE id = ${formId}::uuid`)).rows[0] as { owner_id: string }).owner_id;
    expect(owner).toBe(org.userA2.id);
    const eds = ((await run(sql`/*scope:system*/ SELECT user_id FROM form_editors WHERE form_id = ${formId}::uuid`)).rows as { user_id: string }[]).map((x) => x.user_id);
    expect(eds).toEqual([org.leaderA.id]);
  });
});
