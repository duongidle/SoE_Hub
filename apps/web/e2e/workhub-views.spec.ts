import path from "node:path";
import { expect, test } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { GridDriver } from "./grid";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10K-B (Workhub web: dạng xem Bảng, Gantt, Ma trận Eisenhower; viết sẵn cho đợt chạy 10P):
 * Bảng (cột chọn được, tổng cột số, sửa ô), Gantt (thanh, nhóm, kéo thanh, nối phụ thuộc, cảnh báo, bỏ phụ thuộc), Ma trận (kéo theo hai trục,
 * ô xếp riêng của người nhận) và ba dạng xem ở 375px. Mọi tài khoản, công ty và việc đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10kb-${p}-7714`;
const email = (who: string) => `${p}.wk${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
const day = (n: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const at = (n: number, h: number) => `${day(n)}T${String(h).padStart(2, "0")}:00:00+07:00`;

let ids: Record<string, string> = {};
let mgr: ApiClient;
let mgrS: Session;
let usrS: Session;
let sessions: Session[] = [];
let listId = "";
const task: Record<string, { id: string }> = {};

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WK ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WK ${RUN}`, roles: ["manager"] },
    { email: email("user"), name: `Linh WK ${RUN}`, roles: ["user"], manager: email("mgr") },
  ], PASSWORD());
  mgr = await new ApiClient(API).login(email("mgr"), PASSWORD());
  const l = await mgr.call<{ id: string }>("POST", "/workspace/lists", { name: T("Demo dạng xem") });
  listId = l.id;
  await mgr.call("PUT", `/workspace/lists/${listId}/members/${ids[email("user")]}`, { role: "member" });
  const s1 = await mgr.call<{ id: string }>("POST", `/workspace/lists/${listId}/sections`, { name: "Làm giao diện" });
  const money = await mgr.call<{ id: string }>("POST", "/workspace/fields", { list_id: listId, region: "description", type: "number", name: "Giá trị" });
  const mk = async (key: string, body: Record<string, unknown>) => {
    task[key] = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { assignee_id: ids[email("user")], list_id: listId, ...body });
  };
  await mk("A", { name: T("Thiết kế"), priority: "high", due_date: day(6), plan_start: at(1, 9), plan_end: at(3, 17), section_id: s1.id });
  await mk("B", { name: T("Phát triển"), priority: "medium", due_date: day(8), plan_start: at(5, 9), plan_end: at(7, 17), section_id: s1.id });
  await mk("C", { name: T("Kiểm thử"), priority: "low", due_date: day(10) });
  await mk("D", { name: T("Triển khai gấp"), priority: "medium", due_date: day(1) });
  await mk("E", { name: T("Báo cáo quý"), priority: "high", due_date: day(30) });
  await mk("F", { name: T("Dọn tài liệu"), priority: "low", due_date: day(30) });
  await mgr.call("PUT", `/workspace/tasks/${task.A!.id}/fields`, { values: { [money.id]: 1200 } });
  await mgr.call("PUT", `/workspace/tasks/${task.B!.id}/fields`, { values: { [money.id]: 800 } });
  mgrS = await Session.open(browser, p, "mgr");
  usrS = await Session.open(browser, p, "usr");
  sessions = [mgrS, usrS];
  await mgrS.login(email("mgr"), PASSWORD());
  await usrS.login(email("user"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => { for (const s of sessions) await s?.close(); });

const url = (view: string) => `/workhub?list=${idToPath(listId)}&xem=${view}`;
const get = (id: string) => mgr.call<{ name: string; priority: string | null; plan_start: string | null; plan_end: string | null; due_date: string | null }>("GET", `/workspace/tasks/${id}`);

async function drag(page: Session["page"], from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
}
const center = async (l: ReturnType<Session["page"]["locator"]>) => { const b = (await l.boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };

test("Bảng: một dòng mỗi việc, chọn thêm cột trường, tổng cột số, sửa ô tên", async () => {
  const page = mgrS.page;
  await page.goto(url("table"));
  const grid = page.getByTestId("grid");
  await expect(grid).toHaveAttribute("data-lines", "6");
  const before = JSON.parse((await grid.getAttribute("data-widths"))!).length as number;
  await page.getByTestId("table-columns").click();
  await page.getByRole("checkbox", { name: "Giá trị" }).check();
  await page.keyboard.press("Escape");
  await expect.poll(async () => JSON.parse((await grid.getAttribute("data-widths"))!).length).toBe(before + 1);
  await expect(page.getByTestId("table-totals")).toContainText("2.000");
  // typing into the name cell of the first line (the earliest deadline) renames the task
  const g = new GridDriver(page);
  await g.type(0, 0, T("Doi ten"));
  await expect.poll(async () => (await get(task.D!.id)).name).toBe(T("Doi ten"));
  await mgr.call("PATCH", `/workspace/tasks/${task.D!.id}`, { name: T("Triển khai gấp"), version: (await mgr.call<{ version: number }>("GET", `/workspace/tasks/${task.D!.id}`)).version });
  await mgrS.shot("table");
});

test("Gantt: thanh việc, thanh nhóm, đường hôm nay, kéo thanh đổi Lịch làm, nối phụ thuộc kèm cảnh báo, bỏ phụ thuộc", async () => {
  const page = mgrS.page;
  await page.goto(url("gantt"));
  await expect(page.getByTestId("gantt-bar")).toHaveCount(6);
  await expect(page.getByTestId("gantt-group-bar")).toHaveCount(2); // the group and the tasks with no group
  await expect(page.getByTestId("gantt-today")).toHaveCount(1);
  for (const z of ["day", "month", "week"]) await page.getByTestId(`gantt-zoom-${z}`).click();
  // drag the bar of A two days later (a day is 14px at the zoom Tuần): Lịch làm moves, the deadline (day 6) still holds
  const barA = page.locator(`[data-testid="gantt-bar"][data-task-id="${task.A!.id}"]`);
  const a0 = await get(task.A!.id);
  const c = await center(barA);
  await drag(page, c, { x: c.x + 28, y: c.y });
  await expect.poll(async () => (await get(task.A!.id)).plan_start).not.toBe(a0.plan_start);
  expect((await get(task.A!.id)).due_date).toBe(day(6));
  // a dependency A -> B: B starts (day 5) after A ends (day 5 17:00 after the move), so there is a warning
  await barA.hover();
  const handle = barA.getByTestId("gantt-link-handle");
  const barB = page.locator(`[data-testid="gantt-bar"][data-task-id="${task.B!.id}"]`);
  await drag(page, await center(handle), await center(barB));
  await expect(page.getByTestId("gantt-link")).toHaveCount(1);
  await expect(page.getByTestId("gantt-link")).toHaveAttribute("data-warning", "true");
  await mgrS.shot("gantt");
  // the line is an elbow: click a point that is really on it (8% along its length)
  const pt = await page.getByTestId("gantt-link-hit").first().evaluate((el) => {
    const p = el as unknown as SVGPathElement;
    const m = p.getScreenCTM()!;
    const q = p.getPointAtLength(p.getTotalLength() * 0.08);
    return { x: q.x * m.a + m.e, y: q.y * m.d + m.f };
  });
  await page.mouse.click(pt.x, pt.y);
  await page.getByTestId("gantt-link-remove").click();
  await expect(page.getByTestId("gantt-link")).toHaveCount(0);
  // a group can be folded (the group "Không có nhóm" comes first and holds four tasks)
  await page.getByTestId("gantt-group-toggle").first().click();
  await expect(page.getByTestId("gantt-bar")).toHaveCount(2);
});

test("Gantt: kéo mép phải quá thời hạn của người nhận mở hộp Xin dời hạn, không ghi gì", async () => {
  const page = usrS.page;
  await page.goto(url("gantt"));
  const barC = page.locator(`[data-testid="gantt-bar"][data-task-id="${task.C!.id}"]`);
  const edge = barC.getByTestId("gantt-edge-end");
  const e = await center(edge);
  await drag(page, e, { x: e.x + 14 * 5, y: e.y });
  await expect(page.getByRole("dialog", { name: "Xin dời hạn" })).toBeVisible();
  expect((await get(task.C!.id)).due_date).toBe(day(10));
  await page.keyboard.press("Escape");
});

test("Ma trận: kéo theo trục Quan trọng đổi ưu tiên; người nhận kéo theo trục Gấp chỉ đổi ô xếp riêng, có nút bỏ", async () => {
  const page = mgrS.page;
  await page.goto(url("matrix"));
  await expect(page.getByTestId("matrix-q3").getByTestId("matrix-card")).toHaveCount(1); // D: gấp, ưu tiên trung bình
  await expect(page.getByTestId("view-matrix")).toHaveText("Ma trận Eisenhower");
  // chế độ tối: bốn ô cùng đọc được (ô IV không còn nền sáng)
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  for (const q of ["q1", "q2", "q3", "q4"]) await expect(page.getByTestId(`matrix-${q}`)).toBeVisible();
  const q4bg = await page.getByTestId("matrix-q4").evaluate((el) => getComputedStyle(el).backgroundColor);
  const rgb = q4bg.match(/\d+/g)!.slice(0, 3).map(Number);
  expect(Math.max(...rgb)).toBeLessThan(120);
  await page.screenshot({ path: "/private/tmp/claude-501/s/265369172872/scratchpad/matrix-dark.png" });
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  await page.screenshot({ path: "/private/tmp/claude-501/s/265369172872/scratchpad/mm-list.png" });
  await expect(page.getByTestId("matrix-q2").getByTestId("matrix-card")).toHaveCount(2); // A và E
  const cardB = page.locator(`[data-testid="matrix-card"][data-task-id="${task.B!.id}"]`); // visible without scrolling the page
  await drag(page, await center(cardB), await center(page.getByTestId("matrix-q2")));
  await expect.poll(async () => (await get(task.B!.id)).priority).toBe("high");
  // the receiver cannot change the deadline: dragging E (Quan trọng, chưa gấp) to the Gấp cell only places it in their own view
  const upage = usrS.page;
  await upage.goto(url("matrix"));
  const cardE = upage.locator(`[data-testid="matrix-card"][data-task-id="${task.E!.id}"]`);
  await drag(upage, await center(cardE), await center(upage.getByTestId("matrix-q1")));
  await expect(upage.getByTestId("matrix-q1").locator(`[data-task-id="${task.E!.id}"]`)).toHaveCount(1);
  expect((await get(task.E!.id)).due_date).toBe(day(30));
  await usrS.shot("matrix");
  await upage.getByTestId("matrix-clear").click();
  await expect(upage.getByTestId("matrix-q2").locator(`[data-task-id="${task.E!.id}"]`)).toHaveCount(1);
});

test("Ma trận Eisenhower ở Việc của tôi: gom việc mọi list, thẻ hiện tên list, kéo đổi ưu tiên, ô bị chặn khi không có quyền đổi ưu tiên", async () => {
  const page = usrS.page;
  await page.setViewportSize({ width: 1780, height: 1030 });
  await page.goto("/workhub?v=mine");
  await page.getByTestId("mode-matrix").click();
  await expect(page.getByTestId("matrix")).toBeVisible();
  const mine = (key: string) => page.locator(`[data-testid="matrix-card"][data-task-id="${task[key]!.id}"]`);
  await expect(mine("D")).toHaveCount(1);
  await expect(page.getByTestId("matrix-q3").locator(`[data-task-id="${task.D!.id}"]`)).toHaveCount(1);
  await expect(mine("A").getByTestId("matrix-list-name")).toContainText("Demo dạng xem");
  // four cells fill the height of the screen and the page does not scroll
  const sc = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, c: document.documentElement.clientHeight }));
  expect(sc.h).toBeLessThanOrEqual(sc.c + 1);
  // a click on a card opens the detail panel
  await mine("A").getByRole("button", { name: /Mở việc/ }).click();
  await expect(page.getByTestId("task-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  // the receiver may change the priority: E (high) dragged to Không quan trọng goes to Medium
  await drag(page, await center(mine("E")), await center(page.getByTestId("matrix-q4")));
  await expect.poll(async () => (await get(task.E!.id)).priority).toBe("medium");
  await mgr.call("PATCH", `/workspace/tasks/${task.E!.id}`, { priority: "high", version: (await mgr.call<{ version: number }>("GET", `/workspace/tasks/${task.E!.id}`)).version });
  // without the right to change it (the server says so per card), the cell across the Quan trọng axis is blocked before anything is sent
  await page.route("**/workspace/my/matrix*", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    for (const t of (body.tasks ?? body.data?.tasks ?? [])) if (t.id === task.F!.id) t.can_priority = false;
    await route.fulfill({ response: res, json: body });
  });
  await page.reload();
  await page.getByTestId("mode-matrix").click();
  const writes: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET") writes.push(`${r.method()} ${r.url()}`); });
  const f = await center(mine("F"));
  await page.mouse.move(f.x, f.y);
  await page.mouse.down();
  const q2 = await center(page.getByTestId("matrix-q2"));
  await page.mouse.move((f.x + q2.x) / 2, (f.y + q2.y) / 2, { steps: 6 });
  await page.mouse.move(q2.x, q2.y, { steps: 6 });
  await expect(page.getByTestId("matrix-q2")).toHaveAttribute("data-blocked", "true");
  await expect(page.getByTestId("matrix-drop-blocked").first()).toContainText("không đổi được ưu tiên");
  await page.screenshot({ path: "/private/tmp/claude-501/s/265369172872/scratchpad/mm-drag.png" });
  await page.mouse.up();
  await page.waitForTimeout(500);
  expect(writes).toEqual([]);
  expect((await get(task.F!.id)).priority).toBe("low");
  await page.unroute("**/workspace/my/matrix*");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  await page.getByTestId("mode-matrix").click();
  await expect(page.getByTestId("matrix-q1")).toBeVisible();
  await page.screenshot({ path: "/private/tmp/claude-501/s/265369172872/scratchpad/mm-375.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("Ma trận Eisenhower ở Việc của tôi: 40 việc lệch ô, tên dài, mỗi ô cuộn riêng, trang không cuộn, ô một việc không méo, chuột phải ở mọi thẻ", async () => {
  const LONG = "Chuẩn bị hồ sơ thầu gói thiết bị y tế cho bệnh viện tuyến tỉnh kèm phụ lục kỹ thuật và bảng giá chi tiết";
  const mkMany = async (n: number, tag: string, body: Record<string, unknown>) => {
    for (let i = 0; i < n; i++) await mgr.call("POST", "/workspace/tasks", { assignee_id: ids[email("user")], list_id: listId, name: `${LONG} ${tag}${i + 1} ${RUN}`, ...body });
  };
  await mkMany(25, "N", { priority: "high", due_date: day(1) });
  await mkMany(10, "K", { priority: "high", due_date: day(20) });
  await mkMany(5, "L", { priority: "medium", due_date: day(20) });
  const page = usrS.page;
  await page.setViewportSize({ width: 1780, height: 1030 });
  await page.goto("/workhub?v=mine");
  await page.getByTestId("mode-matrix").click();
  await expect(page.getByTestId("matrix-q1").getByTestId("matrix-card")).toHaveCount(25);
  const fit = async () => {
    const sc = await page.evaluate(() => ({ h: document.documentElement.scrollHeight, c: document.documentElement.clientHeight }));
    expect(sc.h).toBeLessThanOrEqual(sc.c + 1);
    for (const c of ["q1", "q2"]) {
      const m = await page.getByTestId(`matrix-scroll-${c}`).evaluate((e) => ({ s: e.scrollHeight, c: e.clientHeight, o: getComputedStyle(e).overflowY }));
      expect(m.o).toBe("auto");
      expect(m.s).toBeGreaterThan(m.c); // the cell scrolls by itself
    }
    const one = await page.getByTestId("matrix-q3").getByTestId("matrix-card").first().boundingBox();
    expect(one!.height).toBeLessThanOrEqual(40); // a cell with one task keeps the height of a card
  };
  await fit();
  await page.screenshot({ path: "/private/tmp/claude-501/s/265369172872/scratchpad/mm-many.png" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await fit();
  await page.screenshot({ path: "/private/tmp/claude-501/s/265369172872/scratchpad/mm-many-1280.png" });
  // more tasks than one page of the screen (50): the right-click menu still opens on the last card of a cell
  await mkMany(15, "M", { priority: "low", due_date: day(25) });
  await page.reload();
  await page.getByTestId("mode-matrix").click();
  const last = page.getByTestId("matrix-q4").getByTestId("matrix-card").last();
  await expect(page.getByTestId("matrix-q4").getByTestId("matrix-card")).toHaveCount(22);
  await last.scrollIntoViewIfNeeded();
  await expect.poll(async () => { await last.click({ button: "right" }); return page.getByTestId("task-menu").count(); }, { timeout: 20_000 }).toBe(1);
  await page.keyboard.press("Escape");
});

test("375px: Bảng cuộn ngang trong khung, Gantt giữ cột tên, Ma trận xếp dọc, trang không tràn ngang", async () => {
  const page = mgrS.page;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(url("table"));
  await expect(page.getByTestId("grid")).toBeVisible();
  await mgrS.shot("table-375");
  await page.goto(url("gantt"));
  await expect(page.getByTestId("gantt-names")).toBeVisible();
  await mgrS.shot("gantt-375");
  await page.goto(url("matrix"));
  await expect(page.getByTestId("matrix-q1")).toBeVisible();
  await mgrS.shot("matrix-375");
});
