import path from "node:path";
import { expect, test } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { API, Session, chooseOption, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10O-B (Workhub web: trang Các list, cờ cần chú ý, Việc của người đã rời, kỳ riêng của Việc theo deal, tick việc có form, nguồn chỉ số Việc ở trình dựng biểu đồ;
 * viết ở 10O-B, chạy ở 10P): the table of lists (progress, flags only for who manages, filter, search, sort, open a list), the days of "Nguội", hand-over of the tasks
 * of a locked person, the own period of the screen of deals (starts on "Tất cả", kept), the dialog when a tick answers `form_required`, the source "Việc (Workhub)" in the
 * chart builder. Every account, list and task is made up here.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10ob-${p}-5521`;
const email = (who: string) => `${p}.wl${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;

let admin: ApiClient;
let mgr: ApiClient;
let ids: Record<string, string> = {};
let mgrS: Session;
let u2S: Session;
let sessions: Session[] = [];
let listA = "";
let listB = "";
let listC = "";

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, what: string): Promise<T> {
  let last = "";
  for (let i = 0; i < 60; i++) {
    const v = await fn().catch((e: Error) => ((last = e.message), null));
    if (v) return v;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Hết giờ chờ: ${what}. ${last}`);
}

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong test ở desktop (đổi cỡ cửa sổ)");
  admin = await createAdmin(API, email("admin"), `Admin WL ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager WL ${RUN}`, roles: ["manager"] },
      { email: email("lead"), name: `Leader WL ${RUN}`, roles: ["leader"], manager: email("mgr") },
      { email: email("u1"), name: `Linh WL ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
      { email: email("u2"), name: `Hoa WL ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
    ],
    PASSWORD(),
  );
  mgr = await new ApiClient(API).login(email("mgr"), PASSWORD());
  const me = ids[email("mgr")]!;
  const mk = async (name: string, o: Record<string, unknown> = {}) => (await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T(name), assignee_id: me, ...o })).id;
  listA = (await mgr.call<{ id: string }>("POST", "/workspace/lists", { name: T("Tiến độ A"), approval: "none", priority: "high" })).id;
  await mgr.call("PUT", `/workspace/lists/${listA}/members/${ids[email("u2")]}`, { role: "member" });
  const done = [await mk("A1", { list_id: listA }), await mk("A2", { list_id: listA })];
  await mk("A3", { list_id: listA });
  await mk("A4", { list_id: listA });
  for (const id of done) await mgr.call("POST", `/workspace/tasks/${id}/complete`, {});
  listB = (await mgr.call<{ id: string }>("POST", "/workspace/lists", { name: T("Trống B") })).id;
  listC = (await mgr.call<{ id: string }>("POST", "/workspace/lists", { name: T("Nhóm trễ C"), approval: "none" })).id;
  const sec = await mgr.call<{ id: string }>("POST", `/workspace/lists/${listC}/sections`, { name: T("Giai đoạn 1"), due_date: "2026-01-05" });
  await mk("C1", { list_id: listC, section_id: sec.id });
  // Three open public tasks for the person who will leave.
  for (const n of ["Gọi khách Alpha", "Gửi hợp đồng Beta", "Chốt lịch họp Gamma"]) await mk(n, { assignee_id: ids[email("u1")] });
  mgrS = await Session.open(browser, p, "mgr");
  u2S = await Session.open(browser, p, "u2");
  sessions = [mgrS, u2S];
  await mgrS.login(email("mgr"), PASSWORD());
  await u2S.login(email("u2"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => {
  for (const s of sessions) await s?.close();
});

/** V1: bộ lọc cờ nằm trong hộp "Lọc" (popover lists-filter); mở hộp nếu đang đóng, chọn xong thì đóng lại. */
const pickFlag = async (page: Session["page"], label: string) => {
  const flag = page.getByTestId("lists-flag");
  if (!(await flag.isVisible())) await page.getByTestId("lists-filter").click();
  await chooseOption(flag, label);
  if (await flag.isVisible()) await page.keyboard.press("Escape");
  await expect(flag).toBeHidden();
};

/** V1-R1: nhóm và sắp xếp nằm trong hộp "Nhóm và sắp xếp" (popover lists-group-btn); mở hộp nếu đang đóng, chọn xong thì đóng lại. */
const openGroupBox = async (page: Session["page"]) => { if (!(await page.getByTestId("lists-group").isVisible())) await page.getByTestId("lists-group-btn").click(); };
const closeGroupBox = async (page: Session["page"]) => { if (await page.getByTestId("lists-group").isVisible()) await page.keyboard.press("Escape"); await expect(page.getByTestId("lists-group")).toBeHidden(); };
const pickGroupBox = async (page: Session["page"], testid: "lists-group" | "lists-sort", option: string) => { await openGroupBox(page); await chooseOption(page.getByTestId(testid), option); await closeGroupBox(page); };

const rowOf = (page: Session["page"], name: string) => page.getByTestId("lists-row").filter({ hasText: T(name) });

test("Các list: mỗi list một dòng với tiến độ, cờ chỉ hiện cho người quản lý; lọc, tìm, sắp xếp, mở list", async () => {
  const page = mgrS.page;
  await page.goto("/workhub");
  // V1: "Các list" nằm trong menu ⋯ của khối Task list ở thanh trái.
  await page.getByTestId("side-more").click();
  await page.getByTestId("nav-lists").click();
  await expect(page.getByTestId("screen-title")).toHaveText("Các list");
  await expect(rowOf(page, "Tiến độ A").getByTestId("row-progress")).toHaveText("2/4 · 50%");
  await expect(rowOf(page, "Tiến độ A").getByTestId("row-managers")).toContainText(`Manager WL ${RUN}`);
  await expect(rowOf(page, "Trống B").getByTestId("flag-no_next")).toBeVisible();
  await expect(rowOf(page, "Nhóm trễ C").getByTestId("flag-late_group")).toBeVisible();
  await expect(rowOf(page, "Tiến độ A").getByTestId("list-flags")).toHaveCount(0);
  await mgrS.shot("lists-overview");

  // Filter by flag: only the lists that have one.
  await pickFlag(page, "Đang có cờ");
  await expect(rowOf(page, "Trống B")).toBeVisible();
  await expect(rowOf(page, "Tiến độ A")).toBeHidden();
  await pickFlag(page, "Nhóm trễ");
  await expect(rowOf(page, "Nhóm trễ C")).toBeVisible();
  await expect(rowOf(page, "Trống B")).toBeHidden();
  await pickFlag(page, "Có cờ hay không");

  // Search, then sort by progress, lowest first (0% before 50%).
  await page.getByTestId("lists-search").fill(T("Tiến độ A"));
  await expect(page.getByTestId("lists-row")).toHaveCount(1);
  await page.getByTestId("lists-search").fill("");
  await pickGroupBox(page, "lists-sort", "Sắp theo tiến độ");
  const names = await page.getByTestId("row-name").allInnerTexts();
  const at = (n: string) => names.indexOf(T(n));
  expect(at("Nhóm trễ C")).toBeLessThan(at("Tiến độ A"));

  // Open a list: the flag is also at the top of its page.
  await rowOf(page, "Trống B").click();
  await expect(page).toHaveURL(new RegExp(`list=${idToPath(listB)}`));
  await expect(page.getByTestId("list-page").getByTestId("flag-no_next")).toBeVisible();
});

test("Các list: nhóm theo trạng thái và mức ưu tiên; Kanban kéo list sang trạng thái khác", async () => {
  const page = mgrS.page;
  mgrS.allow(409, /\/workspace\/lists\//); // closing a list with open tasks asks first (the answer is a 409 on purpose)
  await page.goto("/workhub?v=lists");
  await page.getByTestId("lists-search").fill(RUN);
  await pickGroupBox(page, "lists-group", "Nhóm theo mức ưu tiên");
  const blocks = page.getByTestId("lists-group-block");
  await expect(blocks.first().locator("h3")).toContainText("Ưu tiên cao");
  await expect(blocks.first().getByTestId("lists-row").filter({ hasText: T("Tiến độ A") })).toHaveCount(1);
  await expect(blocks.last().locator("h3")).toContainText("Chưa đặt mức ưu tiên");
  await openGroupBox(page);
  await expect(page.getByTestId("lists-sort")).toBeDisabled();
  await closeGroupBox(page);
  await pickGroupBox(page, "lists-group", "Nhóm theo trạng thái");
  await expect(blocks.first().locator("h3")).toContainText("Đang chạy");
  await mgrS.shot("lists-grouped");
  await pickGroupBox(page, "lists-group", "Không nhóm");

  await page.getByTestId("lists-view-kanban").click();
  await expect(page.getByTestId("lists-kanban")).toBeVisible();
  // one vertical scroll only (inside the columns), none on the frame around them
  expect(await page.getByTestId("lists-kanban").evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
  const card = (n: string) => page.getByTestId("lists-card").filter({ hasText: T(n) });
  await expect(page.locator('[data-testid="lists-col"][data-status="active"]').getByTestId("lists-card").filter({ hasText: T("Trống B") })).toHaveCount(1);
  await mgrS.shot("lists-kanban");
  // The menu on the card does the same as a drag (list B has no open task, so no question).
  await card("Trống B").getByRole("button", { name: /Đổi trạng thái list/ }).click();
  await page.getByRole("menuitem", { name: "Chuyển sang «Tạm dừng»" }).click();
  await expect.poll(async () => (await mgr.call<{ status: string }>("GET", `/workspace/lists/${listB}`)).status).toBe("paused");
  // Drag to another column: list B back to "Đang chạy".
  const from = (await card("Trống B").boundingBox())!;
  const to = (await page.locator('[data-testid="lists-col"][data-status="active"]').boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + from.height / 2 + 12, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + 90, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await mgr.call<{ status: string }>("GET", `/workspace/lists/${listB}`)).status).toBe("active");
  // A list with open tasks asks before it closes.
  await card("Tiến độ A").getByRole("button", { name: /Đổi trạng thái list/ }).click();
  await page.getByRole("menuitem", { name: "Chuyển sang «Xong»" }).click();
  await page.getByTestId("lists-keep").click();
  await expect.poll(async () => (await mgr.call<{ status: string }>("GET", `/workspace/lists/${listA}`)).status).toBe("done");
  await mgr.call("PATCH", `/workspace/lists/${listA}`, { status: "active", version: (await mgr.call<{ version: number }>("GET", `/workspace/lists/${listA}`)).version });
});

test("người không quản lý list thấy list và tiến độ nhưng không thấy cờ", async () => {
  const page = u2S.page;
  await page.goto("/workhub?v=lists");
  await expect(rowOf(page, "Tiến độ A")).toBeVisible();
  await expect(rowOf(page, "Tiến độ A").getByTestId("row-progress")).toBeVisible();
  await expect(rowOf(page, "Trống B")).toBeHidden();
  await expect(page.getByTestId("list-flags")).toHaveCount(0);
  await expect(page.getByTestId("lists-settings")).toBeHidden();
});

test("Manager đổi số ngày Nguội của cây; điện thoại 375px dùng được", async () => {
  const page = mgrS.page;
  await page.goto("/workhub?v=lists");
  await page.getByTestId("lists-settings").click();
  await page.getByTestId("cold-days-input").fill("3");
  await page.getByTestId("cold-days-save").click();
  await expect(page.getByText("Đã lưu.")).toBeVisible(); // the answer is in before the page is left (a goto in flight aborts the PUT)
  await expect.poll(async () => (await mgr.call<{ settings: { cold_days: number } }>("GET", "/workspace/list-health")).settings.cold_days).toBe(3);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/workhub?v=lists");
  await expect(rowOf(page, "Tiến độ A")).toBeVisible();
  await mgrS.shot("lists-overview-phone");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("Việc của người đã rời: chọn nhiều việc, giao lại cho người khác", async () => {
  await admin.call("POST", `/org/members/${ids[email("u1")]}/lock`, {});
  const page = mgrS.page;
  await page.goto("/workhub?v=staff");
  const sec = page.getByTestId("departed");
  await expect(sec).toBeVisible();
  await expect(sec.getByTestId("departed-count")).toHaveText("3");
  await expect(sec.getByTestId("departed-row")).toHaveCount(3);
  await mgrS.shot("departed");
  await sec.getByTestId("departed-row").nth(0).getByRole("checkbox").check();
  await sec.getByTestId("departed-row").nth(1).getByRole("checkbox").check();
  await sec.getByTestId("departed-give").click();
  await page.getByLabel("Tìm người").fill(`Hoa WL ${RUN}`);
  await page.getByRole("button", { name: new RegExp(`Hoa WL ${RUN}`) }).click();
  await expect(sec.getByTestId("departed-count")).toHaveText("1");
  expect((await mgr.call<{ total: number }>("GET", "/workspace/departed-tasks")).total).toBe(1);
});

test("Việc theo deal có kỳ riêng: mở ra là Tất cả, chọn kỳ thì truyền row_time_filter và nhớ sau khi tải lại", async () => {
  await waitFor(async () => (await mgr.call<{ name: string; master_table_id: string }[]>("GET", "/datahub/templates")).find((x) => x.name === "Deals")?.master_table_id, "bảng Deals");
  const page = mgrS.page;
  const calls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/workspace/deal-tasks")) calls.push(decodeURIComponent(r.url())); });
  await page.goto("/workhub?v=deal");
  await expect(page.getByTestId("period-name")).toHaveText("Toàn bộ thời gian");
  expect(calls.every((u) => !u.includes("row_time_filter"))).toBe(true);
  await page.getByTestId("period-button").click();
  await page.getByTestId("time-quick-this_month").click();
  await expect(page.getByTestId("period-name")).not.toHaveText("Toàn bộ thời gian");
  await expect.poll(() => calls.some((u) => u.includes("row_time_filter"))).toBe(true);
  const chosen = await page.getByTestId("period-name").innerText();
  await page.reload();
  await expect(page.getByTestId("period-name")).toHaveText(chosen);
  // The period of the Deals page is not touched.
  expect(await page.evaluate(() => localStorage.getItem("soe.deal.period"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("workhub.deal.period"))).toContain("choice");
  await mgrS.shot("deal-period");
});

test("tick việc có form: máy chủ trả form_required thì mở hộp nộp phiếu, không báo lỗi chung", async () => {
  const page = mgrS.page;
  const t = (await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Việc có form"), assignee_id: ids[email("mgr")], due_date: "2030-01-01" })).id;
  await page.route(`**/api/v1/workspace/tasks/${t}/complete`, (route) =>
    route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "conflict", message: "Việc này có form.", details: { reason: "form_required", form_id: "00000000-0000-4000-8000-000000000001", form_code: "abc123", form_name: "Báo cáo ngày" } } }) }),
  );
  mgrS.allow(409, /\/workspace\/tasks\/.*\/complete/);
  await page.goto("/workhub?v=mine");
  await page.getByTestId("task-row").filter({ hasText: T("Việc có form") }).getByRole("checkbox").first().click();
  const dlg = page.getByTestId("form-required");
  await expect(dlg).toContainText("Báo cáo ngày");
  await expect(dlg.getByTestId("form-required-open")).toHaveAttribute("href", "/f/abc123");
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  await mgrS.shot("form-required");
  await page.unroute(`**/api/v1/workspace/tasks/${t}/complete`);
});

test("trình dựng biểu đồ: nguồn Việc (Workhub) có sẵn, cột của nguồn hiện ra, số đếm khớp danh sách việc", async () => {
  const hub = (await mgr.call<{ id: string }>("POST", "/datahubs", { name: `Việc WL ${RUN}` })).id;
  const page = mgrS.page;
  mgrS.allow(400, /\/chart-data/); // the preview of a chart that has no measure yet
  // V1-D: Dashboard là mục ở thanh trái (không còn nút dashboard-tab); đường dẫn /dashboard tự dựng dashboard đầu tiên.
  await page.goto(`/datahub/${hub}/dashboard`);
  await page.getByTestId("add-chart").click();
  await page.getByRole("menuitem", { name: "Thẻ KPI", exact: true }).click();
  const panel = page.getByTestId("chart-config");
  await panel.getByLabel("Tiêu đề").fill("Số việc");
  const s = panel.getByTestId("series-0");
  await chooseOption(s.getByLabel("Nguồn dữ liệu"), { label: "Việc (Workhub)" });
  await chooseOption(s.getByLabel("Cách tính"), { label: "Đếm dòng" });
  await expect(page.getByTestId("chart-save-state")).toContainText("Đã lưu tự động", { timeout: 15_000 });
  await panel.getByRole("button", { name: "Đóng cấu hình" }).click();
  const card = page.locator("section[data-chart-id]").filter({ has: page.getByRole("heading", { level: 3, name: "Số việc", exact: true }) });
  await expect(card.getByTestId("kpi-value")).toHaveText(/^\d+$/);
  await mgrS.shot("dashboard-workhub-source");
});
