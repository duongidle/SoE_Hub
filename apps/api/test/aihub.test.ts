import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, fails, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** Stage 8B: AI Hub skills on the post engine (design module8 4, 5). Invented data only. */
let t: TestApp;
let org: Org;
let userA1: ReturnType<typeof as>;
let userA2: ReturnType<typeof as>;
let mgrA: ReturnType<typeof as>;
let guestSale: ReturnType<typeof as>;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.mgrA, org.guestSale]) await unlimit(t, p.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  mgrA = as(t, org.mgrA.id);
  guestSale = as(t, org.guestSale.id);
});
afterAll(async () => {
  await t.close();
});

const uniq = () => randomUUID().slice(0, 8).replace(/[0-9]/g, "x");
const DESC = "Soạn email chào hàng cho khách mới. Dùng khi sale cần viết email đầu tiên cho một khách.";
const skillMd = (name: string, desc = DESC, body = "# Email chào hàng\n\nXem mẫu ở [mẫu](references/mau.md).\n") => `---\nname: ${name}\ndescription: ${desc}\n---\n${body}`;
const pkg = (name: string, extra: Record<string, { content: string }> = {}) => [
  { path: "SKILL.md", content: skillMd(name) },
  { path: "references/mau.md", content: "Kính gửi anh/chị, cảm ơn đã quan tâm." },
  ...Object.entries(extra).map(([path, v]) => ({ path, content: v.content })),
];
const base = (name: string, o: Record<string, unknown> = {}) => ({ files: pkg(name), group: "sales", version: "1.0.0", tags: ["email"], clients: ["claude_code"], ...o });
const zipOf = async (files: Record<string, string>) => {
  const z = new JSZip();
  for (const [p, c] of Object.entries(files)) z.file(p, c);
  return (await z.generateAsync({ type: "nodebuffer" })).toString("base64");
};

describe("AI Hub skills", () => {
  it("a valid zip is posted, a reviewer approves, it is found, and the download/skill_get give back the right files", async () => {
    const name = `email-${uniq()}`;
    const zip_base64 = await zipOf({ [`${name}/SKILL.md`]: skillMd(name), [`${name}/references/mau.md`]: "Kính gửi anh/chị." });
    const sent = await userA1("skill.package.submit", { zip_base64, group: "sales", clients: ["claude_code"], tags: ["Email"] });
    expect(sent.status).toBe("pending");
    expect(((await mgrA("review.queue", { kind: "skill" })).items as { post_id: string }[]).map((x) => x.post_id)).toContain(sent.post_id);
    await mgrA("review.decide", { post_id: sent.post_id, decision: "approve" });
    const found = (await userA2("skill.package.search", { q: "chao hang email", group: "sales" })).items as { id: string; name: string }[];
    expect(found.map((x) => x.name)).toContain(name);
    const got = await userA2("skill.package.get", { id: sent.post_id, include_files: true });
    expect(got.skill_md).toContain(`name: ${name}`);
    expect(got.tree.map((x: { path: string }) => x.path)).toEqual(["SKILL.md", "references/mau.md"]);
    expect(got.install.claude_code).toContain(`~/.claude/skills/${name}`);
    expect(got.files.find((f: { path: string }) => f.path === "references/mau.md").content).toBe("Kính gửi anh/chị.");
    const dl = await userA2("skill.package.download", { id: sent.post_id });
    const back = await JSZip.loadAsync(Buffer.from(dl.content_base64, "base64"));
    expect(Object.values(back.files).filter((f) => !f.dir).map((f) => f.name).sort()).toEqual(["SKILL.md", "references/mau.md"]);
    expect((await userA2("skill.package.search", { q: name })).items[0].download_count).toBe(1);
    const tk = await activeToken(t, org.userA2.id, [], { menus: { aihub: "read" }, name: "claude-cai" });
    const r = await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tk.token}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "skill_get", arguments: { id: sent.post_id } } } });
    const files = r.json().result.structuredContent.files as { path: string; content: string }[];
    expect(files.map((f) => f.path)).toEqual(["SKILL.md", "references/mau.md"]);
  });

  it("display_name is stored, returned, searchable with and without accents, and can be changed or cleared in a new version", async () => {
    const name = `hienthi-${uniq()}`;
    const long = await userA1("skill.package.submit", { ...base(name), check_only: true, display_name: "x".repeat(81) }).catch((e) => e);
    expect(long).toBeTruthy();
    const sent = await userA1("skill.package.submit", { ...base(name), display_name: "  Tính  com   dự kiến Zebra  " });
    await mgrA("review.decide", { post_id: sent.post_id, decision: "approve" });
    const got = await userA2("skill.package.get", { id: sent.post_id });
    expect(got.display_name).toBe("Tính com dự kiến Zebra");
    expect(got.name).toBe(name);
    for (const q of ["Tính com dự kiến Zebra", "tinh com du kien zebra", "zebra"]) {
      const items = (await userA2("skill.package.search", { q })).items as { id: string; display_name: string | null }[];
      expect(items.find((x) => x.id === sent.post_id)?.display_name).toBe("Tính com dự kiến Zebra");
    }
    const mine = (await userA1("skill.package.mine", {})).items as { id: string; display_name: string | null }[];
    expect(mine.find((x) => x.id === sent.post_id)?.display_name).toBe("Tính com dự kiến Zebra");
    // a new version without display_name keeps it; null clears it
    const keep = await userA1("skill.package.submit", { id: sent.post_id, ...base(name), version: "1.1.0" });
    await mgrA("review.decide", { post_id: keep.post_id, decision: "approve" });
    expect((await userA2("skill.package.get", { id: sent.post_id })).display_name).toBe("Tính com dự kiến Zebra");
    const clear = await userA1("skill.package.submit", { id: sent.post_id, ...base(name), version: "1.2.0", display_name: null });
    await mgrA("review.decide", { post_id: clear.post_id, decision: "approve" });
    expect((await userA2("skill.package.get", { id: sent.post_id })).display_name).toBeNull();
  });

  it("a .env file or a key blocks the send (error has the file path, the key is never echoed); a hostile zip path is refused", async () => {
    const key = "ghp_" + "a1b2c3d4e5f6g7h8i9j0k1";
    const e = await fails(userA1("skill.package.submit", base(`khoa-${uniq()}`, { files: [...pkg(`khoa-${uniq()}`), { path: ".env", content: "A=1" }, { path: "scripts/run.sh", content: `export T=${key}` }] })));
    expect(e.code).toBe("validation_error");
    const errs = e.details.errors as { code: string; path: string }[];
    expect(errs).toEqual(expect.arrayContaining([expect.objectContaining({ code: "forbidden_file", path: ".env" }), expect.objectContaining({ code: "secret_found", path: "scripts/run.sh" })]));
    expect(JSON.stringify(e.details)).not.toContain(key);
    const evil = await fails(userA1("skill.package.save", { zip_base64: await zipOf({ "SKILL.md": skillMd("x-skill"), "../evil.md": "x" }) }));
    expect(evil.code).toBe("validation_error");
  });

  it("a personal path and a look-alike skill only warn; the warnings reach the reviewer in review.get; same name cannot go live twice", async () => {
    const name = `bao-gia-${uniq()}`;
    const first = await userA1("skill.package.submit", base(name));
    await mgrA("review.decide", { post_id: first.post_id, decision: "approve" });
    const files = [{ path: "SKILL.md", content: skillMd(name, DESC, "# Ghi chú\n\nLưu tại /Users/vidu/Desktop/mau.\n") }];
    const sent = await userA2("skill.package.submit", { files, group: "sales", version: "1.0.0" });
    expect(sent.status).toBe("pending");
    const codes = (sent.check.warnings as { code: string }[]).map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(["personal_path", "similar_skill"]));
    const rv = await mgrA("review.get", { post_id: sent.post_id });
    expect((rv.warnings as { code: string }[]).map((w) => w.code)).toEqual(expect.arrayContaining(["personal_path", "similar_skill"]));
    const clash = await fails(mgrA("review.decide", { post_id: sent.post_id, decision: "approve" }));
    expect(clash.details.reason).toBe("skill_name_taken");
  });

  it("replaces must be a live skill of the same author (check, and again when it goes live)", async () => {
    const name = `thay-the-${uniq()}`;
    const a = await userA1("skill.package.submit", base(name));
    await mgrA("review.decide", { post_id: a.post_id, decision: "approve" });
    const other = `khac-${uniq()}`;
    const bad = await fails(userA2("skill.package.submit", base(other, { replaces: a.post_id })));
    expect(bad.code).toBe("validation_error");
    expect(bad.details.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "replaces_invalid", message: "Chỉ chọn được skill do chính bạn là tác giả." })]));
    const dry = await userA2("skill.package.submit", { ...base(other, { replaces: a.post_id }), check_only: true });
    expect(dry.ok).toBe(false);
    expect(dry.errors.map((x: { code: string }) => x.code)).toContain("replaces_invalid");
    // A version sent before the rule: pending with someone else's skill in replaces. The reviewer cannot approve it.
    const sent = await userA2("skill.package.submit", base(other));
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE post_versions SET content = jsonb_set(content, '{replaces}', to_jsonb(${a.post_id}::text)) WHERE post_id = ${sent.post_id}::uuid`);
    const stop = await fails(mgrA("review.decide", { post_id: sent.post_id, decision: "approve" }));
    expect(stop.details.errors).toEqual(expect.arrayContaining([expect.objectContaining({ code: "replaces_invalid" })]));
    const live = (await t.c.db.db.execute(sql`/*scope:system*/ SELECT archived_at FROM posts WHERE id = ${a.post_id}::uuid`)).rows[0] as { archived_at: unknown };
    expect(live.archived_at).toBeNull();
    // Same author: still works, the old skill is archived.
    const v2 = await userA1("skill.package.submit", base(name, { replaces: a.post_id, version: "1.1.0" }));
    expect(v2.status).toBe("pending");
    await mgrA("review.decide", { post_id: v2.post_id, decision: "approve" });
    const old = (await t.c.db.db.execute(sql`/*scope:system*/ SELECT archived_at FROM posts WHERE id = ${a.post_id}::uuid`)).rows[0] as { archived_at: unknown };
    expect(old.archived_at).not.toBeNull();
  });

  it("editing a published skill with no draft (page /ai-hub/tai-len/$id): no working version, the author's plain read is the live one, a submit with id starts version 2", async () => {
    // The edit page reads ?source=working and falls back to the plain read on not_found (web library/read-for-edit.ts, test apps/web/test/read-for-edit.test.ts).
    const name = `sua-ban-song-${uniq()}`;
    const old = await userA1("skill.package.submit", base(name));
    await mgrA("review.decide", { post_id: old.post_id, decision: "approve" });
    const sent = await userA1("skill.package.submit", base(name, { replaces: old.post_id, version: "1.1.0", change_note: "Bản đầu." }));
    await mgrA("review.decide", { post_id: sent.post_id, decision: "approve" });
    expect((await fails(userA1("skill.package.get", { id: sent.post_id, source: "working" }))).code).toBe("not_found");
    const live = await userA1("skill.package.get", { id: sent.post_id });
    expect(live).toMatchObject({ version: 1, version_status: "published", working: null, replaces: old.post_id, package_version: "1.1.0", view_count: 0, is_author: true });
    expect(live.tree.map((x: { path: string }) => x.path)).toEqual(["SKILL.md", "references/mau.md"]);
    // What the page sends from that state: the fields without a new package, `replaces` cleared (the replaced skill is archived now).
    const again = await fails(userA1("skill.package.submit", { id: sent.post_id, version: "1.2.0", replaces: old.post_id }));
    expect(again.details.errors.map((x: { code: string }) => x.code)).toEqual(["replaces_invalid"]);
    const v2 = await userA1("skill.package.submit", { id: sent.post_id, group: "sales", tags: ["email"], clients: ["claude_code"], version: "1.2.0", change_note: "Thêm mẫu.", replaces: null });
    expect(v2).toMatchObject({ post_id: sent.post_id, version: 2, status: "pending" });
    expect((await userA1("skill.package.get", { id: sent.post_id, source: "working" })).version).toBe(2);
    await mgrA("review.decide", { post_id: sent.post_id, decision: "approve" });
    const after = await userA2("skill.package.get", { id: sent.post_id, include_files: true });
    expect(after).toMatchObject({ version: 2, live_version: 2, package_version: "1.2.0", change_note: "Thêm mẫu.", replaces: null, name });
    expect(after.files.map((f: { path: string }) => f.path)).toEqual(["SKILL.md", "references/mau.md"]);
  });

  it("check_only creates nothing", async () => {
    const before = (await t.c.db.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM posts`)).rows[0];
    const bad = await userA1("skill.package.submit", { files: [{ path: "README.md", content: "x" }], check_only: true });
    expect(bad).toMatchObject({ check_only: true, ok: false });
    expect(bad.errors.map((x: { code: string }) => x.code)).toContain("skill_md_missing");
    expect(await userA1("skill.package.submit", { ...base(`ok-${uniq()}`), check_only: true })).toMatchObject({ ok: true });
    expect((await t.c.db.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM posts`)).rows[0]).toEqual(before);
  });

  it("filters by update time, sorts by update and downloads (downloads_desc, old names kept); a new version moves a skill into the week", async () => {
    const tag = `moc${uniq()}`;
    const mk = async (n: string, o: Record<string, unknown> = {}) => {
      const sent = await userA1("skill.package.submit", base(n, { tags: [tag], ...o }));
      await mgrA("review.decide", { post_id: sent.post_id, decision: "approve" });
      return sent.post_id as string;
    };
    const setAt = (id: string, days: number) => t.c.db.db.execute(sql`/*scope:system*/ UPDATE posts SET live_at = now() - (${days} || ' days')::interval WHERE id = ${id}::uuid`);
    const fresh = await mk(`fresh-${uniq()}`);
    const mid = await mk(`mid-${uniq()}`);
    const old = await mk(`old-${uniq()}`);
    await setAt(fresh, 2);
    await setAt(mid, 7 * 30);
    await setAt(old, 20 * 30);
    await userA2("skill.package.download", { id: old });
    await userA2("skill.package.download", { id: old });
    await userA2("skill.package.download", { id: mid });
    const ids = async (o: Record<string, unknown>) => ((await userA2("skill.package.search", { tag, ...o })).items as { id: string }[]).map((x) => x.id);
    expect(await ids({ updated_within: "6m" })).toEqual([fresh]);
    expect(await ids({ updated_within: "12m", sort: "updated_desc" })).toEqual([fresh, mid]);
    expect(await ids({ sort: "updated_asc" })).toEqual([old, mid, fresh]);
    expect(await ids({ sort: "newest" })).toEqual([fresh, mid, old]);
    expect(await ids({ sort: "downloads_desc" })).toEqual([old, mid, fresh]);
    expect(await ids({ sort: "downloads" })).toEqual([old, mid, fresh]);
    const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    expect(await ids({ updated_within: "custom", updated_from: day(8 * 30), updated_to: day(6 * 30) })).toEqual([mid]);
    // a new version published now lifts the old skill into the week
    const name = (await userA2("skill.package.get", { id: old })).name as string;
    const rev = await userA1("skill.package.submit", { id: old, ...base(name, { tags: [tag], version: "1.1.0", change_note: "Cập nhật mẫu." }) });
    await mgrA("review.decide", { post_id: rev.post_id, decision: "approve" });
    expect(await ids({ updated_within: "7d", sort: "updated_desc" })).toEqual([old, fresh]);
  });

  it("a Guest cannot read AI Hub", async () => {
    expect((await fails(guestSale("skill.package.search", {}))).code).toBe("forbidden");
  });

  it("the skill page fields: stored and returned, rule-based warnings and errors, secrets scanned", async () => {
    const name = `trang-${uniq()}`;
    const plain = await userA1("skill.package.submit", { ...base(name), check_only: true });
    expect((plain.warnings as { code: string }[]).map((w) => w.code)).toEqual(expect.arrayContaining(["prompts_missing", "example_missing", "side_effects_missing"]));
    const bad = await userA1("skill.package.submit", {
      ...base(name), check_only: true, side_effects: "writes", sample_prompts: ["x".repeat(201)],
      example: { user_says: "Soạn email cho khách", steps: [{ text: "Đọc mẫu" }], result_file: "examples/khong-co.md" },
      knowledge_sources: [randomUUID()],
    });
    expect((bad.errors as { code: string }[]).map((e) => e.code)).toEqual(expect.arrayContaining(["stop_required", "prompt_too_long", "example_result_file_missing", "source_invalid"]));
    const key = "ghp_" + "a1b2c3d4e5f6g7h8i9j0k1";
    const leak = await userA1("skill.package.submit", { ...base(name), check_only: true, stop_conditions: [`Dừng khi thấy ${key}`] });
    expect((leak.errors as { code: string }[]).map((e) => e.code)).toContain("secret_found");
    const full = {
      icon: "mail", sample_prompts: ["Soạn email chào hàng cho khách Hoa Sen", "  Soạn email chào hàng cho khách Hoa Sen  "],
      example: { user_says: "Soạn email cho khách giả Công ty Hoa Sen", steps: [{ text: "Đọc mẫu email", detail: "references/mau.md" }, { text: "Điền tên khách" }], result_file: "references/mau.md" },
      stop_conditions: ["Trước khi gửi email cho khách"], side_effects: "writes",
    };
    const sent = await userA1("skill.package.submit", { ...base(name), ...full });
    expect(sent.check.errors).toEqual([]);
    expect((sent.check.warnings as { code: string }[]).map((w) => w.code)).not.toEqual(expect.arrayContaining(["prompts_missing"]));
    await mgrA("review.decide", { post_id: sent.post_id, decision: "approve" });
    const got = await userA2("skill.package.get", { id: sent.post_id });
    expect(got).toMatchObject({ icon: "mail", side_effects: "writes", stop_conditions: ["Trước khi gửi email cho khách"], knowledge_sources: [], users_count: 0, recent_users: [] });
    expect(got.sample_prompts).toEqual(["Soạn email chào hàng cho khách Hoa Sen"]);
    expect(got.example.steps).toEqual([{ text: "Đọc mẫu email", detail: "references/mau.md" }, { text: "Điền tên khách", detail: "" }]);
    expect(((await userA2("skill.package.search", { q: name })).items as { id: string; icon: string }[]).find((x) => x.id === sent.post_id)?.icon).toBe("mail");
    expect(((await userA2("skill.package.search", { q: "Hoa Sen" })).items as { id: string }[]).map((x) => x.id)).toContain(sent.post_id);
  });

  it("users_count counts people, not downloads; the last downloaders come newest first", async () => {
    const name = `dem-${uniq()}`;
    const sent = await userA1("skill.package.submit", base(name));
    await mgrA("review.decide", { post_id: sent.post_id, decision: "approve" });
    await userA2("skill.package.download", { id: sent.post_id });
    await userA2("skill.package.download", { id: sent.post_id });
    await mgrA("skill.package.download", { id: sent.post_id });
    const got = await userA1("skill.package.get", { id: sent.post_id });
    expect(got.download_count).toBe(3);
    expect(got.users_count).toBe(2);
    expect((got.recent_users as { id: string }[]).map((u) => u.id)).toEqual([org.mgrA.id, org.userA2.id]);
  });

  it("a source article: listed on the skill, the skill listed on the article, and a new article version tells the skill author", async () => {
    const PARA = "Bảng giá gia hạn áp dụng cho khách giả Công ty Hoa Sen: giảm ba phần trăm khi gia hạn trước hạn ba mươi ngày, không cộng dồn với ưu đãi khác. ";
    const doc = { type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Giá" }] }, { type: "paragraph", content: [{ type: "text", text: PARA.repeat(3) }] }] };
    const a = await userA1("knowledge.article.save", { title: `Giá gia hạn ${uniq()}`, summary: "Cách tính giá gia hạn.", body: doc, category: "business", type: "guide", tags: ["gia"] });
    await userA1("knowledge.article.submit", { id: a.post_id });
    await mgrA("review.decide", { post_id: a.post_id, decision: "approve" });
    const name = `nguon-${uniq()}`;
    const sk = await userA2("skill.package.submit", { ...base(name), knowledge_sources: [a.post_id, a.post_id] });
    expect(sk.check.errors).toEqual([]);
    await mgrA("review.decide", { post_id: sk.post_id, decision: "approve" });
    const got = await userA1("skill.package.get", { id: sk.post_id });
    expect((got.knowledge_sources as { id: string; title: string }[]).map((x) => x.id)).toEqual([a.post_id]);
    expect(((await userA1("knowledge.article.get", { id: a.post_id })).used_by_skills as { id: string }[]).map((x) => x.id)).toEqual([sk.post_id]);
    const seen = async () => (((await userA2("notification.list", { limit: 100 })).items as { type: string }[]).filter((n) => n.type === "skill.source_updated")).length;
    const before = await seen();
    await userA1("knowledge.article.submit", { id: a.post_id, summary: "Cách tính giá gia hạn, bản mới." });
    await mgrA("review.decide", { post_id: a.post_id, decision: "approve" });
    expect(await seen()).toBe(before + 1);
    expect(await (async () => (((await userA1("notification.list", { limit: 100 })).items as { type: string }[]).filter((n) => n.type === "skill.source_updated")).length)()).toBe(0);
    const again = await userA2("skill.package.submit", { id: sk.post_id, change_note: "Cập nhật theo bài nguồn", version: "1.0.1", check_only: true });
    expect((again.warnings as { code: string }[]).map((w) => w.code)).toContain("source_updated_since");
  });
});


describe("AI Hub skills: ai_fields (shared with Knowledge)", () => {
  it("fields an AI connection saved are marked on the skill; the name and description that come from SKILL.md are not; a person who edits a field takes it out", async () => {
    const tk = await activeToken(t, org.userA1.id, [], { menus: { aihub: "write" }, name: "claude-skill" });
    const name = `soan-ai-${uniq()}`;
    const r = await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${tk.token}` }, payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "skill_submit", arguments: { files: pkg(name), group: "sales", version: "1.0.0", tags: ["email"], clients: ["claude_code"] } } } });
    const id = r.json().result.structuredContent.post_id as string;
    expect(id).toBeTruthy();
    const got = await userA1("skill.package.get", { id, source: "working" });
    expect(got.ai.fields).toEqual(["clients", "files", "group", "tags", "version"]);
    expect(got.ai.source).toMatchObject({ connection: "claude-skill" });
    await userA1("skill.package.save", { id, version: "1.0.1", display_name: "Soạn email" });
    expect((await userA1("skill.package.get", { id, source: "working" })).ai.fields).toEqual(["clients", "files", "group", "tags"]);
  });
});
