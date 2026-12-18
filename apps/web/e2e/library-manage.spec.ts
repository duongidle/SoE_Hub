import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople, type ApiClient } from "./seed";

/** Màn quản lý lộ trình đọc (Knowledge) và bộ skill (AI Hub), qua màn hình thật. Dữ liệu bịa. Chỉ desktop. */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const PASSWORD = () => `Kiem-thu-lt-${p}-5521`;
const email = (who: string) => `${p}.lt${who}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const SHOTS = process.env.E2E_SHOT_DIR ?? path.join(process.cwd(), "e2e", "screenshots");
const letters = (n: number) => Array.from({ length: n }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("");
let admin: ApiClient;
let adminS: Session;
let userS: Session;
let sessions: Session[] = [];
let mgr: ApiClient;
const arts: { id: string; title: string }[] = [];
const skills: { id: string; name: string }[] = [];

const BODY = "Cuối tháng kế toán xuất bảng công nợ, gửi cho từng khách để xác nhận số liệu. Khách phản hồi trong ba ngày làm việc. Nếu lệch số thì đối chiếu từng hoá đơn và phiếu thu, ghi chú lý do chênh lệch rồi cập nhật lại bảng. Sau khi hai bên thống nhất, kế toán khoá kỳ.";
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Chỉ chạy ở desktop");
  admin = await createAdmin(API, email("admin"), `Admin LT ${p}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager LT ${p}`, roles: ["manager"] },
    { email: email("u1"), name: `Thành viên LT ${p}`, roles: ["user"], manager: email("mgr") },
  ], PASSWORD());
  mgr = await new (admin.constructor as new (b: string) => ApiClient)(API).login(email("mgr"), PASSWORD());
  const user = await new (admin.constructor as new (b: string) => ApiClient)(API).login(email("u1"), PASSWORD());
  const tag = letters(5);
  for (const n of [1, 2, 3]) {
    const title = `Quy trình ${tag} số ${n} ${letters(4)}`;
    const saved = await mgr.call<{ post_id: string }>("POST", "/knowledge/articles", { title, summary: "Các bước đối soát công nợ cuối tháng.", body: doc(BODY), category: "business", type: "guide", tags: ["công nợ"] });
    await mgr.call("POST", "/knowledge/articles/submit", { id: saved.post_id });
    arts.push({ id: saved.post_id, title });
  }
  for (const n of [1, 2]) {
    const name = `bo-${letters(8)}`;
    const sent = await user.call<{ post_id: string }>("POST", "/aihub/skills/submit", {
      files: [{ path: "SKILL.md", content: `---\nname: ${name}\ndescription: Soạn email chào hàng cho khách mới. Dùng khi sale cần viết email đầu tiên cho một khách.\n---\n# Email ${n}\n` }],
      group: "sales", version: "1.0.0", tags: ["email"], clients: ["claude_code"],
    });
    await mgr.call("POST", `/review/posts/${sent.post_id}/decide`, { decision: "approve" });
    skills.push({ id: sent.post_id, name });
  }
  adminS = await Session.open(browser, p, "admin");
  userS = await Session.open(browser, p, "u1");
  sessions = [adminS, userS];
  await adminS.login(email("admin"), PASSWORD());
  await userS.login(email("u1"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => {
  for (const s of sessions) await s.close();
});

/** Drags one box onto another with the mouse (dnd-kit starts after 5px). */
async function drag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 4, { steps: 25 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 6, { steps: 4 });
  await page.mouse.up();
}
const shot = async (page: Page, name: string) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(SHOTS, name) });
  await page.setViewportSize({ width: 1280, height: 800 });
};

test("lộ trình đọc: tạo hai chặng, kéo bài sang chặng khác, lưu, người đọc thấy ở trang chủ Knowledge", async () => {
  const pg = adminS.page;
  const name = `Làm quen công nợ ${letters(4)}`;
  // A person who may not manage sees no entry and is refused at the link.
  await userS.page.goto("/knowledge");
  await expect(userS.page.getByTestId("lib-tree")).toBeVisible();
  await expect(userS.page.getByTestId("kn-paths")).toHaveCount(0);
  await userS.page.goto("/knowledge/lo-trinh");
  await expect(userS.page.getByRole("alert")).toContainText("Không có quyền");

  await pg.goto("/knowledge");
  await pg.getByTestId("kn-paths").click();
  await expect(pg).toHaveURL(/\/knowledge\/lo-trinh$/);
  await pg.getByTestId("manage-create").click();
  await expect(pg).toHaveURL(/\/knowledge\/lo-trinh\/moi$/);
  await pg.getByTestId("path-name").fill(name);
  await pg.getByTestId("stage-name").first().fill("Làm quen");
  const addTo = async (stage: number, a: { title: string }) => {
    await pg.getByTestId("stage").nth(stage).getByTestId("article-add").click();
    await pg.getByTestId("path-search").getByRole("textbox").fill(a.title);
    await pg.getByTestId("path-search-pick").filter({ hasText: a.title }).click();
    await pg.getByTestId("path-search").getByRole("button", { name: "Đóng" }).click();
  };
  await addTo(0, arts[0]!);
  await addTo(0, arts[1]!);
  await pg.getByTestId("stage-add").click();
  await pg.getByTestId("stage-name").nth(1).fill("Thực hành");
  await addTo(1, arts[2]!);
  const stageTitles = async (i: number) => pg.getByTestId("stage").nth(i).getByTestId("path-article").allInnerTexts();
  expect((await stageTitles(0)).length).toBe(2);
  expect((await stageTitles(1)).length).toBe(1);

  // Drag the second article of stage 1 onto the article of stage 2.
  await drag(pg, pg.getByTestId("stage").nth(0).getByTestId("path-article").nth(1), pg.getByTestId("stage").nth(1).getByTestId("path-article").first());
  await expect(pg.getByTestId("stage").nth(0).getByTestId("path-article")).toHaveCount(1);
  await expect(pg.getByTestId("stage").nth(1).getByTestId("path-article")).toHaveCount(2);
  await expect(pg.getByTestId("stage").nth(1).getByTestId("path-article").filter({ hasText: arts[1]!.title })).toHaveCount(1);
  await shot(pg, "lt-sua.png");

  await pg.getByTestId("path-save").click();
  await expect(pg).toHaveURL(/\/knowledge\/lo-trinh$/);
  const row = pg.getByTestId("paths-row").filter({ hasText: name });
  await expect(row).toContainText("Mọi người");
  await expect(row).toContainText("3 bài");

  // A second path through the API, then the list shows both for the picture.
  await admin.call("POST", "/knowledge/paths", { name: `Lộ trình Team ${letters(4)}`, stages: [{ name: "Chặng 1", article_ids: [arts[0]!.id] }] });
  await pg.reload();
  await expect(pg.getByTestId("paths-row")).toHaveCount(2);
  await shot(pg, "lt-danhsach.png");

  // The reader sees the path on the Knowledge home.
  await userS.page.goto("/knowledge");
  await expect(userS.page.getByTestId("kn-path")).toContainText(name);

  // Open again: the saved structure comes back (stage 1 has one article, stage 2 two).
  await pg.getByTestId("paths-row").filter({ hasText: name }).getByTestId("paths-open").click();
  await expect(pg.getByTestId("stage")).toHaveCount(2);
  await expect(pg.getByTestId("stage").nth(1).getByTestId("path-article")).toHaveCount(2);

  // An article that was taken down stays in the list with its title and a label; the reader no longer sees it.
  await mgr.call("POST", `/posts/${arts[2]!.id}/unpublish`, {});
  await pg.reload();
  const gone = pg.getByTestId("path-article").filter({ hasText: arts[2]!.title });
  await expect(gone).toContainText("Chưa xuất bản");

  // Leaving with unsaved changes asks first.
  await pg.getByTestId("path-name").fill(`${name} sửa`);
  await pg.getByRole("link", { name: "Knowledge" }).first().click();
  await expect(pg.getByRole("dialog")).toContainText("Có thay đổi chưa lưu");
  await pg.getByRole("button", { name: "Tiếp tục sửa" }).click();
  await expect(pg.getByTestId("path-name")).toHaveValue(`${name} sửa`);
});

test("bộ skill: tạo bộ, chọn màu, icon và skill, lưu, người dùng thấy ở trang chủ AI Hub", async () => {
  const pg = adminS.page;
  const name = `Bộ cho Sale ${letters(4)}`;
  await userS.page.goto("/ai-hub");
  await expect(userS.page.getByTestId("lib-tree")).toBeVisible();
  await expect(userS.page.getByTestId("ah-sets-manage")).toHaveCount(0);
  await userS.page.goto("/ai-hub/bo-skill");
  await expect(userS.page.getByRole("alert")).toContainText("Không có quyền");

  await pg.goto("/ai-hub");
  await pg.getByTestId("ah-sets-manage").click();
  await expect(pg).toHaveURL(/\/ai-hub\/bo-skill$/);
  await pg.getByTestId("manage-create").click();
  await pg.getByTestId("set-name").fill(name);
  await pg.getByTestId("set-desc").fill("Báo giá và email chào hàng");
  await pg.getByTestId("tone-ok").click();
  await pg.getByTestId("icon-mail").click();
  await pg.getByTestId("icon-handshake").click();
  for (const s of skills) {
    await pg.getByTestId("skill-add").click();
    await pg.getByTestId("set-search").getByRole("textbox").fill(s.name);
    await pg.getByTestId("set-search-pick").filter({ hasText: s.name }).click();
    await pg.getByTestId("set-search").getByRole("button", { name: "Đóng" }).click();
  }
  await expect(pg.getByTestId("set-skill")).toHaveCount(2);
  await drag(pg, pg.getByTestId("set-skill").nth(0).getByRole("button", { name: /^Kéo/ }), pg.getByTestId("set-skill").nth(1));
  await expect(pg.getByTestId("set-skill").nth(0)).toContainText(skills[1]!.name);
  await shot(pg, "bs-sua.png");
  await pg.getByTestId("set-save").click();
  await expect(pg).toHaveURL(/\/ai-hub\/bo-skill$/);
  await expect(pg.getByTestId("sets-row").filter({ hasText: name })).toContainText("2 skill");

  await userS.page.goto("/ai-hub");
  await expect(userS.page.getByTestId("ah-set").filter({ hasText: name })).toContainText("2 skill");
});
