import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, fails, makeTable, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/**
 * Stage 12D-1: per-person preferences (pinned dashboard tabs) and "Mở gần đây" (written by the read commands of the pages). Invented data only.
 * A person reads and writes only their own; a recent item the person may no longer open is filtered out when read.
 */
let t: TestApp;
let org: Org;
let a1: ReturnType<typeof as>;
let a2: ReturnType<typeof as>;
let dhId: string;
let dashId: string;
let dash2Id: string;
let formId: string;

const ids = (r: { items: { id: string }[] }) => r.items.map((x) => x.id);
const recentIds = async (who: ReturnType<typeof as>) => ids(await who("home.recent.list"));

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.userA2.id);
  a1 = as(t, org.userA1.id);
  a2 = as(t, org.userA2.id);
  const x = await makeTable(a1, { name: "Bảng trang chủ", columns: [{ name: "Mã", type: "text" }] });
  dhId = x.dhId;
  dashId = (await a1("metrics.dashboard.create", { datahub_id: dhId, name: "Dash một" })).id;
  dash2Id = (await a1("metrics.dashboard.create", { datahub_id: dhId, name: "Dash hai" })).id;
  formId = (await a1("form.form.create", { name: "Form trang chủ" })).id;
}, 60_000);
afterAll(async () => {
  await t.close();
});

describe("pinned dashboard tabs (home.prefs, home.tabs.list)", () => {
  it("starts empty, keeps the order, drops duplicates", async () => {
    expect((await a1("home.prefs.get", { key: "home.dashboard_tabs" })).value).toEqual([]);
    const set = await a1("home.prefs.set", { key: "home.dashboard_tabs", value: [dash2Id, dashId, dash2Id] });
    expect(set.value).toEqual([dash2Id, dashId]);
    expect((await a1("home.prefs.get", { key: "home.dashboard_tabs" })).value).toEqual([dash2Id, dashId]);
    const tabs = await a1("home.tabs.list");
    expect(tabs.items.map((x: { id: string; name: string; role: string }) => [x.id, x.name, x.role])).toEqual([[dash2Id, "Dash hai", "owner"], [dashId, "Dash một", "owner"]]);
  });

  it("lists my own dashboards across datahubs, nobody else's", async () => {
    expect(ids(await a1("home.dashboards.mine"))).toEqual(expect.arrayContaining([dashId, dash2Id]));
    expect(ids(await a2("home.dashboards.mine"))).not.toContain(dashId);
  });

  it("another person has their own, empty preferences; may pin only a dashboard they can view (12H-73)", async () => {
    expect((await a2("home.prefs.get", { key: "home.dashboard_tabs" })).value).toEqual([]);
    expect((await a2("home.tabs.list")).items).toEqual([]);
    expect((await fails(a2("home.prefs.set", { key: "home.dashboard_tabs", value: [dashId] }))).details.reason).toBe("pin_not_visible");
    expect((await a1("home.prefs.get", { key: "home.dashboard_tabs" })).value).toEqual([dash2Id, dashId]);
  });

  it("a dashboard shared with me can be pinned; one that is not is refused; losing the share drops it from the tabs", async () => {
    const sh = await a1("metrics.dashboard.share.set", { dashboard_id: dashId, grantee_id: org.userA2.id });
    expect((await a2("home.prefs.set", { key: "home.dashboard_tabs", value: [dashId] })).value).toEqual([dashId]);
    // one shared, one not: the whole write is refused
    expect((await fails(a2("home.prefs.set", { key: "home.dashboard_tabs", value: [dashId, dash2Id] }))).details.reason).toBe("pin_not_visible");
    const tabs = await a2("home.tabs.list");
    expect(tabs.items.map((x: { id: string; role: string }) => [x.id, x.role])).toEqual([[dashId, "shared"]]);
    const list = await a1("metrics.dashboard.share.list", { dashboard_id: dashId });
    const shareId = (list.items.find((x: { id: string; grantee_id?: string }) => x.grantee_id === org.userA2.id) ?? sh).id;
    await a1("metrics.dashboard.share.remove", { dashboard_id: dashId, share_id: shareId });
    expect((await a2("home.tabs.list")).items).toEqual([]);
    // the pin stays in the saved list but never shows; pinning it again is refused
    expect((await fails(a2("home.prefs.set", { key: "home.dashboard_tabs", value: [dashId] }))).details.reason).toBe("pin_not_visible");
    await a2("home.prefs.set", { key: "home.dashboard_tabs", value: [] });
  });

  it("refuses unknown keys, bad values and more than 20 tabs; the server-only key `recent` is not writable", async () => {
    expect((await fails(a1("home.prefs.set", { key: "recent", value: [] }))).code).toBe("validation_error");
    expect((await fails(a1("home.prefs.set", { key: "home.dashboard_tabs", value: ["x"] }))).code).toBe("validation_error");
    expect((await fails(a1("home.prefs.set", { key: "home.dashboard_tabs", value: Array.from({ length: 21 }, () => dashId) }))).code).toBe("validation_error");
    expect((await fails(a1("home.prefs.get", { key: "recent" }))).code).toBe("validation_error");
  });

  it("a deleted dashboard drops out of the tabs", async () => {
    await a1("metrics.dashboard.delete", { dashboard_id: dash2Id });
    expect(ids(await a1("home.tabs.list"))).toEqual([dashId]);
  });
});

describe("recent (written by the read commands, listed by home.recent.list)", () => {
  let w1: ReturnType<typeof as>;
  let w2: ReturnType<typeof as>;
  beforeAll(() => {
    w1 = as(t, org.userA1.id, "web");
    w2 = as(t, org.userA2.id, "web");
  });
  const recent = async (who: ReturnType<typeof as>) => (await who("home.recent.list")).items as { type: string; id: string; name: string }[];

  it("opening a page on the web records it, newest first, one entry per item, at most 20", async () => {
    await w1("datahub.datahub.get", { datahub_id: dhId });
    await w1("form.form.get", { form_id: formId });
    await w1("metrics.dashboard.get", { dashboard_id: dashId });
    expect((await recent(w1)).map((e) => [e.type, e.id, e.name])).toEqual([["dashboard", dashId, "Dash một"], ["form", formId, "Form trang chủ"], ["datahub", dhId, "Bảng trang chủ"]]);
    // opening the first one again straight away writes nothing; opening an older one moves it to the top
    await w1("metrics.dashboard.get", { dashboard_id: dashId });
    await w1("datahub.datahub.get", { datahub_id: dhId });
    expect((await recent(w1)).map((e) => e.id)).toEqual([dhId, dashId, formId]);
    // the stored list is capped at 20 (older entries fall off)
    const old = Array.from({ length: 30 }, (_v, n) => ({ type: "datahub", id: `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`, at: "2026-01-01T00:00:00.000Z" }));
    await t.c.db.db.execute(sql`UPDATE user_prefs SET value = ${JSON.stringify(old)}::jsonb WHERE /*scope:system*/ user_id = ${org.userA1.id}::uuid AND key = 'recent'`);
    await w1("form.form.get", { form_id: formId });
    const stored = (await t.c.db.db.execute(sql`SELECT value FROM user_prefs WHERE /*scope:system*/ user_id = ${org.userA1.id}::uuid AND key = 'recent'`)).rows[0] as { value: { id: string }[] };
    expect(stored.value).toHaveLength(20);
    expect(stored.value[0]!.id).toBe(formId);
  });

  it("only the web counts as opening: an API or AI connection reading the same pages records nothing", async () => {
    await t.c.db.db.execute(sql`DELETE FROM user_prefs WHERE /*scope:system*/ user_id = ${org.userA1.id}::uuid AND key = 'recent'`);
    await a1("datahub.datahub.get", { datahub_id: dhId });
    await a1("metrics.dashboard.get", { dashboard_id: dashId });
    expect(await recent(a1)).toEqual([]);
  });

  it("a preview of a dashboard (recent=0) is not recorded; a normal view is", async () => {
    await w1("metrics.dashboard.view", { dashboard_id: dashId, recent: "0" });
    expect(await recent(w1)).toEqual([]);
    await w1("metrics.dashboard.view", { dashboard_id: dashId });
    expect((await recent(w1)).map((e) => e.id)).toEqual([dashId]);
  });

  it("nothing is recorded for a page the person cannot open (the read fails before it writes)", async () => {
    expect((await fails(w2("datahub.datahub.get", { datahub_id: dhId }))).code).toBe("not_found");
    expect((await fails(w2("form.form.get", { form_id: formId }))).code).toBe("not_found");
    expect(await recent(w2)).toEqual([]);
  });

  it("the list is private: each person has their own", async () => {
    await a1("metrics.dashboard.share.set", { dashboard_id: dashId, grantee_id: org.userA2.id });
    await w2("metrics.dashboard.view", { dashboard_id: dashId });
    expect((await recent(w2)).map((e) => e.id)).toEqual([dashId]);
    expect((await recent(w1)).map((e) => e.id)).toEqual([dashId]); // from the previous test, not from a2
  });

  it("an item whose right was withdrawn (share removed, dashboard gone) is filtered out when read, not shown by name", async () => {
    const shares = (await a1("metrics.dashboard.share.list", { dashboard_id: dashId })).items as { id: string }[];
    for (const s of shares) await a1("metrics.dashboard.share.remove", { dashboard_id: dashId, share_id: s.id });
    expect(await recent(w2)).toEqual([]);
    const d3 = (await a1("metrics.dashboard.create", { datahub_id: dhId, name: "Dash ba" })).id;
    await w1("metrics.dashboard.get", { dashboard_id: d3 });
    expect((await recent(w1)).map((e) => e.id)).toContain(d3);
    await a1("metrics.dashboard.delete", { dashboard_id: d3 });
    expect((await recent(w1)).map((e) => e.id)).not.toContain(d3);
  });

  it("an article: the author sees their own draft; another person cannot read it, so it is not recorded", async () => {
    const draft = await a1("knowledge.article.save", {
      title: "Bài trang chủ thử",
      summary: "Tóm tắt thử cho bài.",
      body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Quy trình tạo deal mới gồm nhiều bước: kiểm tra khách hàng, nhập thông tin cơ bản, chọn người tham gia và xác nhận tỉ lệ com với quản lý. ".repeat(3) }] }] },
      category: "business",
      type: "guide",
      tags: ["deal"],
    });
    const post = draft.post_id as string;
    await w1("knowledge.article.get", { id: post, source: "working" });
    expect((await recent(w1)).find((e) => e.id === post)?.name).toBe("Bài trang chủ thử");
    expect((await fails(w2("knowledge.article.get", { id: post }))).code).toBe("not_found");
    expect((await recent(w2)).map((e) => e.id)).not.toContain(post);
  });
});

describe("recent tables and datahub pins", () => {
  let w1: ReturnType<typeof as>;
  let w2: ReturnType<typeof as>;
  let tableId: string;
  let sharedDh: string;
  beforeAll(async () => {
    w1 = as(t, org.userA1.id, "web");
    w2 = as(t, org.userA2.id, "web");
    const x = await makeTable(a1, { name: "Kho bảng gần đây", columns: [{ name: "Mã", type: "text" }] });
    tableId = x.tableId;
    sharedDh = x.dhId;
  });
  const tables = async (who: ReturnType<typeof as>) => (await who("home.recent.tables")).items as { id: string; name: string; datahub_id: string; datahub_name: string }[];

  it("opening a table on the web records it in its own list, not in the home \"recent\" list", async () => {
    await w1("datahub.table.get", { table_id: tableId });
    expect(await tables(w1)).toMatchObject([{ id: tableId, name: "Bảng 1", datahub_id: sharedDh, datahub_name: "Kho bảng gần đây" }]);
    expect((await recentIds(w1)).includes(tableId)).toBe(false);
    // an API read records nothing; the list keeps one entry per table
    await a1("datahub.table.get", { table_id: tableId });
    await w1("datahub.table.get", { table_id: tableId });
    expect(await tables(w1)).toHaveLength(1);
  });

  it("a table whose right was withdrawn or that was deleted is filtered out", async () => {
    await a1("datahub.share.set", { datahub_id: sharedDh, grantee_id: org.userA2.id, permission: "view" });
    await w2("datahub.table.get", { table_id: tableId });
    expect((await tables(w2)).map((x) => x.id)).toEqual([tableId]);
    const shares = (await a1("datahub.share.list", { datahub_id: sharedDh })) as { id: string }[];
    for (const s of shares) await a1("datahub.share.remove", { datahub_id: sharedDh, share_id: s.id });
    expect(await tables(w2)).toEqual([]);
  });

  it("pins: stored per person, only datahubs the person may open, at most 50", async () => {
    expect((await a1("home.prefs.get", { key: "datahub.pins" })).value).toEqual([]);
    expect((await a1("home.prefs.set", { key: "datahub.pins", value: [sharedDh, sharedDh] })).value).toEqual([sharedDh]);
    expect((await a2("home.prefs.get", { key: "datahub.pins" })).value).toEqual([]);
    expect((await fails(a2("home.prefs.set", { key: "datahub.pins", value: [sharedDh] }))).details.reason).toBe("pin_not_visible");
    expect((await fails(a1("home.prefs.set", { key: "datahub.pins", value: Array.from({ length: 51 }, () => sharedDh) }))).code).toBe("validation_error");
    await a1("datahub.share.set", { datahub_id: sharedDh, grantee_id: org.userA2.id, permission: "view" });
    expect((await a2("home.prefs.set", { key: "datahub.pins", value: [sharedDh] })).value).toEqual([sharedDh]);
  });
});

describe("form pins", () => {
  it("pins: only forms of the person, stored per person", async () => {
    expect((await a1("home.prefs.get", { key: "form.pins" })).value).toEqual([]);
    expect((await a1("home.prefs.set", { key: "form.pins", value: [formId, formId] })).value).toEqual([formId]);
    expect((await a2("home.prefs.get", { key: "form.pins" })).value).toEqual([]);
    expect((await fails(a2("home.prefs.set", { key: "form.pins", value: [formId] }))).details.reason).toBe("pin_not_visible");
    expect((await a1("form.form.list")).items.find((f: { id: string }) => f.id === formId).is_quiz).toBe(false);
  });
});

describe("theme preference (12H-47)", () => {
  const mine = { mode: "system", accent: "teal", page: "cream" };
  it("unset gives Classic; set is per person; reset back to Classic", async () => {
    const classic = { mode: "light", accent: "classic", page: "classic" };
    expect((await a1("home.prefs.get", { key: "theme" })).value).toEqual(classic);
    expect((await a1("home.prefs.set", { key: "theme", value: mine })).value).toEqual(mine);
    expect((await a1("home.prefs.get", { key: "theme" })).value).toEqual(mine);
    expect((await a2("home.prefs.get", { key: "theme" })).value).toEqual(classic);
    expect((await a1("home.prefs.set", { key: "theme", value: classic })).value).toEqual(classic);
  });
  it("an old saved value that still has the removed backdrop key is accepted and read back", async () => {
    const old = { ...mine, backdrop: "img-bien" };
    expect((await a1("home.prefs.set", { key: "theme", value: old })).value).toEqual(old);
    expect((await a1("home.prefs.get", { key: "theme" })).value).toMatchObject(mine);
    await a1("home.prefs.set", { key: "theme", value: { mode: "light", accent: "classic", page: "classic" } });
  });
  it("a code outside the list, a free color, a missing or extra field is refused", async () => {
    for (const bad of [{ ...mine, accent: "neon" }, { ...mine, accent: "#ff0000" }, { ...mine, backdrop: 5 }, { ...mine, page: "x" }, { ...mine, mode: "auto" }, { mode: "dark" }, { ...mine, extra: 1 }, [], "dark"]) {
      expect((await fails(a1("home.prefs.set", { key: "theme", value: bad }))).code).toBe("validation_error");
    }
    expect((await a1("home.prefs.get", { key: "theme" })).value).toEqual({ mode: "light", accent: "classic", page: "classic" });
  });
});

describe("workhub shortcut keys (10L-C)", () => {
  it("unset gives an empty map; set is per person; a key can belong to one command only", async () => {
    expect((await a1("home.prefs.get", { key: "workhub.keys" })).value).toEqual({});
    const mine = { "workhub.add": "a", "workhub.today": "none", "workhub.cancel": "x" };
    expect((await a1("home.prefs.set", { key: "workhub.keys", value: mine })).value).toEqual(mine);
    expect((await a1("home.prefs.get", { key: "workhub.keys" })).value).toEqual(mine);
    expect((await a2("home.prefs.get", { key: "workhub.keys" })).value).toEqual({});
    for (const bad of [{ "workhub.add": "a", "workhub.today": "a" }, { "workhub.add": "" }, [], "n", { x: 1 }]) {
      expect((await fails(a1("home.prefs.set", { key: "workhub.keys", value: bad }))).code).toBe("validation_error");
    }
    expect((await a1("home.prefs.get", { key: "workhub.keys" })).value).toEqual(mine);
    expect((await a1("home.prefs.set", { key: "workhub.keys", value: {} })).value).toEqual({});
  });
});
