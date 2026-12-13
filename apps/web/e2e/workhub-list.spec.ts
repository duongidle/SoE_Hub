import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10C2B (Workhub, trang list; written for the end-of-wave run 10G, not yet run): create a list from the side bar, its settings (groups, the switch
 * "thấy việc của người khác"), Danh sách, Kanban and Lịch with dragging (group, status, Lịch làm), and the screens at 375px. Every account is made up.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10c2-${p}-5521`;
const email = (who: string) => `${p}.wl${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let leadS: Session;
let lead: ApiClient;
let sessions: Session[] = [];
let listId = "";
const T = (s: string) => `${s} ${RUN}`;
const day = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WL ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WL ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader WL ${RUN}`, roles: ["leader"], manager: email("mgr") },
  ], PASSWORD());
  lead = await new ApiClient(API).login(email("lead"), PASSWORD());
  leadS = await Session.open(browser, p, "lead");
  sessions = [leadS];
  await leadS.login(email("lead"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => { for (const s of sessions) await s.close(); });

async function drag(page: Page, from: ReturnType<Page["locator"]>, to: ReturnType<Page["locator"]>) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

test("tạo list từ thanh bên, thêm nhóm trong cài đặt, thêm việc", async () => {
  const page = leadS.page;
  await page.goto("/workhub");
  await page.getByTestId("side-new").click();
  await page.getByRole("menuitem", { name: "List mới" }).click();
  await page.getByTestId("new-list-name").fill(T("List thử"));
  await page.getByTestId("new-list-submit").click();
  // Khung chờ cũng mang data-testid="list-page" nhưng chưa có data-list-id: chờ tới khi có.
  const lp = page.locator('[data-testid="list-page"][data-list-id]');
  await expect(lp).toBeVisible();
  listId = (await lp.getAttribute("data-list-id"))!;
  await page.getByTestId("list-settings-btn").click();
  await page.getByRole("tab", { name: "Nhóm công việc" }).click();
  for (const n of ["Chuẩn bị", "Triển khai"]) {
    await page.getByLabel("Tên nhóm mới").fill(n);
    await page.getByRole("button", { name: "Thêm nhóm" }).click();
    await expect(page.getByTestId("section-row")).toHaveCount(n === "Chuẩn bị" ? 1 : 2);
  }
  await page.keyboard.press("Escape");
  const me = (await lead.call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  for (const [name, extra] of [["Việc A", { due_date: day(3), priority: "high" }], ["Việc B", {}], ["Việc C", {}]] as const) {
    await lead.call("POST", "/workspace/tasks", { name: T(name), list_id: listId, assignee_id: me, ...extra });
  }
  await page.reload();
  await expect(page.getByTestId("task-row").filter({ hasText: T("Việc A") })).toBeVisible();
});

test("Danh sách: kéo việc sang nhóm khác đổi nhóm", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?list=${listId}`);
  const sections = await lead.call<{ sections: { id: string; name: string }[] }>("GET", `/workspace/lists/${listId}`);
  const target = sections.sections.find((s) => s.name === "Triển khai")!;
  await drag(page, page.getByTestId("task-row").filter({ hasText: T("Việc B") }).getByLabel(/Kéo việc/), page.getByTestId(`group-${target.id}`));
  await expect(page.getByTestId(`group-${target.id}`).getByText(T("Việc B"))).toBeVisible();
});

test("Kanban: kéo thẻ sang cột nhóm và cột trạng thái", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?list=${listId}&xem=board`);
  await drag(page, page.getByTestId("board-card").filter({ hasText: T("Việc C") }), page.getByTestId("col-sec|none"));
  await expect(page.getByTestId("col-sec|none").getByText(T("Việc C"))).toBeVisible();
  // dnd-kit nuốt cú nhấp đến trong ~50 ms sau khi thả (người thật không nhanh vậy): nhấp lại tới khi nhận.
  const by = page.getByTestId("board-by"); // V1-R2: the column choice is the menu "Cột: …"
  await expect(async () => { await by.click(); await page.getByRole("menuitem", { name: "Trạng thái", exact: true }).click(); await expect(by).toContainText("Cột: Trạng thái", { timeout: 800 }); }).toPass({ timeout: 8000 });
  await drag(page, page.getByTestId("board-card").filter({ hasText: T("Việc C") }), page.getByTestId("col-st|doing"));
  await expect(page.getByTestId("col-st|doing").getByText(T("Việc C"))).toBeVisible();
});

test("Lịch: kéo việc ở khay vào một giờ đặt Lịch làm; chế độ Tháng và Ngày", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?list=${listId}&xem=calendar`);
  await page.getByTestId("cal-scroll").evaluate((e) => { e.scrollTop = 600; });
  const chip = page.getByTestId("cal-tray").getByTestId("cal-task").filter({ hasText: T("Việc B") });
  await drag(page, chip, page.locator('[data-testid^="cal-day-"]').first());
  await expect(page.getByTestId("cal-tray").getByText(T("Việc B"))).toHaveCount(0);
  await page.getByRole("radio", { name: "Tháng" }).click();
  await expect(page.locator('[data-testid^="cal-cell-"]').first()).toBeVisible();
  await page.getByRole("radio", { name: "Ngày", exact: true }).click();
  await expect(page.getByTestId("cal-title")).toBeVisible();
});

test("cài đặt: công tắc Thấy việc của người khác và Tổng quan", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?list=${listId}`);
  await page.getByTestId("list-settings-btn").click();
  await page.getByRole("tab", { name: "Duyệt và quyền" }).click();
  await page.getByTestId("see-others-member").click(); // lưu ở máy chủ rồi mới đổi trạng thái: không dùng uncheck()
  await expect(page.getByTestId("see-others-member")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await page.getByTestId("tab-tq").click();
  await expect(page.getByTestId("list-overview")).toBeVisible();
  await expect(page.getByTestId("ov-progress")).toContainText("việc xong");
});

test("375px: chọn list, Kanban cuộn ngang, Lịch dạng Ngày", async () => {
  const page = leadS.page;
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/workhub?list=${listId}`);
  await page.getByTestId("phone-menu").click(); // V1-R1: under 640px the list picker folds into the ☰ button
  await expect(page.getByTestId("mobile-lists")).toBeVisible();
  await page.getByTestId("phone-menu").click();
  await page.getByTestId("view-board").click();
  await expect(page.getByTestId("board")).toBeVisible();
  await page.getByTestId("view-calendar").click();
  await expect(page.getByRole("radio", { name: "Ngày", exact: true })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
