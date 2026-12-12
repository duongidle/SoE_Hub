import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10I-B (Workhub, editor kiểu Notion dùng chung; written for the end-of-wave run 10P, not yet run): the "/" menu and markdown, saving and the version
 * history with restore, a comment on a piece of text with resolve, a file in a comment, the matrix boxes "Sửa nhóm" / "Sửa ghi chú" and the editor at 375px.
 * Every account is made up.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10i-${p}-5521`;
const email = (who: string) => `${p}.we${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;
let leadS: Session;
let userS: Session;
let lead: ApiClient;
let listId = "";
let userId = "";
let taskId = "";

const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WE ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WE ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader WE ${RUN}`, roles: ["leader"], manager: email("mgr") },
    { email: email("user"), name: `Nhân viên WE ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
  ], PASSWORD());
  lead = await new ApiClient(API).login(email("lead"), PASSWORD());
  userId = (await (await new ApiClient(API).login(email("user"), PASSWORD())).call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  leadS = await Session.open(browser, p, "lead");
  userS = await Session.open(browser, p, "user");
  await leadS.login(email("lead"), PASSWORD());
  await userS.login(email("user"), PASSWORD());
  const l = await lead.call<{ id: string }>("POST", "/workspace/lists", { name: T("List editor") });
  listId = l.id;
  await lead.call("PUT", `/workspace/lists/${listId}/members/${userId}`, { role: "member" });
  taskId = (await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Việc editor"), list_id: listId, assignee_id: userId })).id;
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of [leadS, userS]) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of [leadS, userS]) s.check();
});
test.afterAll(async () => { for (const s of [leadS, userS]) await s?.close(); });

test("menu / và markdown: checklist, callout, dán markdown; lưu rồi tải lại vẫn còn", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?viec=${taskId}`);
  const ed = page.getByTestId("editor-description");
  await expect(page.getByTestId("editor-hints")).toContainText("Xong thì có gì?");
  await ed.click();
  await page.keyboard.type("/check");
  await expect(page.getByTestId("editor-menu")).toContainText("Checklist");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Việc một");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/call");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Lưu ý quan trọng");
  await ed.click();
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="editor-description"]')!;
    const dt = new DataTransfer();
    dt.setData("text/plain", "## Tiêu đề md\n\n**đậm** và [link](https://base.vn)");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(ed.locator("h2")).toContainText("Tiêu đề md");
  await expect(ed.locator(".callout")).toContainText("Lưu ý quan trọng");
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(page.getByTestId("editor-description").locator(".callout")).toContainText("Lưu ý quan trọng");
  await expect(page.getByTestId("editor-description").locator("ul[data-type=taskList]")).toContainText("Việc một");
});

test("bình luận theo đoạn: chọn chữ, bình luận, đoạn được tô, giải quyết rồi mở lại", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?viec=${taskId}`);
  const ed = page.getByTestId("editor-description");
  await ed.locator("h2").click({ clickCount: 3 }); // a double click picks only the word under the pointer
  await page.getByTestId("bubble-comment").click();
  await expect(page.getByTestId("anchor-draft-quote")).toContainText("Tiêu");
  await page.getByPlaceholder(/Viết bình luận về đoạn/).fill("Đoạn này cần sửa lại");
  await page.getByRole("button", { name: "Bình luận", exact: true }).click();
  await expect(ed.locator(".comment-anchor").first()).toBeVisible();
  const threads = page.getByTestId("region-threads-description");
  await threads.getByRole("button", { name: /Bình luận theo đoạn/ }).click();
  await expect(threads).toContainText("Đoạn này cần sửa lại");
  await threads.getByTestId("anchor-resolve").click();
  await expect(threads).toContainText("1 đã giải quyết");
  // Sửa chữ của đoạn: bình luận giữ lại và báo "đoạn gốc đã đổi".
  await ed.locator(".comment-anchor").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" thêm");
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByTestId("region-threads-description").getByRole("button", { name: /Bình luận theo đoạn/ }).click();
  await page.getByRole("button", { name: /^Xem \d+ bình luận đã giải quyết/ }).click();
  await expect(page.getByTestId("anchor-state")).toContainText("Đoạn gốc đã đổi");
});

test("bình luận theo đoạn của người chỉ đọc vùng: người nhận chọn chữ trong Mô tả của người giao", async () => {
  const page = userS.page;
  await page.goto(`/workhub?viec=${taskId}`);
  const ed = page.getByTestId("editor-description");
  await expect(ed).toBeVisible();
  await ed.locator("h2").dblclick();
  await page.getByTestId("bubble-comment").click();
  await page.getByPlaceholder(/Viết bình luận về đoạn/).fill("Em hỏi về đoạn này");
  await page.getByRole("button", { name: "Bình luận", exact: true }).click();
  await expect(ed.locator(".comment-anchor").first()).toBeVisible();
  await expect(page.getByTestId("region-threads-description")).toContainText(/bình luận/i);
});

test("lịch sử phiên bản: người khác sửa Kết quả tạo bản mới; xem bản cũ chỉ đọc và khôi phục", async () => {
  const user = await new ApiClient(API).login(email("user"), PASSWORD());
  const first = await user.call<{ version: number }>("PUT", `/workspace/tasks/${taskId}/content/result`, { text: "bản của nhân viên", json: doc("bản của nhân viên"), version: 0 });
  await lead.call("PUT", `/workspace/tasks/${taskId}/content/result`, { text: "bản của leader", json: doc("bản của leader"), version: first.version });
  const page = leadS.page;
  await page.goto(`/workhub?viec=${taskId}`);
  await page.getByTestId("versions-result").click();
  const dlg = page.getByTestId("version-history");
  await expect(dlg.getByTestId("version-item")).toHaveCount(2);
  await dlg.getByTestId("version-item").nth(1).click();
  await expect(dlg.getByTestId("version-preview")).toContainText("bản của nhân viên");
  await dlg.getByRole("button", { name: "So với hiện tại" }).click();
  await expect(dlg.getByTestId("version-preview")).toContainText("bản của leader");
  await dlg.getByRole("button", { name: "Bản này", exact: true }).click();
  await dlg.getByTestId("version-restore").click();
  await expect(page.getByTestId("editor-result")).toContainText("bản của nhân viên");
});

test("file trong bình luận: đính file, hiện tên và tải về được", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?viec=${taskId}`);
  // V1: ô viết bình luận ghim ở chân ngăn chi tiết (comment-slot); danh sách bình luận vẫn trong task-comments.
  const box = page.getByTestId("task-comments");
  const composer = page.getByTestId("comment-slot");
  await composer.getByTestId("comment-file-input").setInputFiles({ name: "ghi-chu.txt", mimeType: "text/plain", buffer: Buffer.from("nội dung thử") });
  await expect(composer.getByTestId("comment-draft-files")).toContainText("ghi-chu.txt");
  await composer.getByPlaceholder(/Viết bình luận/).fill("Có file đính kèm");
  await composer.getByTestId("comment-send").click();
  await expect(box.getByTestId("comment-files")).toContainText("ghi-chu.txt");
  await expect(box.getByRole("button", { name: "Tải về ghi-chu.txt" })).toBeVisible();
});

test("ma trận: hai ô Sửa nhóm, Sửa ghi chú; ghi chú list chỉ đọc khi không có quyền", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?list=${listId}`);
  await page.getByTestId("list-settings-btn").click();
  await page.getByRole("tab", { name: "Duyệt và quyền" }).click();
  await expect(page.getByTestId("edit_notes-member")).toBeChecked();
  await page.getByTestId("edit_notes-member").click();
  await expect(page.getByTestId("edit_notes-member")).not.toBeChecked();
  await page.getByTestId("edit_sections-member").click();
  await expect(page.getByTestId("edit_sections-member")).toBeChecked();
  await page.keyboard.press("Escape");
  const up = userS.page;
  await up.goto(`/workhub?list=${listId}`);
  await up.getByRole("tab", { name: /Tổng quan/ }).click();
  await expect(up.getByTestId("list-note")).toHaveAttribute("contenteditable", "false");
  await page.reload();
  await page.getByRole("tab", { name: /Tổng quan/ }).click();
  await page.getByTestId("list-note").click();
  await page.keyboard.type("Ghi chú của list");
  await page.waitForTimeout(1500);
  await up.reload();
  await up.getByRole("tab", { name: /Tổng quan/ }).click();
  await expect(up.getByTestId("list-note")).toContainText("Ghi chú của list");
});

test("375px: menu / và thanh chọn chữ nằm trong màn hình", async () => {
  const page = leadS.page;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/workhub?viec=${taskId}`);
  const ed = page.getByTestId("editor-description");
  await ed.scrollIntoViewIfNeeded();
  await ed.click();
  await page.keyboard.press("Meta+ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  const menu = page.getByTestId("editor-menu");
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await page.keyboard.press("Escape");
  await ed.locator("h2").dblclick();
  const bar = page.getByTestId("bubble-menu");
  await expect(bar).toBeVisible();
  const b = (await bar.boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(375);
  await leadS.expectNoHorizontalOverflow();
  await leadS.shot("we-editor-375");
});
