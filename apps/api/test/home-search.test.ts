import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, drainOutbox, fails, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { BUILTIN_DEFAULT_SET, ensureTreeTemplates } from "../src/modules/deal";
import { workerEmit } from "../src/modules/datahub/template-sync";
import { processPendingColumns } from "../src/modules/datahub";

/**
 * V1-S1: Ctrl K across modules (`home.search`). Everything found goes through the function of its module that says what the person may see, so the tests
 * are about WHO sees what. Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB > LeaderB > UserB1.
 */
let t: TestApp;
let org: Org;
let mgrA: ReturnType<typeof as>;
let a1: ReturnType<typeof as>;
let a2: ReturnType<typeof as>;
let b1: ReturnType<typeof as>;
let guest: ReturnType<typeof as>;
const tables: Record<string, string> = {};
const db = () => t.c.db.db;
const word = randomUUID().slice(0, 6); // makes every name of this run unique
const person = (id: string, vai_tro: string) => ({ id, attrs: { vai_tro, ty_le_com: 0.1 } });

interface Item { kind: string; id: string; title: string; subtitle: string | null; path: string }
interface Res { q: string; recent: boolean; too_short: boolean; groups: { kind: string; label: string; items: Item[] }[] }
const search = async (who: ReturnType<typeof as>, q: string, o: { kinds?: string; limit?: number } = {}): Promise<Res> => (await who("home.search", { q, ...o })) as Res;
const kindsOf = (r: Res) => r.groups.map((g) => g.kind);
const items = (r: Res, kind: string): Item[] => r.groups.find((g) => g.kind === kind)?.items ?? [];

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.userB1, org.leaderA, org.mgrA, org.guestData]) await unlimit(t, p.id);
  mgrA = as(t, org.mgrA.id);
  a1 = as(t, org.userA1.id);
  a2 = as(t, org.userA2.id);
  b1 = as(t, org.userB1.id);
  guest = as(t, org.guestData.id);
  await ensureTreeTemplates(db(), workerEmit(db()), org.mgrA.id);
  await drainOutbox(t);
  const l = (await mgrA("datahub.template.list")) as { id: string; name: string; master_table_id: string }[];
  for (const d of BUILTIN_DEFAULT_SET) tables[d.name] = l.find((x) => x.name === d.name)!.master_table_id;
}, 120_000);
afterAll(async () => {
  await t.close();
});

describe("input", () => {
  it("one letter does not search; a bad kind is refused; no text gives the recent list", async () => {
    expect((await search(a1, "a")).too_short).toBe(true);
    expect((await search(a1, "a")).groups).toEqual([]);
    expect((await fails(a1("home.search", { q: "abc", kinds: "deal,nope" }))).details.reason).toBe("bad_kind");
    const r = await search(a1, "");
    expect(r.recent).toBe(true);
  });

  it("the recent list (max 5) carries the web path of each item", async () => {
    const w1 = as(t, org.userA1.id, "web"); // only the web counts as opening a page
    const made: string[] = [];
    for (let n = 0; n < 6; n++) {
      const x = await makeTable(a1, { name: `Mở gần đây ${word} ${n}` });
      await w1("datahub.datahub.get", { datahub_id: x.dhId });
      made.push(x.dhId);
    }
    const r = await search(w1, "");
    const list = items(r, "recent");
    expect(list).toHaveLength(5);
    expect(list[0]!.id).toBe(made[5]);
    expect(list[0]!.path).toMatch(/^\/datahub\/[0-9A-Za-z]{22}$/);
  });
});

describe("datahub, table, form, dashboard", () => {
  let dhId: string;
  let tableId: string;
  let dashId: string;
  let formId: string;
  it("finds what the person owns, without accents and inside the word, nothing for anyone else", async () => {
    const x = await makeTable(a1, { name: `Khách hàng tiềm năng ${word}` });
    dhId = x.dhId;
    tableId = x.tableId;
    dashId = (await a1("metrics.dashboard.create", { datahub_id: dhId, name: `Báo cáo tuần ${word}` })).id;
    formId = (await a1("form.form.create", { name: `Khảo sát khách ${word}` })).id;
    const r = await search(a1, `khach hang tiem nang ${word}`);
    expect(items(r, "datahub").map((i) => i.id)).toEqual([dhId]);
    expect(items(r, "datahub")[0]!.path).toMatch(/^\/datahub\/[0-9A-Za-z]{22}$/);
    expect((await search(a1, `bao cao tuan ${word}`)).groups.find((g) => g.kind === "dashboard")?.items[0]).toMatchObject({ id: dashId, subtitle: `Khách hàng tiềm năng ${word}` });
    expect(items(await search(a1, `khao sat khach ${word}`), "form").map((i) => i.id)).toEqual([formId]);
    expect(items(await search(a1, `bang 1`), "table").some((i) => i.id === tableId)).toBe(true);
    for (const who of [a2, b1, mgrA]) {
      const o = await search(who, word);
      expect(kindsOf(o).filter((k) => ["datahub", "form", "dashboard", "table"].includes(k))).toEqual([]);
    }
  });

  it("a shared datahub shows its tables and datahub to the person it is shared with; a dashboard shared shows too; withdrawing hides again", async () => {
    await a1("datahub.share.set", { datahub_id: dhId, grantee_id: org.userA2.id, permission: "view" });
    const r = await search(a2, `tiem nang ${word}`);
    expect(items(r, "datahub").map((i) => i.id)).toEqual([dhId]);
    expect(items(await search(a2, `khao sat khach ${word}`), "form")).toHaveLength(0); // forms are the owner's only
    await a1("metrics.dashboard.share.set", { dashboard_id: dashId, grantee_id: org.userA2.id });
    const d = items(await search(a2, `bao cao tuan ${word}`), "dashboard");
    expect(d.map((i) => i.id)).toEqual([dashId]);
    expect(d[0]!.path).toMatch(/^\/dashboard\/[0-9A-Za-z]{22}$/); // not the owner's page
    const shares = (await a1("datahub.share.list", { datahub_id: dhId })) as { id: string }[];
    for (const s of shares) await a1("datahub.share.remove", { datahub_id: dhId, share_id: s.id });
    expect(items(await search(a2, `tiem nang ${word}`), "datahub")).toHaveLength(0);
  });

  it("kinds and limit narrow the answer", async () => {
    const only = await search(a1, word, { kinds: "form" });
    expect(kindsOf(only)).toEqual(["form"]);
    const two = await search(a1, `Mở gần đây ${word}`, { kinds: "datahub", limit: 2 });
    expect(items(two, "datahub")).toHaveLength(2);
  });
});

describe("deals: only the rows the person reads", () => {
  it("finds a deal by company name through the row scope of the Deals table; a person not on the deal, or in another tree, does not see it", async () => {
    const name = `Công ty Tìm Nhanh ${word}`;
    const d = await mgrA("datahub.row.create", { table_id: tables["Deals"]!, data: { "Tên công ty": name, "Loại deal": "POD bán mới", "Start date": "2026-06-10", "Người tham gia": [person(org.userA1.id, "Leading")] } });
    await drainOutbox(t);
    await processPendingColumns(db());
    await drainOutbox(t);
    const mine = items(await search(a1, `cong ty tim nhanh ${word}`), "deal");
    expect(mine.map((i) => i.id)).toEqual([d.id]);
    expect(mine[0]!.title).toBe(name);
    expect(mine[0]!.path).toContain(`?row=${d.id}`);
    expect(mine[0]!.path).toMatch(/^\/quan-ly-deal\/[0-9A-Za-z]{22}\?row=/);
    expect(items(await search(mgrA, `tim nhanh ${word}`), "deal").map((i) => i.id)).toEqual([d.id]); // the owner of the table
    expect(items(await search(a2, `tim nhanh ${word}`), "deal")).toHaveLength(0); // not a participant: the split lock hides the row
    expect(items(await search(b1, `tim nhanh ${word}`), "deal")).toHaveLength(0);
    expect(items(await search(guest, `tim nhanh ${word}`), "deal")).toHaveLength(0);
  });
});

describe("tasks, articles, people", () => {
  it("finds the open tasks the person may see (Workhub visibility), not a private task of someone else", async () => {
    const mine = await a1("workspace.task.create", { name: `Soạn báo giá ${word}` });
    await a2("workspace.task.create", { name: `Việc riêng tư ${word}`, is_private: true });
    expect(items(await search(a1, `soan bao gia ${word}`), "task").map((i) => i.id)).toEqual([mine.id]);
    expect(items(await search(a1, `viec rieng tu ${word}`), "task")).toHaveLength(0);
    expect(items(await search(a1, `soan bao gia ${word}`), "task")[0]!.path).toMatch(/^\/workhub\?viec=[0-9A-Za-z]{22}$/);
    expect(items(await search(b1, `soan bao gia ${word}`), "task")).toHaveLength(0);
  });

  it("finds a published article for who may read Knowledge, and nothing for a Guest without the right", async () => {
    const title = `Hướng dẫn tìm nhanh ${word}`;
    const para = "Quy trình tạo deal mới gồm nhiều bước: kiểm tra khách hàng, nhập thông tin cơ bản, chọn người tham gia và xác nhận tỉ lệ com với quản lý. ";
    const body = { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Các bước" }] }, { type: "paragraph", content: [{ type: "text", text: para.repeat(3) }] }] };
    const id = (await a1("knowledge.article.save", { title, summary: "Cách tìm nhanh.", body, category: "business", type: "guide", tags: ["deal"] })).post_id as string;
    expect(items(await search(a1, `huong dan tim nhanh ${word}`), "article")).toHaveLength(0); // a draft is not found
    await a1("knowledge.article.submit", { id });
    await mgrA("review.decide", { post_id: id, decision: "approve" });
    const r = items(await search(a2, `huong dan tim nhanh ${word}`), "article");
    expect(r.map((i) => i.id)).toEqual([id]);
    expect(r[0]!.path).toMatch(/^\/knowledge\/[0-9A-Za-z]{22}$/);
    expect(items(await search(guest, `huong dan tim nhanh ${word}`), "article")).toHaveLength(0);
  });

  it("finds people of the person's own org scope only", async () => {
    const own = items(await search(mgrA, org.tag, { kinds: "person" }), "person").map((i) => i.id);
    expect(own).toEqual(expect.arrayContaining([org.userA1.id, org.userA2.id, org.leaderA.id]));
    expect(own).not.toContain(org.userB1.id);
    expect(own).not.toContain(org.mgrB.id);
    expect(items(await search(b1, org.userA1.name, { kinds: "person" }), "person")).toHaveLength(0);
  });
});
