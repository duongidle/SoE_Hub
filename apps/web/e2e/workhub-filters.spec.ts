import path from "node:path";
import { expect, test } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { chooseOption } from "./helpers";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10L-B (Workhub web: bộ lọc nâng cao, view đã lưu, tag cây, chọn nhiều, menu chuột phải, Xử lý Inbox; viết sẵn cho đợt chạy 10P):
 * bộ lọc nâng cao (AND/OR, biểu thức, lỗi đúng vị trí, xem trước số việc, lưu và dùng ở thanh bên), tổng cột Bảng từ server, chọn nhiều và sửa hàng loạt,
 * menu chuột phải (kể cả nối phụ thuộc ở Gantt), Xử lý Inbox, tag nhiều tầng, và chọn nhiều ở 375px. Mọi tài khoản, công ty và việc đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10lb-${p}-7714`;
const email = (who: string) => `${p}.wl${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
const day = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const at = (n: number, h: number) => `${day(n)}T${String(h).padStart(2, "0")}:00:00+07:00`;

let ids: Record<string, string> = {};
let mgr: ApiClient;
let mgrS: Session;
let sessions: Session[] = [];
let listId = "";
const task: Record<string, { id: string }> = {};

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WL ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WL ${RUN}`, roles: ["manager"] },
    { email: email("user"), name: `Linh WL ${RUN}`, roles: ["user"], manager: email("mgr") },
  ], PASSWORD());
  mgr = await new ApiClient(API).login(email("mgr"), PASSWORD());
  const l = await mgr.call<{ id: string }>("POST", "/workspace/lists", { name: T("Demo lọc") });
  listId = l.id;
  await mgr.call("PUT", `/workspace/lists/${listId}/members/${ids[email("user")]}`, { role: "member" });
  const mk = async (key: string, body: Record<string, unknown>) => {
    task[key] = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { assignee_id: ids[email("user")], list_id: listId, ...body });
  };
  await mk("A", { name: T("Báo giá FPT"), priority: "high", due_date: day(2), estimate_min: 60, plan_start: at(1, 9), plan_end: at(2, 17) });
  await mk("B", { name: T("Họp khách VNG"), priority: "medium", due_date: day(5), estimate_min: 30 });
  await mk("C", { name: T("Soạn hợp đồng"), priority: "low", due_date: day(9), estimate_min: 15, plan_start: at(4, 9), plan_end: at(5, 17) });
  await mk("D", { name: T("Rà soát số liệu"), priority: "high", due_date: day(1), estimate_min: 45 });
  const inbox = async (name: string) => mgr.call("POST", "/workspace/tasks", { name, assignee_id: ids[email("mgr")] });
  await inbox(T("Việc thô một"));
  await inbox(T("Việc thô hai"));
  mgrS = await Session.open(browser, p, "mgr");
  sessions = [mgrS];
  await mgrS.login(email("mgr"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => { for (const s of sessions) await s?.close(); });

const url = (view = "list") => `/workhub?list=${idToPath(listId)}&xem=${view}`;
const row = (page: Session["page"], name: string) => page.getByTestId("task-row").filter({ hasText: name });
const get = (id: string) => mgr.call<{ name: string; priority: string | null; status: string; due_date: string | null }>("GET", `/workspace/tasks/${id}`);

test("bộ lọc nâng cao: ghép một trong, xem trước số việc, áp dụng", async () => {
  const page = mgrS.page;
  await page.goto(url());
  await expect(page.getByTestId("task-row")).toHaveCount(4);
  await page.getByTestId("adv-filter-btn").click();
  await page.getByRole("button", { name: "Thêm điều kiện" }).click();
  await chooseOption(page.getByLabel("Cột").nth(0), { label: "Ưu tiên" });
  await chooseOption(page.getByLabel("Giá trị").nth(0), { label: "Cao" });
  await expect(page.getByTestId("adv-count")).toContainText("2 việc khớp");
  await page.getByRole("button", { name: "Thêm điều kiện" }).first().click();
  await chooseOption(page.getByLabel("Cột").nth(1), { label: "Tên việc" });
  await page.getByLabel("Giá trị").nth(1).fill("VNG");
  // V1: "Cách ghép các điều kiện" là nhóm nút (radio), không còn là ô chọn.
  await page.getByRole("radio", { name: "một trong" }).click();
  await expect(page.getByTestId("adv-count")).toContainText("3 việc khớp");
  await mgrS.shot("adv-filter-open");
  await page.getByTestId("adv-apply").click();
  await expect(page.getByTestId("task-row")).toHaveCount(3);
  await expect(page.getByTestId("adv-chip")).toBeVisible();
});

test("biểu thức: đổi qua lại hai chế độ, lỗi gạch đúng chỗ, lưu thành bộ lọc ở thanh bên rồi đổi tên và xoá", async () => {
  const page = mgrS.page;
  await page.getByTestId("adv-filter-btn").click();
  await page.getByTestId("adv-tab-expr").click();
  const box = page.getByTestId("adv-expr");
  await expect(box).toHaveValue(/Cao/);
  await box.fill("ưu tiên = Cao AND hạn <");
  await expect(page.getByTestId("adv-expr-error")).toBeVisible();
  await box.fill("ưu tiên = Cao OR tên ~ VNG");
  await expect(page.getByTestId("adv-expr-error")).toBeHidden();
  await expect(page.getByTestId("adv-count")).toContainText("3 việc khớp");
  await page.getByTestId("adv-tab-tree").click();
  await expect(page.getByTestId("adv-cond")).toHaveCount(2);
  await page.getByRole("button", { name: "Lưu thành bộ lọc…" }).click();
  await page.getByTestId("view-name").fill(T("Cao hoặc họp"));
  await page.getByTestId("view-save").click();
  await expect(page.getByTestId("side-view").filter({ hasText: T("Cao hoặc họp") })).toBeVisible();
  await page.getByTestId("side-view").filter({ hasText: T("Cao hoặc họp") }).click();
  await expect(page.getByTestId("task-row")).toHaveCount(3);
  const side = page.getByTestId("side-view-row").filter({ hasText: T("Cao hoặc họp") });
  await side.getByRole("button", { name: /Thao tác với bộ lọc/ }).click();
  await page.getByRole("menuitem", { name: "Đổi tên…" }).click();
  await page.getByTestId("view-name").fill(T("Việc ưu tiên"));
  await page.getByTestId("view-save").click();
  await expect(page.getByTestId("side-view").filter({ hasText: T("Việc ưu tiên") })).toBeVisible();
  await page.getByTestId("side-view-row").filter({ hasText: T("Việc ưu tiên") }).getByRole("button", { name: /Thao tác với bộ lọc/ }).click();
  await page.getByRole("menuitem", { name: "Xoá" }).click();
  await page.getByRole("button", { name: "Xoá bộ lọc" }).click();
  await expect(page.getByTestId("side-view")).toHaveCount(0);
});

test("view của list: lưu dạng xem, bộ lọc và nhóm; áp lại sau khi đổi màn hình", async () => {
  const page = mgrS.page;
  await page.goto(url("table"));
  await page.getByTestId("adv-filter-btn").click();
  await page.getByRole("button", { name: "Thêm điều kiện" }).click();
  await chooseOption(page.getByLabel("Cột").nth(0), { label: "Ưu tiên" });
  await chooseOption(page.getByLabel("Giá trị").nth(0), { label: "Cao" });
  await page.getByTestId("adv-apply").click();
  await page.getByTestId("views-btn").click();
  await page.getByTestId("view-new").click();
  await page.getByTestId("view-name").fill(T("Bảng ưu tiên cao"));
  await page.getByTestId("view-save").click();
  await expect(page.getByTestId("view-name")).toBeHidden();
  await page.goto(url("list"));
  await expect(page.getByTestId("task-row")).toHaveCount(4);
  await page.getByTestId("views-btn").click();
  await page.getByTestId("view-row").filter({ hasText: T("Bảng ưu tiên cao") }).getByRole("button").first().click();
  await expect(page.getByTestId("task-table")).toBeVisible();
  await expect(page.getByTestId("grid")).toHaveAttribute("data-lines", "2");
});

test("Bảng: tổng cột số do server cộng theo đúng bộ lọc", async () => {
  const page = mgrS.page;
  await page.goto(url("table"));
  await page.getByTestId("table-columns").click();
  await page.getByRole("checkbox", { name: "Giờ dự kiến" }).check();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("table-totals")).toContainText("150");
  await page.getByTestId("adv-filter-btn").click(); // V1-R1: the priority filter lives in the popover of the filter icon
  await chooseOption(page.getByLabel("Lọc theo ưu tiên"), { label: "Ưu tiên cao" });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("table-totals")).toContainText("105");
  await mgrS.shot("table-totals");
});

test("chọn nhiều: Ctrl/Shift-click, đổi ưu tiên hàng loạt", async () => {
  const page = mgrS.page;
  await page.goto(url());
  await row(page, T("Báo giá FPT")).getByRole("button", { name: /^Mở việc/ }).click({ modifiers: ["ControlOrMeta"] });
  await row(page, T("Soạn hợp đồng")).getByRole("button", { name: /^Mở việc/ }).click({ modifiers: ["Shift"] });
  await expect(page.getByTestId("bulk-count")).toContainText(/^[34] việc đã chọn/);
  await page.getByTestId("bulk-priority").click();
  await page.getByRole("menuitem", { name: "Thấp" }).click();
  await expect.poll(async () => (await get(task.A!.id)).priority).toBe("low");
  // every change went through, so nothing stays selected and the bar leaves
  await expect(page.getByTestId("bulk-bar")).toBeHidden();
  await mgr.call("PATCH", `/workspace/tasks/${task.A!.id}`, { priority: "high", version: (await mgr.call<{ version: number }>("GET", `/workspace/tasks/${task.A!.id}`)).version });
});

test("menu chuột phải: đổi ưu tiên một việc; menu theo nhóm đã chọn", async () => {
  const page = mgrS.page;
  await page.goto(url());
  await row(page, T("Họp khách VNG")).click({ button: "right" });
  // V1: hàng nút cờ Ưu tiên nằm ngay đầu menu (aria "Ưu tiên: …"), không còn trang con.
  await page.getByRole("menuitem", { name: "Ưu tiên: Cao", exact: true }).click();
  await expect.poll(async () => (await get(task.B!.id)).priority).toBe("high");
  await mgrS.shot("context-menu");
  await row(page, T("Họp khách VNG")).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Ưu tiên: Trung bình", exact: true }).click();
  await expect.poll(async () => (await get(task.B!.id)).priority).toBe("medium");
});

test("Gantt: menu chuột phải nối phụ thuộc thay cho kéo", async () => {
  const page = mgrS.page;
  await page.goto(url("gantt"));
  await page.locator(`[data-testid="gantt-bar"][data-task-id="${task.A!.id}"]`).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Nối phụ thuộc với…" }).click();
  await page.getByTestId("dep-pick").filter({ hasText: T("Soạn hợp đồng") }).click();
  await expect(page.getByTestId("gantt-link")).toHaveCount(1);
});

test("Xử lý Inbox: từng việc một, Alt+1 đặt ưu tiên, chọn hạn và list thì việc rời Inbox", async () => {
  const page = mgrS.page;
  await page.goto("/workhub?v=inbox");
  await page.getByTestId("inbox-process-btn").click();
  const name = page.getByTestId("inbox-process-name");
  await expect(name).toContainText("Việc thô");
  const first = (await name.textContent())!;
  await page.keyboard.press("Alt+Digit1");
  await expect(page.getByTestId("inbox-process")).toContainText("Ưu tiên cao");
  await page.getByRole("button", { name: "Ngày mai" }).click();
  await chooseOption(page.getByLabel("List của việc"), { label: T("Demo lọc") });
  await expect(name).not.toHaveText(first);
  await page.getByTestId("inbox-process-skip").click();
  await expect(page.getByTestId("inbox-process-empty")).toBeVisible();
  await mgrS.shot("inbox-process");
});

test("tag nhiều tầng: #a/b/c khi nhập nhanh, cây ở thanh bên, lọc theo tag cha gồm con", async () => {
  const page = mgrS.page;
  await page.goto(url());
  await page.getByTestId("quick-add").getByLabel("Thêm việc").fill(`${T("Gặp ngân hàng")} #khách/ngân-hàng/kỳ-1`);
  await page.getByTestId("quick-add").getByRole("button", { name: "Thêm", exact: true }).click(); // the docked task pane has its own "Thêm" buttons
  await expect(row(page, T("Gặp ngân hàng"))).toBeVisible();
  const tree = page.getByTestId("side-tags");
  // V1-R1: the tags are flat chips with their full path (title), no nested tree: pick the parent chip by its path
  const parentTag = tree.locator('[data-testid="side-tag"][title="khách"]');
  await expect(parentTag).toBeVisible();
  await parentTag.click();
  await expect(page.getByTestId("screen-title")).toContainText("#khách");
  await expect(row(page, T("Gặp ngân hàng"))).toBeVisible();
  await mgrS.shot("tag-tree");
});

test("Bảng: chuột phải vào một dòng mở menu việc, mục Mở việc mở ngăn chi tiết", async () => {
  const page = mgrS.page;
  await page.goto(url("table"));
  const grid = page.getByTestId("grid");
  await expect(grid).toBeVisible();
  const box = (await grid.boundingBox())!;
  const rowH = Number(await grid.getAttribute("data-row-height"));
  const headH = Number(await grid.getAttribute("data-header-height"));
  const marker = Number(await grid.getAttribute("data-marker-width"));
  await page.mouse.click(box.x + marker + 60, box.y + headH + rowH * 1.5, { button: "right" });
  await expect(page.getByTestId("task-menu")).toBeVisible();
  await mgrS.shot("table-context-menu");
  await page.getByRole("menuitem", { name: "Mở việc" }).click();
  await expect(page.getByTestId("task-panel")).toBeVisible();
});

test("nhấn giữ cảm ứng mở menu việc ở Danh sách, Board, Ma trận, Gantt, Lịch", async () => {
  const page = mgrS.page;
  const hold = async (target: string) => {
    const loc = page.locator(target).first();
    await expect(loc).toBeVisible();
    await loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const t = new Touch({ identifier: 1, target: el, clientX: r.left + 20, clientY: r.top + r.height / 2 });
      el.dispatchEvent(new TouchEvent("touchstart", { touches: [t], targetTouches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
    });
    await expect(page.getByTestId("task-menu")).toBeVisible({ timeout: 3000 });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("task-menu")).toBeHidden();
  };
  for (const [view, sel] of [["list", '[data-testid="task-row"]'], ["board", '[data-testid="board-card"]'], ["matrix", '[data-testid="matrix-card"]'], ["gantt", '[data-testid="gantt-bar"]'], ["calendar", '[data-testid="cal-task"]']] as const) {
    await page.goto(url(view));
    await hold(sel);
  }
  // a short touch (a tap) opens nothing
  await page.goto(url("board"));
  await page.locator('[data-testid="board-card"]').first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const t = new Touch({ identifier: 2, target: el, clientX: r.left + 20, clientY: r.top + 10 });
    el.dispatchEvent(new TouchEvent("touchstart", { touches: [t], changedTouches: [t], bubbles: true }));
    el.dispatchEvent(new TouchEvent("touchend", { touches: [], changedTouches: [t], bubbles: true }));
  });
  await page.waitForTimeout(800);
  await expect(page.getByTestId("task-menu")).toBeHidden();
});

test("thả việc lên một tag ở thanh bên gắn tag cho việc; thả lên view đã lưu không nhận", async () => {
  const page = mgrS.page;
  await page.goto(url());
  const tag = page.getByTestId("side-tags").getByTestId("side-tag-row").filter({ hasText: "ngân-hàng" }).first();
  await expect(tag).toBeVisible();
  await row(page, T("Rà soát số liệu")).getByRole("button", { name: /^Mở việc/ }).dragTo(tag);
  await expect.poll(async () => JSON.stringify(await mgr.call("GET", `/workspace/tasks/${task.D!.id}`))).toContain("ngân-hàng");
});

test("375px: nút Chọn cho chọn nhiều, thanh sửa hàng loạt hiện", async () => {
  const page = mgrS.page;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(url());
  await page.getByTestId("select-toggle").click();
  await row(page, T("Báo giá FPT")).getByRole("button", { name: /^Mở việc/ }).click();
  await row(page, T("Rà soát số liệu")).getByRole("button", { name: /^Mở việc/ }).click();
  await expect(page.getByTestId("bulk-count")).toContainText("2 việc đã chọn");
  // One row: the count, Trạng thái, Ưu tiên, Thêm, and the way out; the rest sits in "Thêm" and the bar stays low enough not to cover the list.
  const bar = page.getByTestId("bulk-bar");
  await mgrS.shot("bulk-phone");
  const barBox = (await bar.boundingBox())!;
  expect(barBox.height, JSON.stringify(barBox)).toBeLessThan(64);
  expect(barBox.x + barBox.width, "thanh không tràn ngang").toBeLessThanOrEqual(375);
  await expect(page.getByTestId("bulk-more")).toBeVisible();
  await expect(page.getByTestId("bulk-tag")).toBeHidden();
  await page.getByTestId("bulk-more").click();
  await expect(page.getByRole("menuitem", { name: "Tag…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await mgrS.shot("bulk-phone");
  await page.setViewportSize({ width: 1280, height: 800 });
});
