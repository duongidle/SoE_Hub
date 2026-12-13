import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, chooseOption, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10Q-B (Workhub, tab Tài liệu của list; written for the end-of-wave run 10P, run by hand once): upload by the page, text taken out of files and the search
 * with the words in bold, preview (image, PDF, text), a new version and its restore, "Thử lại" of a failed text, a person who cannot download, the attachment of
 * a task, Ctrl+K and the phone width. Every account and file is made up.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10q-${p}-3302`;
const email = (who: string) => `${p}.wq${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF");
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

let lead: ApiClient;
let leadS: Session;
let userS: Session;
let userId = "";
let listId = "";
let taskId = "";
const WORDS = T("điều khoản thanh toán đợt hai");

async function uploadApi(who: ApiClient, name: string, type: string, body: Buffer): Promise<string> {
  const init = await who.call<{ file: { id: string }; upload: { url: string; headers: Record<string, string> } }>("POST", "/files", { filename: name, content_type: type, size_bytes: body.length });
  const put = await fetch(init.upload.url, { method: "PUT", headers: init.upload.headers, body: new Uint8Array(body) });
  expect(put.ok).toBe(true);
  await who.call("POST", `/files/${init.file.id}/complete`, {});
  return init.file.id;
}

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WQ ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WQ ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader WQ ${RUN}`, roles: ["leader"], manager: email("mgr") },
    { email: email("user"), name: `Nhân viên WQ ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
  ], PASSWORD());
  lead = await new ApiClient(API).login(email("lead"), PASSWORD());
  userId = (await (await new ApiClient(API).login(email("user"), PASSWORD())).call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  leadS = await Session.open(browser, p, "lead");
  userS = await Session.open(browser, p, "user");
  await leadS.login(email("lead"), PASSWORD());
  await userS.login(email("user"), PASSWORD());
  listId = (await lead.call<{ id: string }>("POST", "/workspace/lists", { name: T("List tài liệu") })).id;
  await lead.call("PUT", `/workspace/lists/${listId}/members/${userId}`, { role: "member" });
  taskId = (await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Việc có file"), list_id: listId, assignee_id: userId })).id;
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of [leadS, userS]) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of [leadS, userS]) s.check();
});
test.afterAll(async () => { for (const s of [leadS, userS]) await s?.close(); });

const tab = async (s: Session) => {
  await s.page.goto(`/workhub?list=${listId}&tab=tl`);
  await expect(s.page.getByTestId("list-docs")).toBeVisible();
};

test("tải riêng bằng nút, xem trước ảnh, PDF và văn bản", async () => {
  const page = leadS.page;
  await tab(leadS);
  await expect(page.getByText("List này chưa có tài liệu")).toBeVisible();
  await page.getByTestId("docs-file-input").setInputFiles([
    { name: "bang-gia.txt", mimeType: "text/plain", buffer: Buffer.from(WORDS + ". Đơn giá theo bảng đính kèm.") },
    { name: "logo.png", mimeType: "image/png", buffer: PNG },
    { name: "hop-dong.pdf", mimeType: "application/pdf", buffer: PDF },
  ]);
  await expect(page.getByTestId("doc-row")).toHaveCount(3);
  await expect(page.getByTestId("doc-row").filter({ hasText: "logo.png" }).getByTestId("doc-source")).toHaveText("Tải riêng");
  await expect(page.getByTestId("doc-row").filter({ hasText: "logo.png" }).getByTestId("doc-version")).toHaveText("v1");
  await page.getByRole("button", { name: "Mở logo.png" }).click();
  await expect(page.getByTestId("doc-preview").locator("img")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Mở hop-dong.pdf" }).click();
  await expect(page.getByTestId("doc-preview").locator("iframe")).toBeAttached();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Mở bang-gia.txt" }).click();
  await expect(page.getByTestId("doc-preview-text")).toContainText("Đơn giá theo bảng đính kèm");
  await expect(page.getByTestId("doc-download")).toBeVisible();
  await leadS.shot("docs-preview");
  await page.keyboard.press("Escape");
});

test("tìm theo nội dung không dấu: đoạn trích có từ khoá in đậm; lọc theo loại", async () => {
  const page = leadS.page;
  await tab(leadS);
  await page.getByTestId("docs-search").fill("dieu khoan thanh toan dot hai");
  // The worker takes the text out of the file in the background: wait for it.
  await expect.poll(async () => page.getByTestId("doc-row").filter({ hasText: "bang-gia.txt" }).count(), { timeout: 40_000, intervals: [1000] }).toBe(1);
  const row = page.getByTestId("doc-row").filter({ hasText: "bang-gia.txt" });
  await expect(row.getByTestId("doc-snippet").locator("b").first()).toBeVisible();
  await leadS.shot("docs-search");
  await page.getByTestId("docs-search").fill("");
  await chooseOption(page.getByLabel("Lọc theo loại"), "drive");
  await expect(page.getByText("Không có kết quả phù hợp")).toBeVisible();
  await chooseOption(page.getByLabel("Lọc theo loại"), { label: "Loại" } /* V1-R2: the empty option reads "Loại" */);
  await expect(page.getByTestId("doc-row")).toHaveCount(3);
});

test("phiên bản mới có ghi chú, lịch sử, khôi phục bản cũ", async () => {
  const page = leadS.page;
  await tab(leadS);
  await page.getByRole("button", { name: "Mở bang-gia.txt" }).click();
  await page.getByTestId("doc-new-version").click();
  await page.getByTestId("version-file-input").setInputFiles({ name: "bang-gia-v2.txt", mimeType: "text/plain", buffer: Buffer.from("Bản hai, đơn giá mới") });
  await page.getByLabel("Ghi chú thay đổi").fill("Cập nhật đơn giá");
  await page.getByTestId("version-submit").click();
  await expect(page.getByTestId("doc-dialog-version")).toHaveText("v2");
  await expect(page.getByTestId("doc-version-row")).toHaveCount(2);
  await expect(page.getByTestId("doc-versions")).toContainText("Cập nhật đơn giá");
  await page.getByTestId("doc-version-row").nth(1).getByRole("button", { name: "Xem" }).click();
  await expect(page.getByTestId("doc-preview-text")).toContainText("điều khoản thanh toán");
  await page.getByTestId("doc-version-row").nth(1).getByTestId("version-restore").click();
  await expect(page.getByTestId("doc-dialog-version")).toHaveText("v1");
  await leadS.shot("docs-versions");
  await page.keyboard.press("Escape");
});

test("file hỏng: báo không trích được, nút Thử lại gọi lệnh", async () => {
  const page = leadS.page;
  await lead.call("POST", "/workspace/docs", { list_id: listId, file_id: await uploadApi(lead, "hong.docx", DOCX, Buffer.from("không phải docx")) });
  await tab(leadS);
  const row = page.getByTestId("doc-row").filter({ hasText: "hong.docx" });
  await expect(row.getByTestId("doc-text-state")).toHaveText("Không trích được văn bản", { timeout: 40_000 });
  await row.getByTestId("doc-open").click();
  const [res] = await Promise.all([page.waitForResponse((r) => /\/text\/retry$/.test(r.url())), page.getByTestId("doc-retry").click()]);
  expect(res.status()).toBe(200);
  await leadS.shot("docs-failed");
  await page.keyboard.press("Escape");
});

test("chặn tải: người khác chỉ xem trước, cả ở đính kèm của việc", async () => {
  const page = leadS.page;
  const f = await uploadApi(lead, "mat.txt", "text/plain", Buffer.from("Nội dung nội bộ"));
  await lead.call("POST", `/workspace/tasks/${taskId}/attachments`, { file_id: f, region: "description" });
  await tab(leadS);
  await page.getByRole("button", { name: "Mở mat.txt" }).click();
  await page.getByTestId("doc-perms").click();
  await page.getByTestId("perm-block").check();
  await page.getByTestId("perm-save").click();
  await expect(page.getByTestId("doc-blocked")).toBeVisible();
  await expect(page.getByTestId("doc-download")).toBeVisible(); // the uploader still downloads
  await page.keyboard.press("Escape");
  // the other person
  const u = userS.page;
  await tab(userS);
  await expect(u.getByTestId("doc-source").filter({ hasText: "Việc:" })).toBeVisible(); // V1-R2: an attachment names its task as a link "Việc: tên"
  await u.getByRole("button", { name: "Mở mat.txt" }).click();
  await expect(u.getByTestId("doc-preview-text")).toContainText("Nội dung nội bộ");
  await expect(u.getByTestId("doc-blocked")).toBeVisible();
  await expect(u.getByTestId("doc-download")).toHaveCount(0);
  await expect(u.getByTestId("doc-perms")).toHaveCount(0);
  await userS.shot("docs-blocked");
  await u.keyboard.press("Escape");
  // the task: version badge, preview in place of the download button
  await u.goto(`/workhub?viec=${taskId}`);
  const att = u.getByTestId("attachment").filter({ hasText: "mat.txt" });
  await expect(att.getByTestId("attachment-version")).toHaveText("v1");
  await expect(att.getByRole("button", { name: /^Tải về/ })).toHaveCount(0);
  await att.getByTestId("attachment-preview").click();
  await expect(u.getByTestId("doc-preview-text")).toContainText("Nội dung nội bộ");
});

test("Ctrl+K tìm tài liệu và mở xem trước; 375px dùng được", async () => {
  const page = leadS.page;
  await page.goto("/workhub");
  await expect(page.getByTestId("palette-btn")).toBeVisible();
  await page.keyboard.press("Control+K");
  await page.getByTestId("palette-input").fill("hop dong");
  const hit = page.getByTestId("palette-item").filter({ hasText: "hop-dong.pdf" });
  await expect(hit).toBeVisible();
  await expect(hit).toContainText("Tài liệu");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/tab=tl/);
  await expect(page.getByTestId("doc-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 800 });
  await tab(leadS);
  await expect(page.getByTestId("doc-row").first()).toBeVisible();
  await leadS.shot("docs-375-list");
  await page.getByTestId("doc-open").first().click();
  await expect(page.getByTestId("doc-dialog")).toBeVisible();
  await leadS.shot("docs-375-preview");
});
