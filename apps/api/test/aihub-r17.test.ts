import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** R17-SH: AI Hub server (Team chọn, skill sets and "Cài cả bộ", hub numbers, stale-source warning). Invented data only. Tree A: MgrA > UserA1, UserA2. Tree B: MgrB > UserB1. */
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

const uniq = () => randomUUID().slice(0, 8).replace(/[0-9]/g, "x");
const DESC = "Soạn email chào hàng cho khách mới. Dùng khi sale cần viết email đầu tiên cho một khách.";
const files = (name: string) => [{ path: "SKILL.md", content: `---\nname: ${name}\ndescription: ${DESC}\n---\n# Email\n` }, { path: "references/mau.md", content: "Kính gửi anh/chị." }];
const sk = (name: string, o: Record<string, unknown> = {}) => ({ files: files(name), group: "sales", version: "1.0.0", tags: ["email"], clients: ["claude_code"], ...o });
/** A published skill (UserA1 posts, MgrA approves). */
async function publishSkill(o: Record<string, unknown> = {}) {
  const name = `bo-${uniq()}`;
  const sent = await userA1("skill.package.submit", sk(name, o));
  await mgrA("review.decide", { post_id: sent.post_id, decision: "approve" });
  return { id: sent.post_id as string, name };
}
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
async function publishArticle() {
  const id = (await mgrA("knowledge.article.save", { title: `Bài nguồn ${uniq()}`, summary: "Bảng giá và quy tắc chiết khấu.", body: doc("Quy trình tạo deal mới gồm nhiều bước: kiểm tra khách hàng, nhập thông tin cơ bản, chọn người tham gia và xác nhận tỉ lệ com với quản lý. ".repeat(3)), category: "business", type: "guide", tags: ["deal"] })).post_id as string;
  await mgrA("knowledge.article.submit", { id });
  return id;
}

describe("Team chọn", () => {
  it("only Admin and AI Hub reviewers set it; it shows on the card and the page; search filters by it; only published skills can be picked", async () => {
    const a = await publishSkill();
    const b = await publishSkill();
    expect((await fails(userA1("skill.package.team_pick", { id: a.id, pick: true }))).code).toBe("forbidden");
    expect((await userA2("skill.package.get", { id: a.id })).team_pick).toBe(false);
    await mgrA("skill.package.team_pick", { id: a.id, pick: true });
    const picked = (await userA2("skill.package.search", { team_pick: true, limit: 50 })).items as { id: string; team_pick: boolean }[];
    expect(picked.map((x) => x.id)).toContain(a.id);
    expect(picked.map((x) => x.id)).not.toContain(b.id);
    expect(picked.every((x) => x.team_pick)).toBe(true);
    const rest = (await userA2("skill.package.search", { team_pick: false, limit: 50 })).items as { id: string }[];
    expect(rest.map((x) => x.id)).toContain(b.id);
    expect((await userA2("skill.package.get", { id: a.id })).team_pick).toBe(true);
    await admin("skill.package.team_pick", { id: b.id, pick: true });
    await admin("skill.package.team_pick", { id: b.id, pick: false });
    const draft = (await userA1("skill.package.save", sk(`nhap-${uniq()}`))).post_id as string;
    expect((await fails(admin("skill.package.team_pick", { id: draft, pick: true }))).details.reason).toBe("not_published");
    expect((await fails(admin("skill.package.team_pick", { id: randomUUID() }))).code).toBe("not_found");
    expect((await userA2("skill.hub.summary")).team_picks).toBeGreaterThanOrEqual(1);
  });
});

describe("skill sets", () => {
  it("only Admin and reviewers manage sets; the list only holds skills the viewer can read; a set nobody can read is hidden", async () => {
    const a = await publishSkill({ icon: "mail" });
    const b = await publishSkill({ icon: "handshake" });
    const c = await publishSkill();
    expect((await fails(userA1("skill.set.save", { name: "x", skill_ids: [a.id] }))).code).toBe("forbidden");
    expect((await fails(userA1("skill.set.list", { manage: true }))).code).toBe("forbidden");
    expect((await fails(userA1("skill.set.delete", { id: randomUUID() }))).code).toBe("forbidden");
    expect((await fails(mgrA("skill.set.save", { name: "Sai", skill_ids: [a.id, a.id] }))).details.reason).toBe("duplicate_skill");
    expect((await fails(mgrA("skill.set.save", { name: "Sai", skill_ids: [randomUUID()] }))).details.reason).toBe("skill_not_found");
    expect((await fails(mgrA("skill.set.save", { name: "Sai", skill_ids: [a.id], icons: ["khong-co"] }))).code).toBe("validation_error");
    const set = await mgrA("skill.set.save", { name: `Sale mới ${uniq()}`, description: "Báo giá, tóm tắt cuộc gọi", tone: "ok", icons: ["handshake", "mail"], skill_ids: [b.id, a.id, c.id], position: 1 });
    expect(set.skill_count).toBe(3);
    expect(set.skills.map((x: { id: string }) => x.id)).toEqual([b.id, a.id, c.id]);
    const seen = ((await userA2("skill.set.list")).items as { id: string; icons: string[]; skill_count: number; tone: string }[]).find((x) => x.id === set.id)!;
    expect(seen).toMatchObject({ skill_count: 3, icons: ["handshake", "mail"], tone: "ok" });
    // No stored icons: the first icons of the skills are used.
    const auto = await admin("skill.set.save", { name: `Tự lấy icon ${uniq()}`, skill_ids: [a.id, b.id] });
    expect(auto.icons).toEqual(["mail", "handshake"]);
    // Archive one skill: the viewer's count drops, the manager's editor still lists it as not live.
    await mgrA("post.archive", { post_id: c.id });
    expect(((await userA2("skill.set.list")).items as { id: string; skill_count: number }[]).find((x) => x.id === set.id)!.skill_count).toBe(2);
    const m = ((await mgrA("skill.set.list", { manage: true })).items as { id: string; items: { id: string; live: boolean }[] }[]).find((x) => x.id === set.id)!;
    expect(m.items.map((x) => [x.id, x.live])).toEqual([[b.id, true], [a.id, true], [c.id, false]]);
    // A Guest holds no AI Hub right at all.
    expect((await fails(guestSale("skill.set.list"))).code).toBe("forbidden");
    // Edit and disable: a disabled set leaves the public list, stays in the manager list.
    const edited = await mgrA("skill.set.save", { id: set.id, name: "Đổi tên", enabled: false, skill_ids: [a.id] });
    expect(edited).toMatchObject({ name: "Đổi tên", enabled: false, skill_count: 1 });
    expect(((await userA2("skill.set.list")).items as { id: string }[]).map((x) => x.id)).not.toContain(set.id);
    expect(((await mgrA("skill.set.list", { manage: true })).items as { id: string }[]).map((x) => x.id)).toContain(set.id);
    await mgrA("skill.set.delete", { id: set.id });
    expect(((await mgrA("skill.set.list", { manage: true })).items as { id: string }[]).map((x) => x.id)).not.toContain(set.id);
    expect((await fails(mgrA("skill.set.delete", { id: set.id }))).code).toBe("not_found");
  });

  it("manager screen: version mismatch is a conflict, reorder rewrites position in one call, an unpublished skill keeps its name and shows live=false", async () => {
    const a = await publishSkill();
    const b = await publishSkill();
    const s1 = await mgrA("skill.set.save", { name: `Một ${uniq()}`, skill_ids: [a.id] });
    const s2 = await admin("skill.set.save", { name: `Hai ${uniq()}`, skill_ids: [a.id, b.id] });
    const ok = await mgrA("skill.set.save", { id: s1.id, name: "Một mới", version: s1.version });
    expect(ok.version).toBe(s1.version + 1);
    expect((await fails(admin("skill.set.save", { id: s1.id, name: "Ghi đè", version: s1.version }))).code).toBe("conflict");
    expect(((await admin("skill.set.list", { manage: true })).items as { id: string; name: string }[]).find((x) => x.id === s1.id)!.name).toBe("Một mới");
    expect((await fails(userA1("skill.set.reorder", { ids: [s1.id] }))).code).toBe("forbidden");
    expect((await fails(admin("skill.set.reorder", { ids: [s1.id, s1.id] }))).details.reason).toBe("duplicate_id");
    await mgrA("skill.set.reorder", { ids: [s2.id, s1.id] });
    const list = ((await admin("skill.set.list", { manage: true })).items as { id: string; position: number }[]);
    const mine = list.filter((x) => x.id === s1.id || x.id === s2.id);
    expect(mine.map((x) => [x.id, x.position])).toEqual([[s2.id, 0], [s1.id, 1]]);
    await mgrA("post.unpublish", { post_id: a.id });
    const items = ((await admin("skill.set.list", { manage: true })).items as { id: string; items: { id: string; name: string | null; live: boolean }[] }[]).find((x) => x.id === s2.id)!.items;
    expect(items.find((x) => x.id === a.id)).toMatchObject({ live: false, name: a.name });
    expect(items.find((x) => x.id === b.id)!.live).toBe(true);
  });

  it("\"Cài cả bộ\" zips a folder per readable skill and counts one download per skill and person, same as a single download", async () => {
    const a = await publishSkill();
    const b = await publishSkill();
    const set = await mgrA("skill.set.save", { name: `Làm báo cáo Đặc biệt ${uniq()}`, skill_ids: [a.id, b.id] });
    const before = (await userB1("skill.hub.summary")).users_total as number;
    const dl = await userB1("skill.set.download", { id: set.id });
    expect(dl.filename).toMatch(/^lam-bao-cao-dac-biet-.*\.zip$/);
    expect(dl.skill_count).toBe(2);
    const zip = await JSZip.loadAsync(Buffer.from(dl.content_base64, "base64"));
    const names = Object.values(zip.files).filter((f) => !f.dir).map((f) => f.name).sort();
    expect(names).toEqual([`${a.name}/SKILL.md`, `${a.name}/references/mau.md`, `${b.name}/SKILL.md`, `${b.name}/references/mau.md`].sort());
    const counts = async (id: string) => (await userA2("skill.package.get", { id }));
    expect((await counts(a.id)).download_count).toBe(1);
    expect((await counts(b.id)).users_count).toBe(1);
    expect((await userB1("skill.hub.summary")).users_total).toBe(before + 1);
    await userB1("skill.set.download", { id: set.id });
    expect((await counts(a.id)).download_count).toBe(2);
    expect((await counts(a.id)).users_count).toBe(1);
    // A single skill that is archived is left out; nothing readable: not_found.
    await mgrA("post.archive", { post_id: a.id });
    const part = await JSZip.loadAsync(Buffer.from((await userB1("skill.set.download", { id: set.id })).content_base64, "base64"));
    expect(Object.keys(part.files).some((n) => n.startsWith(`${a.name}/`))).toBe(false);
    await mgrA("post.archive", { post_id: b.id });
    expect((await fails(userB1("skill.set.download", { id: set.id }))).code).toBe("not_found");
    expect((await fails(guestSale("skill.set.download", { id: set.id }))).code).toBe("forbidden");
    // Every skill gone: the set drops out of the viewer's list but stays for the manager.
    expect(((await userB1("skill.set.list")).items as { id: string }[]).map((x) => x.id)).not.toContain(set.id);
    expect(((await mgrA("skill.set.list", { manage: true })).items as { id: string }[]).map((x) => x.id)).toContain(set.id);
  });
});

describe("numbers of the hub and the skill page", () => {
  it("hub summary counts the skills the viewer sees and distinct downloaders; the page names the biggest team and the latest change note", async () => {
    const s = await publishSkill({ change_note: "Thêm mẫu cho khách doanh nghiệp.", version: "1.2.0" });
    const total = (await userA1("skill.hub.summary")).skills_total as number;
    expect(total).toBeGreaterThanOrEqual(1);
    await userA1("skill.package.download", { id: s.id });
    await userA2("skill.package.download", { id: s.id });
    await userB1("skill.package.download", { id: s.id });
    const page = await userA2("skill.package.get", { id: s.id });
    expect(page.users_count).toBe(3);
    expect(page.top_team).toMatchObject({ manager_id: org.mgrA.id, count: 2 });
    expect(page.whats_new).toEqual({ version: "1.2.0", note: "Thêm mẫu cho khách doanh nghiệp." });
    const none = await publishSkill();
    expect((await userA2("skill.package.get", { id: none.id })).top_team).toBeNull();
    expect((await userA2("skill.package.get", { id: none.id })).whats_new).toBeNull();
  });
});

describe("stale source warning", () => {
  it("warns \"cũ hơn bài Knowledge N ngày\" when a source article got a newer published version than the package, also for a draft never published", async () => {
    const art = await publishArticle();
    const name = `nguon-${uniq()}`;
    const draft = await userA1("skill.package.save", sk(name, { knowledge_sources: [art] }));
    const codes = async () => ((await userA1("skill.package.submit", { id: draft.post_id, check_only: true })).warnings as { code: string; message: string; days?: number }[]).filter((w) => w.code === "source_updated_since");
    expect(await codes()).toEqual([]);
    // The article gets a new published version; the package was sent 5 days before it.
    await mgrA("knowledge.article.submit", { id: art, summary: "Bảng giá bản mới." });
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE post_versions SET content = jsonb_set(content, '{package_at}', to_jsonb(to_char(now() - interval '5 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) WHERE post_id = ${draft.post_id}::uuid`);
    const w = await codes();
    expect(w).toHaveLength(1);
    expect(w[0]!.days).toBe(5);
    expect(w[0]!.message).toContain("cũ hơn bài Knowledge");
    expect(w[0]!.message).toContain("5 ngày");
    // Sending the files again (a fresh package) clears it.
    await userA1("skill.package.save", { id: draft.post_id, files: files(name) });
    expect(await codes()).toEqual([]);
  });
});
