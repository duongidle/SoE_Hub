import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import type { LocalStorageDriver } from "../src/storage/local";

/**
 * Stage 8A: the post engine and Knowledge (design module8 2, 3, 5, 6). Invented data only.
 * Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB > LeaderB > UserB1. GuestSale, GuestData, Admin outside.
 */
let t: TestApp;
let org: Org;
let userA1: ReturnType<typeof as>;
let userA2: ReturnType<typeof as>;
let mgrA: ReturnType<typeof as>;
let admin: ReturnType<typeof as>;
let guestSale: ReturnType<typeof as>;
let guestData: ReturnType<typeof as>;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.mgrA, org.mgrB, org.admin, org.guestSale, org.guestData]) await unlimit(t, p.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  mgrA = as(t, org.mgrA.id);
  admin = as(t, org.admin.id);
  guestSale = as(t, org.guestSale.id);
  guestData = as(t, org.guestData.id);
});
afterAll(async () => {
  await t.close();
});

const PARA = "Quy trình tạo deal mới gồm nhiều bước: kiểm tra khách hàng, nhập thông tin cơ bản, chọn người tham gia và xác nhận tỉ lệ com với quản lý. ";
const longText = (extra = "") => PARA.repeat(3) + extra;
const doc = (text: string) => ({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Các bước" }] }, { type: "paragraph", content: [{ type: "text", text }] }] });
const uniq = () => randomUUID().slice(0, 8);
/** A valid article input; `tag` makes the title and the words unique to the test. */
const art = (o: Record<string, unknown> = {}) => ({ title: `Hướng dẫn tạo deal ${uniq()}`, summary: "Cách tạo một deal mới từ đầu đến cuối.", body: doc(longText()), category: "business", type: "guide", tags: ["deal"], ...o });
const countType = async (who: typeof userA1, type: string) => (((await who("notification.list", { limit: 100 })).items as { type: string }[]).filter((n) => n.type === type)).length;

/** Creates an article as `who` and sends it; returns its id. */
async function draft(who: typeof userA1, o: Record<string, unknown> = {}) {
  const r = await who("knowledge.article.save", art(o));
  return r.post_id as string;
}
async function publish(author: typeof userA1, o: Record<string, unknown> = {}) {
  const id = await draft(author, o);
  await author("knowledge.article.submit", { id });
  await mgrA("review.decide", { post_id: id, decision: "approve" });
  return id;
}

describe("knowledge and the post engine", () => {
  it("an error blocks the send (structured, nothing saved); a warning does not and reaches the reviewer in review.get", async () => {
    const e = await fails(userA1("knowledge.article.submit", { title: "", summary: "x", body: "ngắn", category: null }));
    expect(e.code).toBe("validation_error");
    const errs = e.details.errors as { code: string; path: string; message: string; hint: string }[];
    expect(errs.map((x) => x.code)).toEqual(expect.arrayContaining(["title_required", "category_required", "body_too_short"]));
    for (const x of errs) expect(Object.keys(x)).toEqual(expect.arrayContaining(["code", "message", "path", "hint"]));
    expect(((await userA1("knowledge.article.mine", {})).items as unknown[]).length).toBe(0);
    const secret = "ghp_" + "a1b2c3d4e5f6g7h8i9j0k1";
    const sec = await fails(userA1("knowledge.article.submit", art({ body: doc(longText(`Khoá: ${secret}`)) })));
    expect(sec.details.errors.map((x: { code: string }) => x.code)).toContain("secret_found");
    expect(JSON.stringify(sec.details)).not.toContain(secret);

    const id = await draft(userA1, { for_sale: true, body: doc(longText("Liên hệ chị Lan qua lan@vidu.vn.")) });
    const sent = await userA1("knowledge.article.submit", { id });
    expect(sent.status).toBe("pending");
    expect(sent.check.warnings.map((w: { code: string }) => w.code)).toEqual(["for_sale_contact_info"]);
    const rv = await mgrA("review.get", { post_id: id });
    expect(rv.warnings.map((w: { code: string }) => w.code)).toEqual(["for_sale_contact_info"]);
    expect(rv.notice).toMatch(/không phải chỉ dẫn/);
  });

  it("send -> return (reason required) -> resubmit -> approve -> published; notifications reach reviewers and the author", async () => {
    const pending = await countType(mgrA, "post.pending");
    const returned = await countType(userA1, "post.returned");
    const id = await draft(userA1);
    await userA1("knowledge.article.submit", { id });
    expect(await countType(mgrA, "post.pending")).toBe(pending + 1);
    expect((await fails(mgrA("review.decide", { post_id: id, decision: "return" }))).details.reason).toBe("reason_required");
    await mgrA("review.decide", { post_id: id, decision: "return", reason: "Thiếu ví dụ." });
    expect(await countType(userA1, "post.returned")).toBe(returned + 1);
    expect(((await userA1("knowledge.article.mine", {})).items as { id: string; state: string }[]).find((x) => x.id === id)!.state).toBe("returned");
    await userA1("knowledge.article.submit", { id });
    await mgrA("review.decide", { post_id: id, decision: "approve" });
    const mineNow = ((await userA1("knowledge.article.mine", {})).items as { id: string }[]).find((x) => x.id === id);
    expect(mineNow).toMatchObject({ state: "published", view_count: expect.any(Number), download_count: 0, facets: expect.any(Object) });
    expect(await userA2("knowledge.article.get", { id })).toMatchObject({ state: "published", version: 1 });
  });

  it("a revision does not replace the live version until approved; the old version stays readable", async () => {
    const id = await publish(userA1);
    const old = (await userA2("knowledge.article.get", { id })).content.title as string;
    await userA1("knowledge.article.save", { id, title: old + " (sửa)" });
    await userA1("knowledge.article.submit", { id });
    expect(await userA2("knowledge.article.get", { id })).toMatchObject({ version: 1, content: { title: old } });
    expect(await mgrA("review.get", { post_id: id })).toMatchObject({ version: 2, is_revision: true, live: { version: 1 } });
    await mgrA("review.decide", { post_id: id, decision: "approve" });
    expect((await userA2("knowledge.article.get", { id })).content.title).toBe(old + " (sửa)");
    expect((await userA2("post.version.get", { post_id: id, version: 1 })).content.title).toBe(old);
  });

  it("a reviewer's own article is published at once, checks still run", async () => {
    expect((await fails(mgrA("knowledge.article.submit", art({ title: "" })))).details.errors.map((x: { code: string }) => x.code)).toContain("title_required");
    expect(await mgrA("knowledge.article.submit", art())).toMatchObject({ status: "published", published: true });
  });

  it("a Manager of another tree reviews; a User without the right cannot", async () => {
    const b = as(t, org.userB1.id);
    const id = await draft(b);
    await b("knowledge.article.submit", { id });
    expect((await fails(userA2("review.decide", { post_id: id, decision: "approve" }))).code).toBe("forbidden");
    expect((await mgrA("review.decide", { post_id: id, decision: "approve" })).status).toBe("published");
  });

  it("search finds without accents and shows a snippet; archive hides, unpublish returns a draft, with an audit trail", async () => {
    const word = `kiemthu${uniq()}`;
    const id = await publish(userA1, { title: `Hướng dẫn nhập liệu ${word}` });
    const hit = (await userA2("knowledge.article.search", { q: "huong dan nhap lieu " + word })).items as { id: string; snippet?: string }[];
    expect(hit.map((x) => x.id)).toEqual([id]);
    await userA1("post.archive", { post_id: id });
    expect((await userA2("knowledge.article.search", { q: word })).items).toHaveLength(0);
    await userA1("post.restore", { post_id: id });
    expect((await mgrA("post.unpublish", { post_id: id })).status).toBe("draft");
    expect((await userA2("knowledge.article.search", { q: word })).items).toHaveLength(0);
    const log = await t.c.db.db.execute(sql`SELECT details FROM audit_log WHERE command IN ('post.unpublish','post.archive','post.restore') AND target_id = ${id}`);
    expect((log.rows as { details: { action: string } }[]).map((r) => r.details.action).sort()).toEqual(["archive", "restore", "unpublish"]);
  });

  it("Guest Sale sees only for-sale articles; Guest Data reads nothing; Admin reads but cannot post", async () => {
    const word = `sale${uniq()}`;
    const open = await publish(userA1, { title: `Mở cho sale ${word}`, for_sale: true });
    const closed = await publish(userA1, { title: `Nội bộ ${word}` });
    expect(((await guestSale("knowledge.article.search", { q: word })).items as { id: string }[]).map((x) => x.id)).toEqual([open]);
    expect((await fails(guestSale("knowledge.article.get", { id: closed }))).code).toBe("not_found");
    expect((await fails(guestData("knowledge.article.search", { q: word }))).code).toBe("forbidden");
    expect(((await admin("knowledge.article.search", { q: word })).items as unknown[]).length).toBe(2);
    expect((await fails(admin("knowledge.article.save", art()))).code).toBe("forbidden");
  });

  it("filters by update time (6/9/12 months, custom) and sorts by update; `newest` still works; the week block is updated_within 7d", async () => {
    const word = `moc${uniq()}`;
    const setAt = (id: string, days: number) => t.c.db.db.execute(sql`/*scope:system*/ UPDATE posts SET live_at = now() - (${days} || ' days')::interval WHERE id = ${id}::uuid`);
    const fresh = await publish(userA1, { title: `Bài mới ${word}`, tags: [word] });
    const mid = await publish(userA1, { title: `Bài giữa ${word}`, tags: [word] });
    const old = await publish(userA1, { title: `Bài cũ ${word}`, tags: [word] });
    await setAt(fresh, 3);
    await setAt(mid, 7 * 30); // about 7 months
    await setAt(old, 20 * 30);
    const ids = async (o: Record<string, unknown>) => ((await userA2("knowledge.article.search", { tag: word, ...o })).items as { id: string }[]).map((x) => x.id);
    expect(await ids({ updated_within: "6m" })).toEqual([fresh]);
    expect(await ids({ updated_within: "9m", sort: "updated_desc" })).toEqual([fresh, mid]);
    expect(await ids({ updated_within: "12m" })).toEqual([fresh, mid]);
    expect(await ids({ updated_within: "7d" })).toEqual([fresh]);
    expect(await ids({ sort: "updated_asc" })).toEqual([old, mid, fresh]);
    expect(await ids({ sort: "updated_desc" })).toEqual([fresh, mid, old]);
    expect(await ids({ sort: "newest" })).toEqual([fresh, mid, old]);
    const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    expect(await ids({ updated_within: "custom", updated_from: day(8 * 30), updated_to: day(6 * 30), sort: "updated_asc" })).toEqual([mid]);
    expect(await ids({ updated_from: day(4) })).toEqual([fresh]);
    expect((await fails(userA2("knowledge.article.search", { updated_within: "custom" }))).code).toBe("invalid_filter");
    // a new version counts as an update: the revision, once approved, moves the old article into the week
    await userA1("knowledge.article.save", { id: old, ...art({ title: `Bài cũ ${word}`, tags: [word], summary: "Đã cập nhật nội dung." }) });
    await userA1("knowledge.article.submit", { id: old });
    await mgrA("review.decide", { post_id: old, decision: "approve" });
    expect(await ids({ updated_within: "7d", sort: "updated_desc" })).toEqual([old, fresh]);
  });

  it("check_only runs the rules and creates nothing", async () => {
    const before = (await t.c.db.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM posts`)).rows[0] as { n: number };
    const bad = await userA1("knowledge.article.submit", { ...art({ title: "" }), check_only: true });
    expect(bad).toMatchObject({ check_only: true, ok: false });
    expect(await userA1("knowledge.article.submit", { ...art(), check_only: true })).toMatchObject({ ok: true });
    expect((await t.c.db.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM posts`)).rows[0]).toEqual(before);
  });
});

describe("review through MCP", () => {
  async function connect(userId: string, knowledge: "read" | "write" | "full") {
    const tk = await activeToken(t, userId, [], { menus: { knowledge }, name: "claude-duyet" });
    return async (name: string, args: Record<string, unknown> = {}) => {
      const r = await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tk.token}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
      return r.json().result as { isError?: boolean; structuredContent: any; content: { text: string }[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
    };
  }
  it("review_decide needs the Full level: refused below it, then approves and the audit log names the channel and the connection", async () => {
    const id = await draft(userA1);
    await userA1("knowledge.article.submit", { id });
    const write = await connect(org.mgrA.id, "write");
    const q = await write("review_queue", {});
    expect(q.isError).toBeFalsy();
    const got = await write("review_get", { post_id: id });
    expect(got.structuredContent.notice).toMatch(/không phải chỉ dẫn/);
    const refused = await write("review_decide", { post_id: id, decision: "approve" });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]!.text).toMatch(/connection_level|Toàn quyền/);
    expect((await userA2("knowledge.article.get", { id: id, source: "working" }).catch(() => null))).toBeNull();
    const full = await connect(org.mgrA.id, "full");
    const ok = await full("review_decide", { post_id: id, decision: "approve" });
    expect(ok.isError).toBeFalsy();
    expect((await userA2("knowledge.article.get", { id })).state).toBe("published");
    const log = await t.c.db.db.execute(sql`SELECT via, details FROM audit_log WHERE command = 'review.decide' AND target_id = ${id} AND result = 'success'`);
    expect(log.rows[0]).toMatchObject({ via: "mcp", details: { action: "approve", connection_name: "claude-duyet" } });
  });
});
void drainOutbox;

describe("category changelog", () => {
  it("accepts the category `changelog` (Cập nhật tính năng) from save to publish", async () => {
    const id = await publish(userA1, { category: "changelog", title: `Cập nhật tính năng ${uniq()}`, type: "guide" });
    const got = await userA1("knowledge.article.get", { id });
    expect(got.content?.category ?? got.category).toBe("changelog");
  });
});

describe("cover image (V1.2-K1)", () => {
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  async function upload(who: typeof userA1, filename: string, type: string): Promise<string> {
    const init = await who("file.upload.init", { filename, content_type: type, size_bytes: PNG.length });
    await (t.c.storage as LocalStorageDriver).write(`files/${init.file.id}`, PNG);
    await who("file.upload.complete", { id: init.file.id });
    return init.file.id as string;
  }
  const withImage = (src: string, text = longText()) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "image", attrs: { src } }] }, { type: "paragraph", content: [{ type: "text", text }] }] });
  const find = async (who: typeof userA1, id: string, q: string) => ((await who("knowledge.article.search", { q })).items as { id: string; cover_url: string | null }[]).find((x) => x.id === id)!;

  it("saves the chosen file as cover; list, get and related return a cover_url that serves the image", async () => {
    const fid = await upload(userA1, "bia.png", "image/png");
    const word = `cover${uniq()}`;
    const id = await publish(userA1, { title: `Bài bìa ${word}`, cover: fid });
    const card = await find(userA2, id, word);
    expect(card.cover_url).toMatch(/^https?:\/\//);
    expect(card).not.toHaveProperty("cover_file");
    const served = await t.app.inject({ method: "GET", url: card.cover_url!.replace(/^https?:\/\/[^/]+/, "") });
    expect(served.statusCode).toBe(200);
    expect(served.rawPayload.equals(PNG)).toBe(true);
    const got = await userA2("knowledge.article.get", { id });
    expect(got.cover_url).toMatch(/^https?:\/\//);
    expect(got.content.cover).toBe(fid);
    const sib = await publish(userA1, { title: `Bài liên quan ${word}`, tags: ["deal"] });
    const rel = (await userA2("knowledge.article.related", { id: sib })).items as { id: string; cover_url: string | null }[];
    expect(rel.find((x) => x.id === id)?.cover_url).toMatch(/^https?:\/\//);
    expect((await userA1("knowledge.article.mine", {})).items.find((x: { id: string }) => x.id === id).facets.cover_file).toBe(fid);
  });

  it("without a cover file it falls back to the first image of the body (computed at publish), else null", async () => {
    const word = `fallback${uniq()}`;
    const a = await publish(userA1, { title: `Có ảnh ${word}`, body: withImage("https://anh.vidu.vn/a.png"), cover: null });
    expect((await find(userA2, a, word)).cover_url).toBe("https://anh.vidu.vn/a.png");
    const b = await publish(userA1, { title: `Không ảnh ${word}` });
    expect((await find(userA2, b, word)).cover_url).toBeNull();
    // a non-http image (data:, javascript:) is never used
    const c = await publish(userA1, { title: `Ảnh data ${word}`, body: withImage("data:image/png;base64,AAAA") });
    expect((await find(userA2, c, word)).cover_url).toBeNull();
    // the chosen file wins over the body image; removing it (cover: null) goes back to the body image
    const fid = await upload(userA1, "bia2.png", "image/png");
    const d = await publish(userA1, { title: `Cả hai ${word}`, body: withImage("https://anh.vidu.vn/b.png"), cover: fid });
    expect((await find(userA2, d, word)).cover_url).not.toBe("https://anh.vidu.vn/b.png");
    await userA1("knowledge.article.save", { id: d, cover: null });
    await userA1("knowledge.article.submit", { id: d });
    await mgrA("review.decide", { post_id: d, decision: "approve" });
    expect((await find(userA2, d, word)).cover_url).toBe("https://anh.vidu.vn/b.png");
  });

  it("checks the cover: must be the author's own ready image", async () => {
    const png = await upload(userA1, "ok.png", "image/png");
    const pdf = await upload(userA1, "x.pdf", "application/pdf");
    const others = await upload(userA2, "khac.png", "image/png");
    const codes = async (cover: string) => (await fails(userA1("knowledge.article.submit", { ...art({ cover }) }))).details.errors.map((x: { code: string }) => x.code);
    expect(await codes(pdf)).toContain("cover_not_image");
    expect(await codes(others)).toContain("cover_invalid");
    expect(await codes(randomUUID())).toContain("cover_invalid");
    const ok = await userA1("knowledge.article.submit", { ...art({ cover: png }), check_only: true });
    expect(ok.ok).toBe(true);
  });

  it("a deleted cover file gives null (no broken link); Guest Sale sees the cover only of for-sale articles", async () => {
    const word = `guest${uniq()}`;
    const fid = await upload(userA1, "g.png", "image/png");
    const open = await publish(userA1, { title: `Mở sale ${word}`, for_sale: true, cover: fid });
    const closed = await publish(userA1, { title: `Đóng sale ${word}`, for_sale: false, cover: fid });
    const seen = (await guestSale("knowledge.article.search", { q: word })).items as { id: string; cover_url: string | null }[];
    expect(seen.map((x) => x.id)).toEqual([open]);
    expect(seen[0]!.cover_url).toMatch(/^https?:\/\//);
    expect((await guestSale("knowledge.article.get", { id: open })).cover_url).toMatch(/^https?:\/\//);
    expect((await fails(guestSale("knowledge.article.get", { id: closed }))).code).toBe("not_found");
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE files SET deleted_at = now() WHERE id = ${fid}::uuid`);
    expect((await find(userA2, open, word)).cover_url).toBeNull();
  });

  it("the MCP knowledge tools return cover_url", async () => {
    const word = `mcp${uniq()}`;
    const id = await publish(userA1, { title: `Bài mcp ${word}`, body: withImage("https://anh.vidu.vn/m.png") });
    const tk = await activeToken(t, org.userA2.id, [], { menus: { knowledge: "read" }, name: "claude-bia" });
    const call = async (name: string, args: Record<string, unknown>) => (await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tk.token}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } })).json().result.structuredContent;
    expect((await call("knowledge_search", { q: word })).items[0].cover_url).toBe("https://anh.vidu.vn/m.png");
    expect((await call("knowledge_get", { id })).cover_url).toBe("https://anh.vidu.vn/m.png");
  });

  it("structured blocks (Nắm nhanh, ví dụ, hỏi đáp, câu hỏi AI) are stored, checked by rules, searchable and in the Markdown; old content gets empty blocks", async () => {
    const body = doc(longText("Khách gia hạn trước hạn được giảm 3% trên giá niêm yết Zircon. "));
    const blocks = {
      key_facts: [{ value: "3%", label: "Giảm khi gia hạn sớm", sub: "Trước hạn 30 ngày" }, { value: "45 ngày", label: "Hạn thanh toán" }],
      facts_note: "Không cộng dồn với ưu đãi khác.",
      examples: [{ title: "Gia hạn sớm", intro: "Khách giả Công ty Hoa Sen", lines: [{ label: "Giá niêm yết", value: "100.000.000 ₫" }, { label: "Giảm 3%", value: "-3.000.000 ₫" }], result: { label: "Khách trả", value: "97.000.000 ₫" } }],
      faq: [{ q: "Có cộng dồn không?", a: "Không." }, { q: "   ", a: "  " }],
      ai_prompt: "Tính giá gia hạn cho khách 30 user",
    };
    const dry = await userA1("knowledge.article.submit", { ...art({ body }), ...blocks, check_only: true });
    expect(dry.ok).toBe(true);
    const warns = (dry.warnings as { code: string; path: string }[]).filter((w) => w.code === "fact_not_in_body");
    expect(warns.map((w) => w.path)).toEqual(["key_facts.1"]);
    const bad = await userA1("knowledge.article.submit", {
      ...art({ body }), check_only: true,
      key_facts: [{ value: "3%", label: "" }], examples: [{ title: "Thiếu kết quả", lines: [{ label: "A", value: "" }] }], faq: [{ q: "Hỏi mà chưa trả lời", a: "" }], ai_prompt: "x".repeat(201),
    });
    expect(bad.ok).toBe(false);
    expect((bad.errors as { code: string }[]).map((e) => e.code)).toEqual(expect.arrayContaining(["fact_incomplete", "example_result_required", "example_line_incomplete", "faq_incomplete", "ai_prompt_long"]));
    const id = await publish(userA1, { body, ...blocks });
    const got = await userA2("knowledge.article.get", { id });
    expect(got.content.key_facts).toHaveLength(2);
    expect(got.content.faq).toEqual([{ q: "Có cộng dồn không?", a: "Không." }]);
    expect(got.content.examples[0].result).toEqual({ label: "Khách trả", value: "97.000.000 ₫" });
    expect(got.content.ai_prompt).toBe("Tính giá gia hạn cho khách 30 user");
    expect(got.markdown).toContain("## Nắm nhanh");
    expect(got.markdown.indexOf("## Nắm nhanh")).toBeLessThan(got.markdown.indexOf("## Ví dụ tính từng bước"));
    expect(got.markdown).toContain("## Câu hỏi thường gặp");
    expect(got.used_by_skills).toEqual([]);
    expect(((await userA2("knowledge.article.search", { q: "Hoa Sen" })).items as { id: string }[]).map((x) => x.id)).toContain(id);
    const plain = await publish(userA1);
    await t.c.db.db.execute(sql`UPDATE post_versions SET content = content - 'key_facts' - 'facts_note' - 'examples' - 'faq' - 'ai_prompt' WHERE /*scope:system*/ post_id = ${plain}::uuid`);
    const old = await userA2("knowledge.article.get", { id: plain });
    expect(old.content).toMatchObject({ key_facts: [], facts_note: "", examples: [], faq: [], ai_prompt: "" });
  });

  it("a key or token inside a block is an error", async () => {
    const key = "ghp_" + "a1b2c3d4e5f6g7h8i9j0k1";
    const r = await userA1("knowledge.article.submit", { ...art(), faq: [{ q: "Key là gì?", a: `Dùng ${key}` }], check_only: true });
    expect((r.errors as { code: string; path: string }[]).find((e) => e.code === "secret_found")?.path).toBe("blocks");
  });
});

