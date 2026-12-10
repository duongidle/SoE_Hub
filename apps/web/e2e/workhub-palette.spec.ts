import path from "node:path";
import { expect, test } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10L-C (Workhub web: bảng lệnh Ctrl+K của cả app, phím tắt, đổi phím ở cài đặt cá nhân): tìm không dấu, trang + việc Workhub + lệnh,
 * phím N, T, 1 đến 6, Delete, ?, đổi phím và báo trùng, nút tìm ở 375px. Mọi tài khoản, công ty và việc đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10lc-${p}-7714`;
const email = (who: string) => `${p}.wp${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;

let mgr: ApiClient;
let mgrS: Session;
let sessions: Session[] = [];
let listId = "";
let taskId = "";

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WP ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager WP ${RUN}`, roles: ["manager"] }], PASSWORD());
  mgr = await new ApiClient(API).login(email("mgr"), PASSWORD());
  const me = await mgr.call<{ user: { id: string } }>("GET", "/auth/me");
  const l = await mgr.call<{ id: string }>("POST", "/workspace/lists", { name: T("Demo phím") });
  listId = l.id;
  const t = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Báo giá Hạnh Phúc"), assignee_id: me.user.id, list_id: listId });
  taskId = t.id;
  await mgr.call("POST", "/workspace/tasks", { name: T("Việc phụ"), assignee_id: me.user.id, list_id: listId });
  mgrS = await Session.open(browser, p, "mgr");
  sessions = [mgrS];
  await mgrS.login(email("mgr"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => { for (const s of sessions) await s?.close(); });

/** The keys are heard only once the signed-in page has drawn. */
const ready = async (page: Session["page"]) => { await expect(page.getByTestId("palette-btn")).toBeVisible(); };
const listUrl = (view = "list") => `/workhub?list=${idToPath(listId)}&xem=${view}`;

test("Ctrl+K: gõ không dấu ra trang, lệnh và việc Workhub; Enter đi tới", async () => {
  const page = mgrS.page;
  await page.goto("/");
  await ready(page);
  await page.keyboard.press("Control+K");
  const input = page.getByTestId("palette-input");
  await expect(input).toBeFocused();
  await expect(page.getByTestId("palette-item").first()).toBeVisible();
  await input.fill("tai khoan");
  await expect(page.getByTestId("palette-item").filter({ hasText: "Tài khoản của tôi" })).toBeVisible();
  await input.fill("hom nay");
  await expect(page.getByTestId("palette-item").filter({ hasText: "Về Hôm nay" })).toBeVisible();
  await input.fill("bao gia hanh phuc");
  const hit = page.getByTestId("palette-item").filter({ hasText: T("Báo giá Hạnh Phúc") });
  await expect(hit).toBeVisible();
  await mgrS.shot("palette-open");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/viec=/);
  await expect(page.getByTestId("palette")).toBeHidden();
  // Esc closes; Ctrl+K again toggles it shut.
  await page.keyboard.press("Control+K");
  await expect(page.getByTestId("palette")).toBeVisible();
  await page.keyboard.press("Control+K");
  await expect(page.getByTestId("palette")).toBeHidden();
});

test("bảng lệnh: mũi tên chọn, lệnh chạy ở trang khác, Gần đây nhớ lựa chọn", async () => {
  const page = mgrS.page;
  await page.goto("/cai-dat");
  await ready(page);
  await page.keyboard.press("Control+K");
  await page.getByTestId("palette-input").fill("them viec");
  await page.getByTestId("palette-item").filter({ hasText: "Thêm việc" }).first().click();
  await expect(page).toHaveURL(/workhub/);
  await expect(page.getByRole("dialog").getByLabel("Thêm việc")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page).not.toHaveURL(/them=/);
  // Xử lý Inbox from another page opens the inbox and the tool.
  await page.goto("/cai-dat");
  await ready(page);
  await page.keyboard.press("Control+K");
  await page.getByTestId("palette-input").fill("xu ly inbox");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/v=inbox/);
  await expect(page.getByTestId("screen-title")).toContainText("Inbox");
  // The pick shows under "Gần đây" only for rows that go to an address: open a page then look again.
  await page.keyboard.press("Control+K");
  await page.getByTestId("palette-input").fill("tai khoan");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/tai-khoan$/);
  await page.keyboard.press("Control+K");
  await expect(page.getByTestId("palette-list")).toContainText("Gần đây");
  await page.keyboard.press("Escape");
});

test("phím tắt: 1 đến 6 đổi dạng xem, T về Hôm nay, N thêm việc, không chạy khi đang gõ; ? mở bảng phím tắt", async () => {
  const page = mgrS.page;
  await page.goto(listUrl());
  await expect(page.getByTestId("task-row")).toHaveCount(2);
  await page.keyboard.press("3");
  await expect(page).toHaveURL(/xem=board/);
  await page.keyboard.press("2");
  await expect(page).toHaveURL(/xem=table/);
  await page.keyboard.press("1");
  await expect(page).toHaveURL(/xem=list/);
  // Typing in the add box does not fire the keys.
  const add = page.getByLabel("Thêm việc").first();
  await add.click();
  await add.pressSequentially("n3t");
  await expect(add).toHaveValue("n3t");
  await expect(page).toHaveURL(/xem=list/);
  await add.fill("");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog").getByLabel("Thêm việc")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.keyboard.press("t");
  await expect(page.getByTestId("screen-title")).toContainText("Hôm nay");
  await page.keyboard.press("?");
  await expect(page.getByTestId("shortcut-help")).toBeVisible();
  await expect(page.getByTestId("help-row").filter({ hasText: "Thêm việc" })).toContainText("N");
  await mgrS.shot("shortcut-help");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("shortcut-help")).toBeHidden();
});

test("Delete mở hộp huỷ cho các việc đang chọn, hỏi lý do", async () => {
  const page = mgrS.page;
  await page.goto(listUrl());
  await page.keyboard.press("Delete");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByTestId("task-row").first().getByRole("button", { name: /^Mở việc/ }).click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByTestId("bulk-count")).toContainText("1 việc");
  await page.keyboard.press("Delete");
  await expect(page.getByRole("dialog")).toContainText("Huỷ 1 việc");
  await page.keyboard.press("Escape");
  await page.getByTestId("bulk-clear").click();
});

test("đổi phím ở cài đặt cá nhân: phím mới chạy, phím cũ thôi, trùng thì báo, về mặc định", async () => {
  const page = mgrS.page;
  await page.goto("/tai-khoan/phim-tat");
  const row = (id: string) => page.getByTestId("key-row").and(page.locator(`[data-id="${id}"]`));
  await row("workhub.add").getByTestId("key-btn").click();
  await page.keyboard.press("t");
  await expect(row("workhub.add").getByTestId("key-problem")).toContainText("Về Hôm nay");
  await row("workhub.add").getByTestId("key-btn").click();
  await page.keyboard.press("a");
  await expect(row("workhub.add").getByTestId("key-btn")).toContainText("A");
  await mgrS.shot("shortcuts-page");
  await page.goto(listUrl());
  await expect(page.getByTestId("task-row")).toHaveCount(2);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("n");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.keyboard.press("a");
  await expect(page.getByRole("dialog").getByLabel("Thêm việc")).toBeVisible();
  await page.keyboard.press("Escape");
  const saved = await mgr.call<{ value: Record<string, string> }>("GET", "/me/prefs/workhub.keys");
  expect(saved.value).toEqual({ "workhub.add": "a" });
  await page.goto("/tai-khoan/phim-tat");
  await page.getByTestId("keys-reset").click();
  await expect(row("workhub.add").getByTestId("key-btn")).toContainText("N");
  expect((await mgr.call<{ value: object }>("GET", "/me/prefs/workhub.keys")).value).toEqual({});
});

test("375px: nút tìm trên thanh đầu mở bảng lệnh", async () => {
  const page = mgrS.page;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/workhub");
  await page.getByTestId("palette-btn").click();
  await expect(page.getByTestId("palette")).toBeVisible();
  await page.getByTestId("palette-input").fill("bao gia");
  await expect(page.getByTestId("palette-item").filter({ hasText: T("Báo giá Hạnh Phúc") })).toBeVisible();
  await mgrS.shot("palette-phone");
  await page.getByTestId("palette-item").filter({ hasText: T("Báo giá Hạnh Phúc") }).click();
  await expect(page).toHaveURL(/viec=/);
  await page.setViewportSize({ width: 1280, height: 800 });
  void taskId;
});
