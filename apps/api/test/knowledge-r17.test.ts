import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, fails, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** R17 server (Knowledge): reading paths, "đã đọc", saved articles, approver, reading time, AI-filled fields. Invented data only. Tree A: MgrA > UserA1, UserA2. Tree B: MgrB > UserB1. */
let t: TestApp;
let org: Org;
let userA1: ReturnType<typeof as>;
let userA2: ReturnType<typeof as>;
let userB1: ReturnType<typeof as>;
let mgrA: ReturnType<typeof as>;
let admin: ReturnType<typeof as>;
let guestSale: ReturnType<typeof as>;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.userB1, org.mgrA, org.admin, org.guestSale]) await unlimit(t, p.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  userB1 = as(t, org.userB1.id);
  mgrA = as(t, org.mgrA.id);
  admin = as(t, org.admin.id);
  guestSale = as(t, org.guestSale.id);
});
afterAll(async () => {
  await t.close();
});

const uniq = () => randomUUID().slice(0, 8);
const PARA = "Quy trình tạo deal mới gồm nhiều bước: kiểm tra khách hàng, nhập thông tin cơ bản, chọn người tham gia và xác nhận tỉ lệ com với quản lý. ";
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const art = (o: Record<string, unknown> = {}) => ({ title: `Bài lộ trình ${uniq()}`, summary: "Một bài trong lộ trình đọc.", body: doc(PARA.repeat(3)), category: "business", type: "guide", tags: ["deal"], ...o });
/** Published by a reviewer (MgrA self-publishes unless `author` is someone else, then MgrA approves). */
async function publish(author: ReturnType<typeof as> = mgrA, o: Record<string, unknown> = {}) {
  const id = (await author("knowledge.article.save", art(o))).post_id as string;
  await author("knowledge.article.submit", { id });
  if (author !== mgrA) await mgrA("review.decide", { post_id: id, decision: "approve" });
  return id;
}
const stage = (name: string, ids: string[]) => ({ name, article_ids: ids });

const clearPaths = async () => {
  for (const p of (await admin("knowledge.path.list")).items as { id: string }[]) await admin("knowledge.path.delete", { id: p.id });
};

describe("reading paths", () => {
  it("only Admin and reviewers manage paths; audience decides who sees one; a person only sees the articles they can read", async () => {
    await clearPaths();
    const [a, b, c, e, forSale] = [await publish(), await publish(), await publish(), await publish(), await publish(mgrA, { for_sale: true })];
    expect((await fails(userA1("knowledge.path.save", { name: "x", stages: [stage("Một", [a])] }))).code).toBe("forbidden");
    expect((await fails(userA1("knowledge.path.list"))).code).toBe("forbidden");
    expect((await fails(admin("knowledge.path.save", { name: "Sai", stages: [stage("Một", [a, a])] }))).details.reason).toBe("duplicate_article");
    expect((await fails(admin("knowledge.path.save", { name: "Sai", stages: [stage("Một", [randomUUID()])] }))).details.reason).toBe("article_not_found");
    expect((await fails(admin("knowledge.path.save", { name: "Sai", audience: { kind: "team", tree_ids: [org.userA1.id] }, stages: [stage("Một", [a])] }))).details.reason).toBe("audience_tree_invalid");

    const all = await mgrA("knowledge.path.save", { name: `Cho mọi người ${uniq()}`, position: 1, stages: [stage("Chặng 1", [a, b]), stage("Chặng 2", [c, forSale])] });
    const team = await admin("knowledge.path.save", { name: `Team A ${uniq()}`, position: 2, audience: { kind: "team", tree_ids: [org.mgrA.id] }, stages: [stage("Làm quen", [a, e])] });
    const role = await admin("knowledge.path.save", { name: `Chỉ Manager ${uniq()}`, position: 0, audience: { kind: "role", roles: ["manager"] }, stages: [stage("Quản lý", [c])] });
    expect(all.stages[0].articles.map((x: { id: string }) => x.id)).toEqual([a, b]);

    // The "all" path goes to everyone, but a Guest only counts the articles they can read (the for-sale one).
    const mineA1 = (await userA1("knowledge.path.mine")).path;
    expect(mineA1).toMatchObject({ id: all.id, total: 4, read: 0, current_stage: 0, next: { id: a, stage: "Chặng 1" } });
    const g = (await guestSale("knowledge.path.mine")).path;
    expect(g).toMatchObject({ id: all.id, total: 1 });
    expect(JSON.stringify(g)).not.toContain(a);
    // The Manager-only path is never offered to a plain user, and is offered first to a Manager.
    expect((await userA1("knowledge.path.mine")).path.id).not.toBe(role.id);
    expect((await mgrA("knowledge.path.mine")).path.id).toBe(role.id);
    // Reading the whole "all" path moves the offer on to the next one the person matches (tree A: the team path, with one article left).
    for (const id of [a, b, c, forSale]) await userA1("knowledge.article.mark_read", { id });
    expect((await userA1("knowledge.path.mine")).path).toMatchObject({ id: team.id, total: 2, read: 1, next: { id: e } });
    // Another tree is not in the team path.
    expect((await userB1("knowledge.path.mine")).path.id).toBe(all.id);
    await userB1("knowledge.article.mark_read", { id: a });
    expect((await userB1("knowledge.article.get", { id: a })).path.path_id).toBe(all.id);
    // The manager screen lists every path with article titles; a disabled path is not offered; a deleted one disappears.
    const listed = (await admin("knowledge.path.list")).items as { id: string; enabled: boolean; stages: { articles: { id: string; title: string | null; live: boolean }[] }[] }[];
    expect(listed.map((p) => p.id).sort()).toEqual([all.id, team.id, role.id].sort());
    expect(listed.find((p) => p.id === all.id)!.stages[1]!.articles.every((x) => x.live && x.title)).toBe(true);
    await admin("knowledge.path.save", { id: team.id, enabled: false });
    expect((await userA1("knowledge.path.mine")).path).toBeNull();
    await admin("knowledge.path.delete", { id: all.id });
    expect(((await admin("knowledge.path.list")).items as { id: string }[]).some((p) => p.id === all.id)).toBe(false);
  });

  it("progress: reading is marked only on request; stages go done / reading / todo; next is the first unread; article.get reports the position", async () => {
    await clearPaths();
    const [a, b, c] = [await publish(), await publish(), await publish()];
    const p = await admin("knowledge.path.save", { name: `Tiến độ ${uniq()}`, stages: [stage("Một", [a, b]), stage("Hai", [c])], audience: { kind: "team", tree_ids: [org.mgrA.id] } });
    // Opening the article does not mark it.
    const opened = await userA1("knowledge.article.get", { id: b });
    expect(opened.read).toBe(false);
    expect(opened.path).toMatchObject({ path_id: p.id, position: 2, total: 3, read: 0, stage: "Một", article_read: false, next: { id: c } });
    const first = await userA1("knowledge.article.mark_read", { id: a });
    expect(first.path).toMatchObject({ position: 1, read: 1, next: { id: b } });
    await userA1("knowledge.article.mark_read", { id: a }); // idempotent
    const view = (await userA1("knowledge.path.mine")).path;
    expect(view).toMatchObject({ id: p.id, total: 3, read: 1, current_stage: 0, next: { id: b } });
    expect(view.stages.map((s: { state: string }) => s.state)).toEqual(["reading", "todo"]);
    await userA1("knowledge.article.mark_read", { id: b });
    const mid = (await userA1("knowledge.path.mine")).path;
    expect(mid.stages.map((s: { state: string }) => s.state)).toEqual(["done", "reading"]);
    expect(mid).toMatchObject({ current_stage: 1, next: { id: c } });
    expect((await userA1("knowledge.article.get", { id: c })).path).toMatchObject({ position: 3, read: 2, next: null, done: false });
    const end = await userA1("knowledge.article.mark_read", { id: c });
    expect(end.path).toMatchObject({ read: 3, done: true });
    expect(end.my_path).toBeNull(); // fully read: nothing left to offer
    // Read marks are per person; unmarking works.
    expect((await userA2("knowledge.article.get", { id: a })).read).toBe(false);
    expect((await userA1("knowledge.article.mark_read", { id: c, read: false })).path).toMatchObject({ read: 2, done: false });
    // A person outside the audience gets no position; an article nobody can read yet is refused.
    expect((await userB1("knowledge.article.get", { id: a })).path).toBeNull();
    const draftId = (await userA1("knowledge.article.save", art())).post_id as string;
    expect((await fails(userA2("knowledge.article.mark_read", { id: draftId }))).code).toBe("not_found");
  });
  it("manager screen: version mismatch is a conflict, reorder rewrites position in one call, an unpublished article keeps its title and shows live=false", async () => {
    await clearPaths();
    const [a, b] = [await publish(), await publish()];
    const p1 = await mgrA("knowledge.path.save", { name: `Một ${uniq()}`, stages: [stage("A", [a])] });
    const p2 = await admin("knowledge.path.save", { name: `Hai ${uniq()}`, stages: [stage("A", [b])] });
    const p3 = await admin("knowledge.path.save", { name: `Ba ${uniq()}`, stages: [stage("A", [a, b])] });
    // Version: a stale number is refused and nothing is written; the right one saves and moves the number on.
    const ok = await mgrA("knowledge.path.save", { id: p1.id, name: "Một mới", version: p1.version });
    expect(ok.version).toBe(p1.version + 1);
    const stale = await fails(admin("knowledge.path.save", { id: p1.id, name: "Ghi đè", version: p1.version }));
    expect(stale.code).toBe("conflict");
    expect(((await admin("knowledge.path.list")).items as { id: string; name: string }[]).find((x) => x.id === p1.id)!.name).toBe("Một mới");
    // Reorder.
    expect((await fails(userA1("knowledge.path.reorder", { ids: [p1.id] }))).code).toBe("forbidden");
    expect((await fails(admin("knowledge.path.reorder", { ids: [p1.id, p1.id] }))).details.reason).toBe("duplicate_id");
    await mgrA("knowledge.path.reorder", { ids: [p3.id, p1.id, p2.id] });
    const order = ((await admin("knowledge.path.list")).items as { id: string; position: number; version: number }[]);
    expect(order.map((x) => x.id)).toEqual([p3.id, p1.id, p2.id]);
    expect(order.map((x) => x.position)).toEqual([0, 1, 2]);
    expect(order.find((x) => x.id === p1.id)!.version).toBe(ok.version); // the editor's version number stays valid
    // An unpublished article stays in the path, with its title and the "not published" flag.
    await mgrA("post.unpublish", { post_id: a });
    const stages = ((await admin("knowledge.path.list")).items as { id: string; stages: { articles: { id: string; title: string | null; live: boolean }[] }[] }[]).find((x) => x.id === p3.id)!.stages;
    const gone = stages[0]!.articles.find((x) => x.id === a)!;
    expect(gone.live).toBe(false);
    expect(gone.title).toMatch(/^Bài lộ trình /);
    expect(stages[0]!.articles.find((x) => x.id === b)!.live).toBe(true);
  });
});

describe("saved articles, approver, reading time", () => {
  it("save / unsave, the list and the count follow what the person can read; cards carry saved, approver and minutes", async () => {
    const id = await publish(userA1, { title: `Bài lưu ${uniq()}` });
    const before = (await userA2("knowledge.article.counts")).saved as number;
    expect(await userA2("knowledge.article.bookmark", { id })).toEqual({ id, saved: true });
    await userA2("knowledge.article.bookmark", { id }); // idempotent
    expect((await userA2("knowledge.article.counts")).saved).toBe(before + 1);
    expect((await userA2("knowledge.article.get", { id })).saved).toBe(true);
    expect((await userA1("knowledge.article.get", { id })).saved).toBe(false);
    const list = (await userA2("knowledge.article.search", { saved: true, sort: "saved_desc" })).items as { id: string; saved: boolean; minutes: number; words: number; approved_by: { id: string; name: string; self: boolean } | null }[];
    expect(list.map((x) => x.id)).toContain(id);
    expect(list.every((x) => x.saved)).toBe(true);
    const card = list.find((x) => x.id === id)!;
    expect(card.approved_by).toMatchObject({ id: org.mgrA.id, self: false });
    expect(card.approved_by!.name.length).toBeGreaterThan(0);
    expect((await userA1("knowledge.article.search", { saved: true })).items.length).toBe(0);
    // A Guest cannot save an article they cannot read.
    expect((await fails(guestSale("knowledge.article.bookmark", { id }))).code).toBe("not_found");
    await userA2("knowledge.article.bookmark", { id, saved: false });
    expect((await userA2("knowledge.article.counts")).saved).toBe(before);
    // saved=false is a real false in the query string, not "any value".
    expect((await userA2("knowledge.article.search", { saved: false })).items.some((x: { id: string }) => x.id === id)).toBe(true);
  });

  it("get and the cards give the same words and minutes; get names the approver of the live version", async () => {
    const id = await publish(userA1, { title: `Đọc bao lâu ${uniq()}`, body: doc(Array.from({ length: 900 }, (_, i) => `từ${i}`).join(" ")) });
    const g = await userA2("knowledge.article.get", { id });
    expect(g.words).toBeGreaterThanOrEqual(900);
    expect(g.minutes).toBe(Math.ceil(g.words / 200));
    expect(g.approved_by).toMatchObject({ id: org.mgrA.id, self: false });
    const card = ((await userA2("knowledge.article.search", { q: "Đọc bao lâu" })).items as { id: string; words: number; minutes: number }[]).find((x) => x.id === id)!;
    expect({ words: card.words, minutes: card.minutes }).toEqual({ words: g.words, minutes: g.minutes });
    // A reviewer's own article names the reviewer, flagged as self-published.
    const own = await publish(mgrA);
    expect((await userA2("knowledge.article.get", { id: own })).approved_by).toMatchObject({ id: org.mgrA.id, self: true });
    // A working copy has no approver.
    const w = (await userA1("knowledge.article.save", art())).post_id as string;
    expect((await userA1("knowledge.article.get", { id: w, source: "working" })).approved_by).toBeNull();
  });
});

describe("ai_fields", () => {
  it("fields saved by an AI connection are marked with their source; a person who edits one takes it out; a person-only save has none", async () => {
    const tk = await activeToken(t, org.userA1.id, [], { menus: { knowledge: "write" }, name: "claude-soan" });
    const ai = async (args: Record<string, unknown>) =>
      (await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tk.token}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "knowledge_submit", arguments: args } } })).json().result.structuredContent;

    const human = (await userA1("knowledge.article.save", art())).post_id as string;
    expect((await userA1("knowledge.article.get", { id: human, source: "working" })).ai).toBeNull();

    const id = (await ai({ title: `AI soạn ${uniq()}`, summary: "Tóm tắt do AI.", body: PARA.repeat(3), category: "business", type: "guide", tags: ["ai"] })).post_id as string;
    expect(id).toBeTruthy();
    const got = await userA1("knowledge.article.get", { id, source: "working" });
    expect(got.ai.fields).toEqual(["body", "category", "summary", "tags", "title", "type"]);
    expect(got.ai.source).toMatchObject({ connection: "claude-soan", files: [] });
    expect(new Date(got.ai.source.at).getTime()).toBeGreaterThan(Date.now() - 60_000);

    // A person edits the summary and leaves the rest: only the summary leaves the list; the source stays for the rest.
    await userA1("knowledge.article.save", { id, summary: "Tóm tắt do người sửa." });
    const after = await userA1("knowledge.article.get", { id, source: "working" });
    expect(after.ai.fields).toEqual(["body", "category", "tags", "title", "type"]);
    expect(after.ai.source.connection).toBe("claude-soan");
    // Saving the same value again by a person changes nothing.
    await userA1("knowledge.article.save", { id, tags: ["ai"] });
    expect((await userA1("knowledge.article.get", { id, source: "working" })).ai.fields).toEqual(["body", "category", "tags", "title", "type"]);
    // The AI fills one more field; the earlier ones stay.
    await ai({ id, ai_prompt: "Tạo deal mới cần những bước nào?" });
    expect((await userA1("knowledge.article.get", { id, source: "working" })).ai.fields).toEqual(["ai_prompt", "body", "category", "tags", "title", "type"]);
    // A person rewrites every remaining field: no band left.
    await userA1("knowledge.article.save", { id, title: `Người sửa ${uniq()}`, body: doc(PARA.repeat(4)), tags: ["tay"], category: "base_app", type: "use_case", ai_prompt: "Câu hỏi khác?" });
    expect((await userA1("knowledge.article.get", { id, source: "working" })).ai).toBeNull();
  });
});

describe("query-string booleans", () => {
  it("for_sale=\"false\" lists the articles that are not for sale (z.coerce.boolean read it as true)", async () => {
    const open = await publish(mgrA, { for_sale: true });
    const closed = await publish();
    const ids = async (v: unknown) => ((await userA1("knowledge.article.search", { for_sale: v, limit: 50 })).items as { id: string }[]).map((x) => x.id);
    const no = await ids("false");
    expect(no).toContain(closed);
    expect(no).not.toContain(open);
    const yes = await ids("true");
    expect(yes).toContain(open);
    expect(yes).not.toContain(closed);
  });
});
