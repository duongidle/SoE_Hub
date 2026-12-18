import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople } from "./seed";

/**
 * Stage 10U-B1 (menu Lịch). There is no Google in the test stack, so the commands of the Lịch (`/calendar/*`) and the state of the link are answered by the browser
 * (`page.route`): what is checked is the screens and the calls they make (path and body). The accounts are made up.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10u-${p}-4417`;
const email = (who: string) => `${p}.cal${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let leadS: Session;

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
const at = (h: string, day = today) => `${day}T${h}:00+07:00`;
const CALS = [
  { id: "primary", summary: "Lịch của tôi", primary: true, color: "#4285f4", selected: true },
  { id: "team", summary: "Lịch cả nhóm", primary: false, color: "#0b8043", selected: true },
];
const ITEMS = [
  { id: null, calendar_id: "primary", event_id: "ev1", title: "Giao ban đầu ngày", start: at("09:00"), end: at("10:00"), all_day: false, busy: true, source: "cache" },
  { id: null, calendar_id: "team", event_id: "ev2_20261218T070000Z", title: "Họp nhóm hằng tuần", start: at("14:00"), end: at("15:30"), all_day: false, busy: true, source: "cache" },
  { id: null, calendar_id: "primary", event_id: "ev3", title: "Nghỉ phép", start: `${today}T00:00:00+07:00`, end: `${new Date(Date.parse(`${today}T00:00:00+07:00`) + 86_400_000).toISOString()}`, all_day: true, busy: false, source: "cache" },
];
const DETAIL = (id: string, over: Record<string, unknown> = {}) => ({
  calendar_id: "primary", id, summary: "Giao ban đầu ngày", description: "<b>Chuẩn bị</b> số liệu tuần", location: "Phòng họp 3", all_day: false,
  start: { date: null, date_time: at("09:00"), time_zone: "Asia/Ho_Chi_Minh" }, end: { date: null, date_time: at("10:00"), time_zone: "Asia/Ho_Chi_Minh" },
  attendees: [{ email: "lan@congty.vn", name: "Lan", response_status: "accepted", self: false, organizer: false, optional: false, resource: false }],
  guests_can_modify: false, guests_can_invite_others: true, guests_can_see_other_guests: true, meet_link: "https://meet.google.com/abc-defg-hij",
  reminders: { use_default: true, overrides: [] }, recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"], recurring_event_id: null, original_start: null, color_id: null, busy: true, visibility: null,
  organizer: { email: "lead@congty.vn", name: "Leader", self: true }, can_edit: true, html_link: "https://calendar.google.com/event?eid=1", updated: null, soe_task_id: null, ...over,
});
interface Call { method: string; path: string; query: string; body: unknown }

async function fakeCalendar(page: Page): Promise<Call[]> {
  const calls: Call[] = [];
  const ok = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify({ data }) });
  await page.route(/\/api\/v1\/workspace\/google$/, (r) => ok(r, { configured: true, picker_configured: false, linked: true, email: "lead@congty.vn", calendar_on: true, drive_on: false, calendar_ids: ["primary", "team"], status: "ok", calendar_write: true, last_error: null, last_sync_at: null }));
  await page.route(/\/api\/v1\/calendar\//, async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const sub = u.pathname.replace("/api/v1/calendar", "");
    const body = r.request().postData() ? JSON.parse(r.request().postData()!) : undefined;
    if (!(m === "GET" && (sub === "/events" || sub.startsWith("/people")))) calls.push({ method: m, path: sub, query: u.search, body });
    if (sub === "/events" && m === "GET") return ok(r, { linked: true, state: "ok", calendars: CALS, calendars_loaded: true, items: ITEMS, last_sync_at: null, last_error: null, syncing: false });
    if (sub === "/events" && m === "POST") return ok(r, DETAIL("new1", { summary: (body as { summary: string }).summary }), 201);
    if (sub === "/people") return ok(r, { source: "google", items: [{ email: "minh@congty.vn", name: "Minh Trần", photo: null, source: "google" }] });
    if (/^\/events\/[^/]+$/.test(sub) && m === "GET") return ok(r, DETAIL(decodeURIComponent(sub.slice(8))));
    if (/^\/events\/[^/]+$/.test(sub) && m === "PATCH") return ok(r, DETAIL(decodeURIComponent(sub.slice(8))));
    if (/^\/events\/[^/]+$/.test(sub) && m === "DELETE") return ok(r, { deleted: true });
    return r.continue();
  });
  return calls;
}

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Ảnh 375px nằm trong test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin CAL ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager CAL ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader CAL ${RUN}`, roles: ["leader"], manager: email("mgr") },
  ], PASSWORD());
  leadS = await Session.open(browser, p, "lead");
  await leadS.login(email("lead"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await leadS.shot("FAILED-lead").catch(() => undefined);
  leadS.check();
});
test.afterAll(async () => { await leadS?.close(); });

test("menu Lịch: thanh trái, lưới tuần, sự kiện theo màu lịch, thẻ chi tiết", async () => {
  const page = leadS.page;
  await fakeCalendar(page);
  await page.goto("/lich");
  await expect(page.getByRole("link", { name: "Lịch" }).first()).toBeVisible();
  await expect(page.getByTestId("calendar-page")).toBeVisible();
  await expect(page.getByTestId("cal-event").filter({ hasText: "Giao ban đầu ngày" })).toBeVisible();
  await expect(page.getByTestId("cal-event").filter({ hasText: "Họp nhóm hằng tuần" })).toBeVisible();
  await expect(page.getByTestId("cal-event").filter({ hasText: "Nghỉ phép" })).toBeVisible();
  await expect(page.getByTestId("calendar-tick")).toHaveCount(2);
  await expect(page.getByTestId("mini-month")).toBeVisible();
  await leadS.shot("lich-tuan");
  await page.getByTestId("cal-event").filter({ hasText: "Giao ban đầu ngày" }).click();
  await expect(page.getByTestId("event-card")).toBeVisible();
  await expect(page.getByTestId("event-meet-join")).toHaveAttribute("href", "https://meet.google.com/abc-defg-hij");
  await expect(page.getByTestId("event-card")).toContainText("Hằng tuần vào thứ Hai, thứ Tư");
  await expect(page.getByTestId("event-card")).toContainText("Chuẩn bị số liệu tuần");
  await expect(page.getByTestId("event-card")).toContainText("Lan");
  await leadS.shot("lich-the-su-kien");
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: "Tháng", exact: true }).click();
  await expect(page.getByTestId(`cal-cell-${today}`)).toBeVisible();
  await leadS.shot("lich-thang");
  // 375px
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole("radio", { name: "Ngày", exact: true }).click();
  await expect(page.getByTestId("cal-event").first()).toBeVisible();
  await leadS.shot("lich-375");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("tạo sự kiện: hộp nhanh gửi đúng giờ; hộp đầy đủ có khách, lặp lại tuỳ chỉnh, hỏi gửi email", async () => {
  const page = leadS.page;
  const calls = await fakeCalendar(page);
  await page.goto("/lich");
  await page.getByRole("radio", { name: "Tuần", exact: true }).click();
  await page.getByTestId("calendar-create").click();
  await page.getByTestId("quick-title").fill("Gặp khách Thuận Phát");
  await page.getByTestId("quick-save").click();
  await expect.poll(() => calls.find((c) => c.method === "POST" && c.path === "/events")).toBeTruthy();
  const quick = calls.find((c) => c.method === "POST" && c.path === "/events")!.body as { summary: string; calendar_id: string; send_updates: string; start: { date_time: string; time_zone: string }; recurrence: string[] };
  expect(quick.summary).toBe("Gặp khách Thuận Phát");
  expect(quick.calendar_id).toBe("primary");
  expect(quick.send_updates).toBe("none");
  expect(quick.start.time_zone).toBe("Asia/Ho_Chi_Minh");
  expect(quick.recurrence).toEqual([]);
  calls.length = 0;

  await page.getByTestId("calendar-create").click();
  await page.getByTestId("quick-title").fill("Họp dự án");
  await page.getByTestId("quick-more").click();
  await expect(page.getByTestId("event-form")).toBeVisible();
  await expect(page.getByTestId("event-title")).toHaveValue("Họp dự án");
  // Guests: a directory suggestion, then a full email.
  await page.getByRole("textbox", { name: "Thêm khách" }).fill("minh");
  await page.getByRole("option", { name: /Minh Trần/ }).click();
  await page.getByRole("textbox", { name: "Thêm khách" }).fill("khach@ngoai.com");
  await page.getByRole("textbox", { name: "Thêm khách" }).press("Enter");
  await expect(page.getByTestId("guest-chip")).toHaveCount(2);
  await page.getByTestId("event-meet").check();
  // Recurrence: the menu has the entries of Google; "Tuỳ chỉnh" builds every 2 weeks on two days.
  await page.getByTestId("recurrence-select").click();
  await expect(page.getByRole("option", { name: /^Hằng tuần vào / })).toBeVisible();
  await expect(page.getByRole("option", { name: "Mọi ngày trong tuần (T2 đến T6)" })).toBeVisible();
  await page.getByRole("option", { name: "Tuỳ chỉnh…" }).click();
  await page.getByLabel("Khoảng lặp").fill("2");
  await page.getByRole("button", { name: "thứ Hai" }).click();
  await page.getByRole("button", { name: "thứ Tư" }).click();
  await expect(page.getByTestId("recurrence-preview")).toContainText("Mỗi 2 tuần vào");
  await page.getByTestId("recurrence-done").click();
  await leadS.shot("lich-hop-day-du");
  await page.getByTestId("event-save").click();
  await expect(page.getByTestId("write-dialog")).toContainText("Gửi email mời cho khách?");
  await page.getByTestId("send-all").click();
  await expect.poll(() => calls.find((c) => c.method === "POST" && c.path === "/events")).toBeTruthy();
  const full = calls.find((c) => c.method === "POST" && c.path === "/events")!.body as { send_updates: string; meet: boolean; attendees: { email: string }[]; recurrence: string[] };
  expect(full.send_updates).toBe("all");
  expect(full.meet).toBe(true);
  expect(full.attendees.map((a) => a.email)).toEqual(["minh@congty.vn", "khach@ngoai.com"]);
  expect(full.recurrence[0]).toMatch(/^RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=/);
});

test("sửa và xoá sự kiện lặp: hộp chọn phạm vi gửi scope", async () => {
  const page = leadS.page;
  const calls = await fakeCalendar(page);
  await page.goto("/lich");
  await page.getByTestId("cal-event").filter({ hasText: "Giao ban đầu ngày" }).click();
  await page.getByTestId("event-edit").click();
  await page.getByTestId("event-title").fill("Giao ban sáng");
  await page.getByTestId("event-save").click();
  await expect(page.getByTestId("write-dialog")).toBeVisible();
  await page.getByTestId("scope-all").check();
  await page.getByTestId("send-none").click();
  await expect.poll(() => calls.find((c) => c.method === "PATCH")).toBeTruthy();
  const patch = calls.find((c) => c.method === "PATCH")!.body as { scope: string; send_updates: string; summary: string; calendar_id: string; recurrence?: string[] };
  expect([patch.scope, patch.send_updates, patch.summary, patch.calendar_id]).toEqual(["all", "none", "Giao ban sáng", "primary"]);
  expect(patch.recurrence).toBeUndefined(); // the rule was not touched

  await page.getByTestId("cal-event").filter({ hasText: "Giao ban đầu ngày" }).click();
  await page.getByTestId("event-delete").click();
  await page.getByTestId("scope-following").check();
  await page.getByTestId("send-all").click();
  await expect.poll(() => calls.find((c) => c.method === "DELETE")).toBeTruthy();
  const del = calls.find((c) => c.method === "DELETE")!;
  expect(del.query).toContain("scope=following");
  expect(del.query).toContain("send_updates=all");
});
