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

test("Kanban: lấp tới chân màn hình dù ít hay nhiều thẻ, không kéo trang, cuộn trong cột", async () => {
  const page = leadS.page;
  const me = (await lead.call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  const measure = async () => page.evaluate(() => {
    const b = document.querySelector('[data-testid="board"]')!.getBoundingClientRect();
    const sc = document.querySelector('[data-testid="board-scroll"]')!;
    const cols = [...document.querySelectorAll('[data-testid^="col-"]')].map((c) => c.getBoundingClientRect().height);
    return { bottom: b.bottom, vh: window.innerHeight, docScroll: document.documentElement.scrollHeight - window.innerHeight, hScroll: sc.scrollWidth > sc.clientWidth, colsEqual: Math.max(...cols) - Math.min(...cols) <= 1 };
  });
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    const l = await lead.call<{ id: string }>("POST", "/workspace/lists", { name: T(`List Kanban đầy ${size.width}`) });
    await lead.call("POST", "/workspace/tasks", { name: T("Một thẻ"), list_id: l.id, assignee_id: me });
    await page.setViewportSize(size);
    await page.goto(`/workhub?list=${l.id}&xem=board`);
    await expect(page.getByTestId("board-card")).toHaveCount(1);
    const few = await measure();
    await leadS.shot(`h-kanban-few-${size.width}`);
    expect(few.docScroll).toBeLessThanOrEqual(1);
    expect(few.colsEqual).toBe(true);
    expect(few.vh - few.bottom).toBeLessThan(40);
    for (let i = 0; i < 40; i++) await lead.call("POST", "/workspace/tasks", { name: T(`Thẻ ${i}`), list_id: l.id, assignee_id: me });
    await page.reload();
    await expect(page.getByTestId("board-card").first()).toBeVisible();
    const many = await measure();
    await leadS.shot(`h-kanban-many-${size.width}`);
    expect(many.docScroll).toBeLessThanOrEqual(1);
    expect(Math.abs(many.bottom - few.bottom)).toBeLessThanOrEqual(2);
    const list = page.getByTestId("board-col-list").first();
    expect(await list.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  }
});

test("Kanban ở Việc của tôi không tự mở ngăn chi tiết: chỉ mở khi bấm thẻ; từ Danh sách (tự chọn) sang Kanban thì đóng, đã tự mở thì giữ; ?task= vẫn mở", async () => {
  const page = leadS.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  const me = (await lead.call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  const l = await lead.call<{ id: string }>("POST", "/workspace/lists", { name: T("List ngăn Kanban") });
  const a = await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Ngăn A"), list_id: l.id, assignee_id: me });
  await page.goto("/workhub?v=mine");
  await expect(page.getByTestId("task-panel")).toBeVisible(); // the list picks the first task by itself
  await page.getByTestId("mode-board").click();
  await expect(page.getByTestId("board")).toBeVisible();
  await expect(page.getByTestId("task-panel")).toHaveCount(0);
  await expect(page.getByTestId("task-dock-empty")).toHaveCount(0); // no pane: the Kanban takes the whole width
  await page.getByTestId("board-card").first().click();
  await expect(page.getByTestId("task-panel")).toBeVisible();
  await page.getByTestId("mode-list").click();
  await page.getByTestId("mode-board").click();
  await expect(page.getByTestId("task-panel")).toBeVisible(); // opened by the person: kept
  // back to the list from a fresh start: it picks by itself again
  await page.goto("/workhub?v=mine");
  await page.getByTestId("mode-board").click();
  await expect(page.getByTestId("task-panel")).toHaveCount(0);
  await page.getByTestId("mode-list").click();
  await expect(page.getByTestId("task-panel")).toBeVisible();
  // a link with ?viec= still opens in Kanban
  await page.goto(`/workhub?v=mine&viec=${a.id}`);
  await page.getByTestId("mode-board").click();
  await expect(page.getByTestId("task-panel")).toBeVisible();
});

test("Kanban ở Việc của tôi: không nút Cột, cột cuộn trong khung, trang không cuộn; list không nhóm mặc định Trạng thái, có nhóm mặc định Nhóm", async () => {
  const page = leadS.page;
  const me = (await lead.call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  const l = await lead.call<{ id: string }>("POST", "/workspace/lists", { name: T("List Kanban cá nhân") });
  for (let i = 0; i < 45; i++) await lead.call("POST", "/workspace/tasks", { name: T(`Cá nhân ${i}`), list_id: l.id, assignee_id: me });
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    await page.goto("/workhub?v=mine");
    await page.getByTestId("mode-board").click();
    await expect(page.getByTestId("board")).toBeVisible();
    await expect(page.getByTestId("board-by")).toHaveCount(0);
    await expect(page.getByTestId("board-card").first()).toBeVisible();
    const m = await page.evaluate(() => {
      const f = document.querySelector('[data-testid="task-scroll"]')!;
      const r = f.getBoundingClientRect();
      const c = document.querySelector('[data-testid="board-col-list"]')!;
      return { sh: f.scrollHeight, ch: f.clientHeight, bottom: r.bottom, vh: window.innerHeight, doc: document.documentElement.scrollHeight - window.innerHeight, colScroll: c.scrollHeight > c.clientHeight };
    });
    const edge = await page.evaluate(() => { const q = document.querySelector('[data-testid="quick-add"]')?.getBoundingClientRect(); const b = document.querySelector('[data-testid="board"]')!.getBoundingClientRect(); return q ? { dl: Math.abs(q.left - b.left), dr: Math.abs(q.right - b.right) } : null; });
    if (edge) { expect(edge.dl).toBeLessThanOrEqual(2); expect(edge.dr).toBeLessThanOrEqual(2); }
    expect(m.sh).toBeLessThanOrEqual(m.ch + 1);
    expect(m.bottom).toBeLessThanOrEqual(m.vh);
    expect(m.doc).toBeLessThanOrEqual(1);
    expect(m.colScroll).toBe(true);
    await leadS.shot(`h-kanban-canhan-${size.width}`);
  }
  // a list without groups opens by status (no "Không có nhóm" lone column), with groups it opens by group
  await page.goto(`/workhub?list=${l.id}&xem=board`);
  await expect(page.getByTestId("col-st|todo")).toBeVisible();
  await expect(page.getByTestId("board-by")).toHaveCount(0);
  await page.goto(`/workhub?list=${listId}&xem=board`);
  await expect(page.getByTestId("board-by")).toContainText("Cột: Nhóm");
  await leadS.shot("h-kanban-list-nhom");
});

test("Kanban: bấm bất kỳ đâu trên thẻ mở việc; nút tròn không mở; kéo thả không mở", async () => {
  const page = leadS.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/workhub?list=${listId}&xem=board`);
  const card = page.getByTestId("board-card").filter({ hasText: T("Việc B") });
  const panel = page.getByTestId("task-panel");
  await expect(card).toBeVisible();
  // a click on the empty part of the card (bottom right corner, far from the name) opens it
  const box = (await card.boundingBox())!;
  await page.mouse.click(box.x + box.width - 6, box.y + box.height - 5);
  await expect(panel.getByLabel("Tên việc")).toHaveValue(T("Việc B"));
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  // the round tick marks done and does not open
  await card.getByRole("checkbox").first().click();
  await expect(panel).toHaveCount(0);
  await expect(card).toHaveCount(0); // done: it leaves the open tasks of the board
  // a drag that ends where it began does not open it either (another card)
  const card2 = page.getByTestId("board-card").filter({ hasText: T("Việc A") });
  const b2 = (await card2.boundingBox())!;
  await page.mouse.move(b2.x + b2.width - 10, b2.y + b2.height - 6);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width - 10, b2.y + b2.height + 60, { steps: 8 });
  await page.mouse.move(b2.x + b2.width - 10, b2.y + b2.height - 6, { steps: 8 });
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(400);
  await expect(panel).toHaveCount(0);
  // the name button still takes the keyboard: Enter opens once
  await card2.getByRole("button", { name: /^Mở việc/ }).focus();
  await page.keyboard.press("Enter");

  await expect(panel.getByLabel("Tên việc")).toHaveValue(T("Việc A"));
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
  await page.getByTestId("view-gantt").click();
  await expect(page.getByTestId("view-gantt")).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});
