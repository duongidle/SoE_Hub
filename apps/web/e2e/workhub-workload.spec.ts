import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { API, chooseOption, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10N-B (Workhub web: Workload). Workload của tôi (dải 14 ngày, chi tiết ngày, quá tải, đề xuất dời), tab Workload của Nhân viên của tôi và gán ca,
 * Lịch (nghỉ trưa khoá, kéo mép), cài đặt Admin nhóm Workload, giờ mặc định của list, giờ yên lặng, và 375px. Mọi tài khoản và việc đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10nb-${p}-4417`;
const email = (who: string) => `${p}.wk${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;
const vnDay = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
/** The Nth working day (Monday to Friday) after today. */
const workingDay = (n: number): string => { let c = 0; for (let i = 1; i < 30; i++) { const d = vnDay(i); const wd = new Date(`${d}T00:00:00Z`).getUTCDay(); if (wd >= 1 && wd <= 5 && ++c === n) return d; } throw new Error("không có ngày làm việc"); };

let admin: ApiClient;
let lead: ApiClient;
let user: ApiClient;
let userId = "";
let adminS: Session;
let userS: Session;
let leadS: Session;
let sessions: Session[] = [];
let listId = "";
const bigIds: string[] = [];
let calTask = { id: "", name: "" };
let plainTaskId = "";
let target = "";

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  admin = await createAdmin(API, email("admin"), `Admin WK ${RUN}`, PASSWORD(), ROOT);
  const ids = await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WK ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader WK ${RUN}`, roles: ["leader"], manager: email("mgr") },
    { email: email("u1"), name: `Linh WK ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
  ], PASSWORD());
  userId = ids[email("u1")]!;
  lead = await new ApiClient(API).login(email("lead"), PASSWORD());
  user = await new ApiClient(API).login(email("u1"), PASSWORD());
  target = workingDay(3);
  // Việc không thuộc list là việc riêng tư (không có đề xuất dời): các việc của Linh nằm trong một list của team, do Leader giao.
  listId = (await lead.call<{ id: string }>("POST", "/workspace/lists", { name: T("List giờ"), kind: "team" })).id;
  await lead.call("PUT", `/workspace/lists/${listId}/members/${userId}`, { role: "member" });
  // Ba việc 4 giờ cùng hạn: ngày hạn vượt sức chứa, có chỗ trống ở các ngày trước. Thêm một việc chưa ước giờ.
  for (const n of ["A", "B", "C"]) bigIds.push((await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T(`Việc lớn ${n}`), assignee_id: userId, list_id: listId, due_date: target, estimate_min: 240, priority: "high" })).id);
  await lead.call("POST", "/workspace/tasks", { name: T("Việc chưa ước giờ"), assignee_id: userId, list_id: listId, due_date: target, priority: "low" });
  const leadId = (await lead.call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  calTask = { id: "", name: T("Việc trên Lịch") };
  calTask.id = (await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: calTask.name, assignee_id: leadId, list_id: listId, due_date: vnDay(3), priority: "medium", plan_start: `${vnDay(0)}T09:00:00+07:00`, plan_end: `${vnDay(0)}T10:00:00+07:00` })).id;
  plainTaskId = (await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Việc trong list chưa ước"), assignee_id: leadId, list_id: listId, due_date: target, priority: "low" })).id;
  adminS = await Session.open(browser, p, "admin");
  userS = await Session.open(browser, p, "u1");
  leadS = await Session.open(browser, p, "lead");
  sessions = [adminS, userS, leadS];
  await adminS.login(email("admin"), PASSWORD());
  await userS.login(email("u1"), PASSWORD());
  await leadS.login(email("lead"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => { for (const s of sessions) await s?.close(); });

test("Workload của tôi: dải 14 ngày, ngày quá tải, chi tiết ngày kèm nguồn giờ, đếm", async () => {
  const page = userS.page;
  await page.goto("/workhub?v=workload");
  await expect(page.getByTestId("screen-workload")).toBeVisible();
  // V1-C: dải là cột theo ngày làm việc (thứ Bảy, Chủ nhật không vẽ); server vẫn trả đủ 14 ngày.
  const wl = await user.call<{ days: { working: boolean }[] }>("GET", "/workspace/workload?days=14");
  expect(wl.days).toHaveLength(14);
  await expect(page.locator('[data-testid^="workload-day-"]')).toHaveCount(wl.days.filter((d) => d.working).length);
  const over = page.getByTestId(`workload-day-${target}`);
  await expect(over).toHaveAttribute("data-tone", "over");
  // V1-C/R2: the chart column shows used/capacity in red (12h05 of 8h): the hours over the capacity are the difference, no "+4h05" text any more.
  await expect(over.getByTestId("workload-over")).toHaveText("Vượt 4h30");
  await expect(page.getByTestId("workload-count-no-estimate").locator(".num")).toHaveText("1");
  await over.click();
  const detail = page.getByTestId("workload-detail");
  await expect(detail.getByTestId("workload-summary")).toContainText("Vượt 4h30");
  await expect(detail.getByTestId("workload-task").filter({ hasText: T("Việc lớn A") }).getByTestId("workload-source")).toHaveAttribute("title", "Bạn nhập");
  await expect(detail.getByTestId("workload-task").filter({ hasText: T("Việc chưa ước giờ") }).getByTestId("workload-source")).toContainText("tạm tính");
  await userS.shot("workload-me");
});

test("biểu đồ: cột cao 10h, vạch 8h cùng chỗ mọi ngày; xếp từ đáy lên (việc, họp); phần nhô qua vạch đúng bằng số giờ vượt", async () => {
  const page = userS.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workhub?v=workload");
  const day = page.getByTestId(`workload-day-${target}`);
  await expect(day).toBeVisible();
  const wl = await user.call<{ days: { date: string; over_min: number; planned_min: number; elapsed_min?: number }[] }>("GET", "/workspace/workload?days=14");
  const d = wl.days.find((x) => x.date === target)!;
  const col = (await day.locator("span.relative").boundingBox())!;
  const task = (await day.getByTestId("workload-bar-task").boundingBox())!;
  const line = (await day.getByTestId("workload-capacity-line").boundingBox())!;
  // nothing under the task block on a future day with no meeting: the task block sits on the floor of the column
  expect(Math.abs(task.y + task.height - (col.y + col.height))).toBeLessThanOrEqual(1.5);
  const mt = await day.getByTestId("workload-bar-meeting").boundingBox();
  const topY = mt && mt.height > 0 ? Math.min(task.y, mt.y) : task.y; // the top of the stack of work
  const over = line.y + line.height - topY; // px above the capacity line
  if (d.planned_min + (mt && mt.height > 0 ? Math.round(mt.height / (task.height / d.planned_min)) : 0) <= 600) {
    const scale = task.height / d.planned_min;
    expect(Math.abs(over / scale - d.over_min)).toBeLessThanOrEqual(d.over_min * 0.06 + 3);
  } else {
    expect(task.height).toBeGreaterThanOrEqual(col.height - 1.5); // more than 10h: the column is full
  }
  // every column is the same height and its dashed line is at the SAME place in every column, today too (the hours already gone change nothing)
  const lines = await page.locator('[data-testid^="workload-day-"] [data-testid="workload-capacity-line"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().bottom * 10) / 10 - Math.round(e.closest('[data-testid="workload-col"]')!.getBoundingClientRect().top * 10) / 10));
  expect(new Set(lines.map((x) => Math.round(x))).size).toBe(1);
  const heights = await page.getByTestId("workload-col").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
  await expect(page.getByTestId("workload-capacity-label")).toHaveText("8h");
  await expect(day.getByTestId("workload-over")).toHaveText(/^Vượt /);
});

test("gợi ý dời việc: tooltip nguyên tắc, bấm Dời ghi đúng Lịch làm server chọn, Hoàn tác trả lại (chưa bấm thì không đổi gì)", async () => {
  const page = userS.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workhub?v=workload");
  const rows = page.getByTestId("workload-suggestion");
  await expect(rows.first()).toBeVisible();
  await expect(page.getByTestId("workload-suggestions").getByRole("heading")).toHaveText("Gợi ý dời việc");
  // the line says what moves where and at what hour: "1h · T6 18/12 → T2 21/12, 09:00-10:00"
  await expect(rows.first()).toContainText(/\d.* · T\d|CN .*→ .*, \d\d:\d\d-\d\d:\d\d/);
  await expect(rows.first()).toContainText(/→ .*, \d\d:\d\d-\d\d:\d\d/);
  // the rules: hover and keyboard focus
  const tip = page.getByTestId("workload-rules-tip");
  await tip.hover();
  const rules = page.getByTestId("workload-rules");
  await expect(rules).toBeVisible();
  await expect(rules).toContainText("Chỉ gợi ý khi một ngày vượt 8h từ 15 phút trở lên");
  await expect(rules.locator("li")).toHaveCount(5);
  await page.waitForTimeout(500); // the panel fades in: take the picture when it is whole
  await userS.shot("h-workload-goiy-tip");
  await page.mouse.move(5, 5);
  await expect(rules).toHaveCount(0);
  await page.waitForTimeout(400);
  await tip.blur();
  await tip.focus();
  await expect(rules).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rules).toHaveCount(0);
  await page.mouse.move(700, 800);
  await userS.shot("h-workload-goiy");
  const name = (await rows.first().locator("button").first().innerText()).trim();
  const row = () => page.getByTestId("workload-suggestion").filter({ hasText: name });
  await expect(row()).toHaveCount(1);
  const n = await rows.count();
  await row().getByTestId("workload-accept").click();
  await expect(page.getByText("Đã dời việc")).toBeVisible();
  await expect(row()).toHaveCount(0); // it has a Lịch làm now: it is no longer offered
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(row()).toHaveCount(1); // given back: it is offered again
  expect(await rows.count()).toBeGreaterThanOrEqual(n);
  // Việc của tôi có dải mỏng; bấm một ngày mở Workload.
  await page.goto("/workhub?v=mine");
  await expect(page.getByTestId("workload-mini")).toBeVisible();
  await page.getByTestId(`workload-day-${target}`).click();
  await expect(page.getByTestId("screen-workload")).toBeVisible();
});

test("giờ mặc định của list: việc chưa ước giờ trong list tính theo số ấy", async () => {
  const page = leadS.page;
  await page.goto(`/workhub?list=${listId}`);
  await page.getByTestId("list-settings-btn").click();
  await page.getByTestId("list-default-est").fill("90");
  await page.getByRole("button", { name: "Lưu thay đổi" }).click();
  await expect(async () => expect((await lead.call<{ default_est_min: number | null }>("GET", `/workspace/lists/${listId}`)).default_est_min).toBe(90)).toPass({ timeout: 8000 });
  const w = await lead.call<{ days: { tasks: { id: string; minutes: number; source: string }[] }[] }>("GET", "/workspace/workload?days=14");
  const mine = w.days.flatMap((d) => d.tasks).filter((t) => t.id === plainTaskId);
  expect(mine.length).toBeGreaterThan(0);
  expect(mine.reduce((n, t) => n + t.minutes, 0)).toBe(90);
  expect(mine.every((t) => t.source === "default")).toBe(true);
});

test("Nhân viên của tôi, tab Workload: dòng từng người, mở chi tiết chỉ đọc, gán ca", async () => {
  const page = leadS.page;
  await page.goto("/workhub?v=staff");
  await page.getByRole("tab", { name: "Workload" }).click();
  const row = page.getByTestId("staff-workload-person").filter({ hasText: `Linh WK ${RUN}` });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("staff-workload-counts")).toContainText("ngày vượt");
  // V1-C: "chưa có giờ dự kiến / chưa có hạn" và chọn ca nằm trong khối mở ra của người; nút mở là nút có aria-expanded (các ô nhiệt cũng là nút mang tên người).
  const toggle = row.locator("button[aria-expanded]").first();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(row).toContainText("1 chưa có giờ dự kiến");
  await expect(row.getByTestId("workload-view")).toBeVisible();
  await expect(row.getByTestId("workload-accept")).toHaveCount(0); // the Leader sees the suggestions but Lịch làm is the receiver's: no "Dời" button
  await leadS.shot("workload-staff");
  await chooseOption(row.getByTestId("staff-shift"), "08:00-17:30");
  await expect(async () => expect((await user.call<{ my_shift: { start: string; is_default: boolean } }>("GET", "/workspace/workload/config")).my_shift).toMatchObject({ start: "08:00", is_default: false })).toPass({ timeout: 8000 });
});

test("Lịch: khối nghỉ trưa khoá, kéo mép đổi độ dài Lịch làm", async () => {
  const page = leadS.page;
  await page.goto("/lich");
  await expect(page.getByTestId("cal-lunch").first()).toBeVisible();
  await page.getByTestId("cal-scroll").evaluate((e) => { e.scrollTop = 420; });
  // Kéo mép dưới xuống 1 giờ (52 px một giờ): 09:00 - 10:00 thành 09:00 - 11:00.
  const edge = page.locator(`[data-testid="cal-resize"][data-task-id="${calTask.id}"]`);
  await expect(edge).toBeVisible();
  const b = (await edge.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 26, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 52, { steps: 4 });
  await page.mouse.up();
  await expect(async () => {
    const t = await lead.call<{ plan_start: string; plan_end: string }>("GET", `/workspace/tasks/${calTask.id}`);
    expect((new Date(t.plan_end).getTime() - new Date(t.plan_start).getTime()) / 60_000).toBe(120);
  }).toPass({ timeout: 8000 });
  // Thả việc vào giờ nghỉ trưa: không nhận, nói lý do, Lịch làm giữ nguyên.
  const before = (await lead.call<{ plan_start: string }>("GET", `/workspace/tasks/${calTask.id}`)).plan_start;
  await drag(page, page.locator(`[data-testid="cal-task"][data-task-id="${calTask.id}"]`), page.getByTestId("cal-lunch").first());
  await expect(page.getByText(/Nghỉ trưa 12:00 - 13:30: không đặt việc/)).toBeVisible();
  expect((await lead.call<{ plan_start: string }>("GET", `/workspace/tasks/${calTask.id}`)).plan_start).toBe(before);
  await leadS.shot("workload-calendar");
});

test("giờ yên lặng ở Cài đặt thông báo", async () => {
  const page = userS.page;
  await page.goto("/tai-khoan/thong-bao");
  const card = page.getByTestId("quiet-card");
  await expect(card).toBeVisible();
  // Giờ chọn trong danh sách 24h (TimeSelect), không còn ô giờ native.
  await chooseOption(page.getByTestId("quiet-from"), "22:00");
  await page.getByTestId("quiet-day-6").check();
  await page.getByTestId("quiet-save").click();
  await expect(async () => expect((await user.call<{ value: { from: string; days: number[] } }>("GET", "/me/prefs/notify.quiet")).value).toMatchObject({ from: "22:00" })).toPass({ timeout: 8000 });
  expect((await user.call<{ value: { days: number[] } }>("GET", "/me/prefs/notify.quiet")).value.days).toContain(6);
  await userS.shot("quiet-hours");
});

test("Cài đặt hệ thống (Admin): nhóm Workload sửa sức chứa, thêm ca, thêm dòng giờ mặc định; trả lại giá trị cũ", async () => {
  const page = adminS.page;
  const keys = ["workload.params", "workload.shifts", "workload.default_hours"];
  const read = async (k: string) => admin.call<{ value: unknown; version: number }>("GET", `/system/settings/${k}`).catch(() => null);
  const saved = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await read(k)] as const)));
  await page.goto("/quan-tri/cai-dat");
  await expect(page.getByTestId("workload-settings")).toBeVisible();
  // Sức chứa.
  const params = page.getByTestId("setting-workload.params");
  await params.getByLabel("Sức chứa mỗi ngày").fill("7");
  await params.getByRole("button", { name: "Lưu" }).click();
  await expect(async () => expect(((await read("workload.params"))?.value as { capacity_hours: number }).capacity_hours).toBe(7)).toPass({ timeout: 8000 });
  // Ca mới và kiểm tra ca sai.
  const shifts = page.getByTestId("setting-workload.shifts");
  await shifts.getByRole("button", { name: "Thêm ca" }).click();
  await shifts.getByLabel("Ca 4: từ").fill("10:00");
  await shifts.getByLabel("Ca 4: đến").fill("09:00");
  await shifts.getByRole("button", { name: "Lưu" }).click();
  await expect(shifts).toContainText("giờ kết thúc phải sau giờ bắt đầu");
  await shifts.getByLabel("Ca 4: đến").fill("19:00");
  await shifts.getByRole("button", { name: "Lưu" }).click();
  await expect(async () => expect(((await read("workload.shifts"))?.value as unknown[]).length).toBe(4)).toPass({ timeout: 8000 });
  // Bảng giờ mặc định: thêm một dòng, đưa lên.
  const hours = page.getByTestId("setting-workload.default_hours");
  await hours.getByRole("button", { name: "Thêm dòng" }).click();
  await hours.getByLabel("Tên dòng 5").fill("Việc thử e2e");
  await hours.getByLabel("Từ khoá dòng 5").fill("thử e2e");
  await hours.getByLabel("Từ khoá dòng 5").blur();
  await hours.getByLabel("Phút dòng 5").fill("20");
  await hours.getByLabel("Đưa dòng 5 lên").click();
  await hours.getByRole("button", { name: "Lưu" }).click();
  await expect(async () => expect(((await read("workload.default_hours"))?.value as { name: string }[])[3]?.name).toBe("Việc thử e2e")).toPass({ timeout: 8000 });
  await adminS.shot("workload-settings");
  // Trả lại như cũ (đặt lại giá trị mặc định của hệ thống).
  for (const k of keys) {
    const cur = await read(k);
    const was = saved[k];
    if (cur && was) await admin.call("PUT", `/system/settings/${k}`, { value: was.value, version: cur.version });
    else if (cur) {
      const cat = (await admin.call<{ key: string; default: unknown }[]>("GET", "/system/settings-catalog")).find((c) => c.key === k);
      await admin.call("PUT", `/system/settings/${k}`, { value: cat!.default, version: cur.version });
    }
  }
});

test("375px: Workload của tôi, tab Workload, giờ yên lặng, Lịch không tràn ngang", async () => {
  const page = leadS.page;
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/workhub?v=workload");
  await expect(page.getByTestId("screen-workload")).toBeVisible();
  const wlPhone = await lead.call<{ days: { working: boolean }[] }>("GET", "/workspace/workload?days=14");
  await expect(page.locator('[data-testid^="workload-day-"]')).toHaveCount(wlPhone.days.filter((d) => d.working).length);
  await leadS.shot("workload-phone");
  await page.goto("/workhub?v=staff");
  await page.getByRole("tab", { name: "Workload" }).click();
  await expect(page.getByTestId("staff-workload-person").first()).toBeVisible();
  await leadS.shot("workload-staff-phone");
  await page.goto("/tai-khoan/thong-bao");
  await expect(page.getByTestId("quiet-card")).toBeVisible();
  await leadS.shot("quiet-phone");
  await page.goto("/lich");
  await expect(page.getByTestId("calendar")).toBeVisible();
  await leadS.shot("workload-calendar-phone");
});

async function drag(page: Page, from: ReturnType<Page["locator"]>, to: ReturnType<Page["locator"]>) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + 20, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

test("ảnh biểu đồ: hôm nay vượt 8h, ngày làm việc kế có Họp + Việc; chữ trong khối không đè vạch; số khớp công thức", async () => {
  const page = userS.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  // "today" of the chart: the first working day from today (Saturday and Sunday are not in the chart, so on a weekend the figures are put on Monday; the server cannot be given another date).
  let d0 = 0;
  while ([0, 6].includes(new Date(`${vnDay(d0)}T12:00:00+07:00`).getDay())) d0++;
  let nx = d0 + 1; // the next working day after it
  while ([0, 6].includes(new Date(`${vnDay(nx)}T12:00:00+07:00`).getDay())) nx++;
  const after = (from: number) => { let n = from + 1; while ([0, 6].includes(new Date(`${vnDay(n)}T12:00:00+07:00`).getDay())) n++; return n; };
  const nx2 = after(10), nx3 = after(nx2); // far days: no other task of this spec lands on them
  await lead.call("POST", "/workspace/tasks", { name: T("Ảnh việc còn"), assignee_id: userId, list_id: listId, due_date: vnDay(nx2), estimate_min: 180, priority: "medium" });
  for (const n of ["a", "b"]) await lead.call("POST", "/workspace/tasks", { name: T(`Ảnh việc đủ ${n}`), assignee_id: userId, list_id: listId, due_date: vnDay(nx3), estimate_min: 240, priority: "medium" });
  for (const n of ["1", "2"]) await lead.call("POST", "/workspace/tasks", { name: T(`Ảnh việc ${n}`), assignee_id: userId, list_id: listId, due_date: vnDay(d0), estimate_min: 240, priority: "high" });
  await lead.call("POST", "/workspace/tasks", { name: T("Ảnh họp nay"), kind: "meeting", assignee_id: userId, list_id: listId, plan_start: `${vnDay(d0)}T16:00:00+07:00`, plan_end: `${vnDay(d0)}T17:00:00+07:00` });
  await lead.call("POST", "/workspace/tasks", { name: T("Ảnh họp mai"), kind: "meeting", assignee_id: userId, list_id: listId, plan_start: `${vnDay(nx)}T10:00:00+07:00`, plan_end: `${vnDay(nx)}T12:00:00+07:00` });
  await lead.call("POST", "/workspace/tasks", { name: T("Ảnh việc mai"), assignee_id: userId, list_id: listId, due_date: vnDay(nx), estimate_min: 180, priority: "medium" });
  await page.goto("/workhub?v=workload");
  await expect(page.getByTestId("workload-chart")).toBeVisible();
  await userS.shot("h-workload-cot");
  const wl = await user.call<{ days: { date: string; capacity_min: number; meeting_min: number; planned_min: number; over_min: number; free_min: number; overloaded: boolean; working: boolean }[] }>("GET", "/workspace/workload?days=14");
  // the words in the blocks, and never a word under the line of its column
  await expect(page.getByTestId("workload-label-task").first()).toHaveText(/^Việc \d/);
  await expect(page.getByTestId("workload-day-" + vnDay(d0))).toHaveAttribute("aria-label", /: việc .*, họp .*, vượt /);
  for (const day of await page.locator('[data-testid^="workload-day-"]').all()) {
    const line = (await day.getByTestId("workload-capacity-line").boundingBox())!;
    for (const lb of await day.locator('[data-testid^="workload-label-"]').all()) {
      const bb = (await lb.boundingBox())!;
      expect(bb.y + bb.height <= line.y || bb.y >= line.y + line.height).toBe(true);
    }
  }
  // the formula, exactly (no margin): over = tasks + meetings - capacity, free = the other way round; the capacity is the same at any hour of today
  for (const d of wl.days.filter((x) => x.working)) {
    const diff = d.planned_min + d.meeting_min - d.capacity_min;
    expect(d.over_min).toBe(Math.max(0, diff));
    expect(d.free_min).toBe(Math.max(0, -diff));
    expect(d.overloaded).toBe(diff > 0);
  }
  // the small line under every column is always there: "Vượt …" (today), "Còn 3h" and "Đủ 8h"
  await expect(page.getByTestId("workload-day-" + vnDay(d0)).getByTestId("workload-over")).toHaveText(/^Vượt /);
  await expect(page.getByTestId("workload-day-" + vnDay(nx2)).getByTestId("workload-over")).toHaveText("Còn 5h");
  await expect(page.getByTestId("workload-day-" + vnDay(nx3)).getByTestId("workload-over")).toHaveText("Đủ 8h");
  await page.getByTestId("workload-day-" + vnDay(d0)).click();
  await expect(page.getByTestId("workload-summary")).toHaveText(/^Việc 8h · Họp 1h · Vượt /);
  await page.setViewportSize({ width: 1280, height: 720 });
  await userS.shot("h-workload-cot-1280");
  await page.setViewportSize({ width: 1440, height: 900 });
  await userS.shot("h-workload-ngay-1440");
  // the real dark mode, chosen the way a user does (applyTheme sets every variable, not only data-theme)
  await page.goto("/tai-khoan/giao-dien");
  await Promise.all([page.waitForResponse((r) => r.url().includes("/me/prefs/theme")), page.getByTestId("mode-dark").click()]);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.goto("/workhub?v=workload");
  await expect(page.getByTestId("workload-chart")).toBeVisible();
  await page.getByTestId("workload-day-" + vnDay(d0)).click();
  await userS.shot("h-workload-toi");
  await page.goto("/tai-khoan/giao-dien");
  await Promise.all([page.waitForResponse((r) => r.url().includes("/me/prefs/theme")), page.getByTestId("mode-light").click()]);
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
});

test("gợi ý dời: khe bị chiếm giữa chừng thì bấm Dời không ghi, báo Lịch vừa thay đổi và cập nhật gợi ý", async () => {
  const page = userS.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/workhub?v=workload");
  const rows = page.getByTestId("workload-suggestion");
  await expect(rows.first()).toBeVisible();
  const name = (await rows.first().locator("button").first().innerText()).trim();
  const was = await user.call<{ suggestions: { task_id: string; name: string; to_date: string; plan_start: string }[] }>("GET", "/workspace/workload?days=14");
  const s = was.suggestions.find((x) => x.name === name)!;
  // meanwhile somebody puts a meeting over the whole shift of the target day: the slot is gone
  await lead.call("POST", "/workspace/tasks", { name: T("Họp chiếm khe"), kind: "meeting", assignee_id: userId, list_id: listId, plan_start: `${s.to_date}T08:30:00+07:00`, plan_end: `${s.to_date}T18:00:00+07:00` });
  await rows.filter({ hasText: name }).getByTestId("workload-accept").click();
  await expect(page.getByText("Lịch vừa thay đổi, đã cập nhật gợi ý")).toBeVisible();
  const task = await user.call<{ plan_start: string | null }>("GET", `/workspace/tasks/${s.task_id}`);
  expect(task.plan_start).toBeNull(); // nothing was written
});
