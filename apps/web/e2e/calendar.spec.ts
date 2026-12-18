import path from "node:path";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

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
let leadId = "";

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
const at = (h: string, day = today) => `${day}T${h}:00+07:00`;
const CALS = [
  { id: "primary", summary: "Lịch của tôi", primary: true, color: "#4285f4", selected: true, owned: true },
  { id: "team", summary: "Lịch cả nhóm", primary: false, color: "#0b8043", selected: true, owned: true },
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
interface PersonFake { access: "details" | "busy" | "none"; items: { id: string | null; title: string | null; start: string; end: string; all_day: boolean; busy: boolean; visibility: string | null }[] }
interface Fake { cals?: unknown[]; quick?: { tab: string; gcal: boolean }; items?: unknown[]; details?: Record<string, Record<string, unknown>>; people?: Record<string, PersonFake>; overlay?: { email: string; name?: string | null }[] }

async function fakeCalendar(page: Page, fake: Fake = {}): Promise<Call[]> {
  const calls: Call[] = [];
  const ok = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify({ data }) });
  await page.route(/\/api\/v1\/workspace\/google$/, (r) => ok(r, { configured: true, picker_configured: false, linked: true, email: "lead@congty.vn", calendar_on: true, drive_on: false, calendar_ids: ["primary", "team"], status: "ok", calendar_write: true, last_error: null, last_sync_at: null }));
  // The pref of who is laid over (kept in the browser here, every write is a call).
  await page.route(/\/api\/v1\/me\/prefs\/calendar\.overlay$/, async (r) => {
    if (r.request().method() === "PUT") { fake.overlay = (JSON.parse(r.request().postData()!) as { value: Fake["overlay"] }).value; calls.push({ method: "PUT", path: "/prefs/overlay", query: "", body: fake.overlay }); }
    return ok(r, { value: fake.overlay ?? [] });
  });
  // What the quick box remembers (tab and the Google tick), also kept here.
  await page.route(/\/api\/v1\/me\/prefs\/calendar\.quick$/, async (r) => {
    if (r.request().method() === "PUT") { fake.quick = (JSON.parse(r.request().postData()!) as { value: Fake["quick"] }).value; calls.push({ method: "PUT", path: "/prefs/quick", query: "", body: fake.quick }); }
    return ok(r, { value: fake.quick ?? { tab: "event", gcal: true } });
  });
  await page.route(/\/api\/v1\/calendar\//, async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const sub = u.pathname.replace("/api/v1/calendar", "");
    const body = r.request().postData() ? JSON.parse(r.request().postData()!) : undefined;
    if (!(m === "GET" && (sub === "/events" || sub.startsWith("/people")))) calls.push({ method: m, path: sub, query: u.search, body });
    if (sub === "/events" && m === "GET") return ok(r, { linked: true, state: "ok", calendars: fake.cals ?? CALS, calendars_loaded: true, items: fake.items ?? ITEMS, last_sync_at: null, last_error: null, syncing: false });
    if (sub === "/people/events") return ok(r, { people: (u.searchParams.get("emails") ?? "").split(",").filter(Boolean).map((e) => ({ email: e, error: null, ...(fake.people?.[e] ?? { access: "none", items: [] }) })) });
    if (/^\/events\/[^/]+\/respond$/.test(sub)) return ok(r, DETAIL(decodeURIComponent(sub.split("/")[2]!)));
    if (/^\/events\/[^/]+\/task$/.test(sub) && m === "POST") return ok(r, { id: "00000000-0000-4000-8000-000000000001", name: (body as { name: string }).name }, 201);
    if (sub === "/events" && m === "POST") return ok(r, DETAIL("new1", { summary: (body as { summary: string }).summary }), 201);
    if (sub === "/people") return ok(r, { source: "google", items: [{ email: "minh@congty.vn", name: "Minh Trần", photo: null, source: "google" }] });
    if (/^\/events\/[^/]+$/.test(sub) && (m === "GET" || m === "PATCH")) { const id = decodeURIComponent(sub.slice(8)); return ok(r, DETAIL(id, fake.details?.[id] ?? {})); }
    if (/^\/events\/[^/]+$/.test(sub) && m === "DELETE") return ok(r, { deleted: true });
    return r.continue();
  });
  return calls;
}

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Ảnh 375px nằm trong test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin CAL ${RUN}`, PASSWORD(), ROOT);
  const ids = await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager CAL ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader CAL ${RUN}`, roles: ["leader"], manager: email("mgr") },
  ], PASSWORD());
  leadId = ids[email("lead")]!;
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
  await expect(page.getByRole("radio", { name: "Tháng", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radio", { name: "Tuần", exact: true })).toHaveAttribute("aria-checked", "false");
  await page.waitForTimeout(250); // the segmented control fades its chosen pill: shoot when it is still
  await leadS.shot("lich-thang");
  // 375px
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole("radio", { name: "Ngày", exact: true }).click();
  await expect(page.getByTestId("cal-event").first()).toBeVisible();
  await expect(page.getByRole("radio", { name: "Ngày", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(250); // the segmented control fades its chosen pill (130 ms): shoot when it is still
  await leadS.shot("lich-375");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("tạo sự kiện: hộp nhanh gửi đúng giờ; hộp đầy đủ có khách, lặp lại tuỳ chỉnh, hỏi gửi email", async () => {
  const page = leadS.page;
  // The time of the day must not decide the test ("Tạo" picks the next free half hour): the browser clock is 10:00 of the day in Vietnam and runs on from there.
  await page.clock.install({ time: new Date(`${today}T10:00:00+07:00`) });
  await page.clock.resume();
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
  expect((quick as { meet?: boolean }).meet).toBeUndefined(); // no guest: no Meet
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
  await expect(page.getByText("Đã xoá sự kiện")).toBeVisible();
});

const SELF = (status: string, over: Record<string, unknown> = {}) => ({
  attendees: [{ email: "chu@congty.vn", name: "Chủ trì", response_status: "accepted", self: false, organizer: true, optional: false, resource: false }, { email: "lead@congty.vn", name: "Leader", response_status: status, self: true, organizer: false, optional: false, resource: false }],
  organizer: { email: "chu@congty.vn", name: "Chủ trì", self: false }, can_edit: false, recurrence: [], ...over,
});
const PERSON = (title: string | null, h: string, e: string) => ({ id: null, title, start: at(h), end: at(e), all_day: false, busy: true, visibility: title ? null : "private" });

test("tìm người: gợi ý, chồng lịch ba mức access, tick bật tắt, bỏ người, nhớ bằng pref", async () => {
  const page = leadS.page;
  const calls = await fakeCalendar(page, { people: {
    "minh@congty.vn": { access: "details", items: [PERSON("Họp khách Thuận Phát", "09:30", "10:30"), PERSON(null, "13:00", "14:00")] },
    "lan@congty.vn": { access: "busy", items: [PERSON(null, "11:00", "12:00")] },
    "khoa@congty.vn": { access: "none", items: [] },
  } });
  await page.goto("/lich");
  const search = page.getByRole("textbox", { name: "Tìm người" });
  await search.fill("minh");
  await expect(page.getByTestId("people-option").first()).toContainText("Minh Trần");
  await page.getByTestId("people-option").first().click();
  await expect(page.getByTestId("people-row")).toHaveCount(1);
  await search.fill("lan@congty.vn");
  await search.press("Enter");
  await search.fill("khoa@congty.vn");
  await search.press("Enter");
  await expect(page.getByTestId("people-row")).toHaveCount(3);
  // details: the name of the event; a private one shows "Bận". busy: only blocks. none: the row says so and nothing is drawn.
  await expect(page.getByTestId("cal-person-event").filter({ hasText: "Họp khách Thuận Phát" })).toHaveAttribute("data-email", "minh@congty.vn");
  await expect(page.getByTestId("cal-person-event").filter({ hasText: "Bận" })).toHaveCount(2);
  await expect(page.locator("[data-testid=cal-person-event][data-email='khoa@congty.vn']")).toHaveCount(0);
  await expect(page.getByTestId("people-row").filter({ hasText: "khoa@congty.vn" })).toContainText("Không xem được lịch");
  await expect(page.getByTestId("people-row").filter({ hasText: "lan@congty.vn" })).toContainText("Chỉ thấy giờ bận");
  expect(calls.filter((x) => x.path === "/prefs/overlay").at(-1)?.body).toEqual([{ email: "minh@congty.vn", name: "Minh Trần" }, { email: "lan@congty.vn", name: null }, { email: "khoa@congty.vn", name: null }]);
  await leadS.shot("lich-chong-nguoi");
  // Read only: a click opens a small card.
  const desktop = test.info().project.name === "desktop";
  const chip = page.getByTestId("cal-person-event").filter({ hasText: "Họp khách Thuận Phát" });
  await chip.click();
  await expect(page.getByTestId("person-card")).toContainText("Minh Trần");
  if (desktop) {
    // a small panel beside the block (no dark backdrop, no box in the middle of the screen), same width as the card of my own event
    await expect(page.locator(".bg-overlay")).toHaveCount(0);
    const c = (await page.getByTestId("person-card").boundingBox())!;
    const b = (await chip.boundingBox())!;
    expect(c.x >= b.x + b.width - 1 || c.x + c.width <= b.x + 1).toBe(true);
    expect(Math.abs(c.width - 23 * 16)).toBeLessThanOrEqual(2);
    await page.screenshot({ path: "/private/tmp/claude-501/s/265369172872/scratchpad/cl-person.png" });
    // another block while open: the panel moves to it
    await page.getByTestId("cal-person-event").filter({ hasText: "Bận" }).first().click();
    await expect(page.getByTestId("person-card")).toHaveCount(1);
    await expect(page.getByTestId("person-card")).toContainText("Bận");
    // the night and the lunch break are only a light background
    await expect(page.getByTestId("cal-night-am").first()).toHaveAttribute("aria-hidden", "true");
    expect(await page.getByTestId("cal-night-am").first().evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(7 * 56, 0);
    expect(await page.getByTestId("cal-night-pm").first().evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(3 * 56, 0);
  }
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("person-card")).toHaveCount(0);
  await page.getByTestId("people-row").filter({ hasText: "Minh Trần" }).getByTestId("people-tick").uncheck();
  await expect(page.getByTestId("cal-person-event").filter({ hasText: "Họp khách Thuận Phát" })).toHaveCount(0);
  await expect(page.getByTestId("cal-person-event")).toHaveCount(1);
  await page.getByTestId("people-row").filter({ hasText: "lan@congty.vn" }).getByTestId("people-remove").click();
  await expect(page.getByTestId("people-row")).toHaveCount(2);
  await expect(page.getByTestId("cal-person-event")).toHaveCount(0);
  expect((calls.filter((x) => x.path === "/prefs/overlay").at(-1)!.body as { email: string }[]).map((p) => p.email)).toEqual(["minh@congty.vn", "khoa@congty.vn"]);
});

test("trả lời lời mời: Có / Không / Có thể, sự kiện lặp hỏi phạm vi; chưa trả lời viền, từ chối gạch", async () => {
  const page = leadS.page;
  const items = [
    { ...ITEMS[0]!, response_status: "needsAction" },
    { ...ITEMS[1]!, response_status: "accepted" },
    { id: null, calendar_id: "primary", event_id: "ev4", title: "Họp bị từ chối", start: at("16:00"), end: at("17:00"), all_day: false, busy: true, source: "cache", response_status: "declined" },
  ];
  const calls = await fakeCalendar(page, { items, details: { ev1: SELF("needsAction"), ev4: SELF("declined"), ev2_20261218T070000Z: SELF("accepted", { recurring_event_id: "ev2", summary: "Họp nhóm hằng tuần" }) } });
  await page.goto("/lich");
  await expect(page.getByTestId("cal-event").filter({ hasText: "Họp bị từ chối" })).toHaveClass(/line-through/);
  await page.getByTestId("cal-event").filter({ hasText: "Giao ban đầu ngày" }).click();
  await expect(page.getByTestId("event-respond")).toBeVisible();
  await expect(page.getByTestId("event-edit")).toHaveCount(0);
  await leadS.shot("lich-loi-moi");
  await page.getByTestId("respond-declined").click();
  await expect.poll(() => calls.find((x) => x.path.endsWith("/respond"))).toBeTruthy();
  expect(calls.find((x) => x.path.endsWith("/respond"))!.body).toMatchObject({ calendar_id: "primary", response: "declined", scope: "this" });
  await page.keyboard.press("Escape");
  calls.length = 0;
  // A series asks first: this event or all of them.
  await page.getByTestId("cal-event").filter({ hasText: "Họp nhóm hằng tuần" }).click();
  await page.getByTestId("respond-tentative").click();
  await expect(page.getByTestId("respond-scope")).toBeVisible();
  expect(calls.some((x) => x.path.endsWith("/respond"))).toBe(false);
  await page.getByTestId("respond-all").click();
  await expect.poll(() => calls.find((x) => x.path.endsWith("/respond"))).toBeTruthy();
  expect(calls.find((x) => x.path.endsWith("/respond"))!.body).toMatchObject({ calendar_id: "team", response: "tentative", scope: "all" });
});

test("kéo sự kiện đổi giờ: thường ghi ngay, lặp hỏi phạm vi", async () => {
  const page = leadS.page;
  const calls = await fakeCalendar(page, { details: { ev1: { recurrence: [], attendees: [] } } });
  await page.goto("/lich");
  const drag = async (name: string, dy: number, hour: number) => {
    const chip = page.getByTestId("cal-event").filter({ hasText: name });
    await page.getByTestId("cal-scroll").evaluate((el, h) => { el.scrollTop = (h - 2) * 56; }, hour); // clear of the edges: drag auto-scroll must not start
    await expect(chip).toBeVisible();
    const b = (await chip.boundingBox())!;
    const x = b.x + b.width / 2;
    const y = b.y + 5;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + dy / 2, { steps: 6 });
    await page.mouse.move(x, y + dy, { steps: 6 });
    await page.mouse.up();
  };
  await drag("Giao ban đầu ngày", 112, 9);
  await expect.poll(() => calls.find((x) => x.method === "PATCH")).toBeTruthy();
  const one = calls.find((x) => x.method === "PATCH")!.body as { scope: string; send_updates: string; start: { date_time: string }; end: { date_time: string } };
  expect([one.scope, one.send_updates]).toEqual(["this", "none"]);
  expect(Date.parse(one.start.date_time)).toBe(Date.parse(at("11:00")));
  expect(Date.parse(one.end.date_time)).toBe(Date.parse(at("12:00")));
  calls.length = 0;
  await drag("Họp nhóm hằng tuần", 112, 14);
  await expect(page.getByTestId("write-dialog")).toBeVisible();
  await page.getByTestId("scope-all").check();
  await page.getByTestId("send-none").click();
  await expect.poll(() => calls.find((x) => x.method === "PATCH")).toBeTruthy();
  const series = calls.find((x) => x.method === "PATCH")!.body as { scope: string; start: { date_time: string } };
  expect(series.scope).toBe("all");
  expect(Date.parse(series.start.date_time)).toBe(Date.parse(at("16:00")));
});

test("kéo 9:00-10:00 trên lưới, tab Việc, gõ Setup, Enter: việc có Lịch làm đúng giờ, hiện trên lưới; popup nhớ tab", async () => {
  const page = leadS.page;
  const calls = await fakeCalendar(page, { items: [] });
  await page.route(/\/api\/v1\/workspace\/tasks\/[^/]+\/gcal$/, (r) => { calls.push({ method: r.request().method(), path: "/task-gcal", query: "", body: JSON.parse(r.request().postData() ?? "{}") }); return r.fulfill({ contentType: "application/json", body: JSON.stringify({ data: { linked: true } }) }); });
  await page.route(/\/api\/v1\/workspace\/google\/calendars$/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ data: { items: [{ id: "primary", summary: "Lịch của tôi", primary: true }] } }) }));
  await page.route(/\/api\/v1\/workspace\/tasks\/[^/]+\/gcal$/, (r) => r.request().method() === "GET" ? r.fulfill({ contentType: "application/json", body: JSON.stringify({ data: { linked: true, visibility: "private", calendar_id: "primary", last_error: null, last_sync_at: null, can_write: true, blocked: null } }) }) : r.fallback());
  await page.goto("/lich");
  await page.getByRole("radio", { name: "Tuần", exact: true }).click();
  await page.getByTestId("cal-scroll").evaluate((el) => { el.scrollTop = 8 * 56; });
  const box = (await page.getByTestId(`cal-day-${today}`).boundingBox())!;
  const y = (m: number) => box.y + (m / 60) * 56;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, y(540));
  await page.mouse.down();
  await page.mouse.move(x, y(570), { steps: 5 });
  await page.mouse.move(x, y(600), { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("quick-create")).toBeVisible();
  await expect(page.getByTestId("cal-temp")).toBeVisible();
  await expect(page.getByTestId("quick-when")).toContainText("09:00 - 10:00");
  await expect(page.getByTestId("quick-title")).toBeFocused();
  await leadS.shot("lich-tao-nhanh-su-kien");
  await page.getByTestId("quick-tab-task").click();
  await expect(page.getByTestId("quick-gcal")).toBeChecked();
  await page.getByTestId("quick-title").fill("Setup");
  await leadS.shot("lich-tao-nhanh-viec");
  const made = page.waitForResponse((r) => r.url().endsWith("/api/v1/workspace/tasks") && r.request().method() === "POST");
  await page.getByTestId("quick-title").press("Enter");
  const task = ((await (await made).json()) as { data: { id: string; name: string; plan_start: string; plan_end: string } }).data;
  expect(task.name).toBe("Setup");
  expect(Date.parse(task.plan_start)).toBe(Date.parse(at("09:00")));
  expect(Date.parse(task.plan_end)).toBe(Date.parse(at("10:00")));
  await expect(page.getByTestId("cal-task").filter({ hasText: "Setup" })).toBeVisible();
  await expect(page.getByTestId("quick-create")).toHaveCount(0);
  expect(calls.find((c) => c.path === "/task-gcal")?.body).toEqual({ visibility: "private" });
  expect(calls.filter((c) => c.path === "/prefs/quick").at(-1)?.body).toEqual({ tab: "task", gcal: true });
  await leadS.shot("lich-viec-tren-luoi");
  // A click on the task opens its pane here (no page change); closing it gives the calendar back.
  await page.getByTestId("cal-task").filter({ hasText: "Setup" }).click();
  await expect(page.getByTestId("task-head")).toBeVisible();
  await expect(page).toHaveURL(/\/lich$/);
  await leadS.shot("lich-ngan-viec");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("task-head")).toHaveCount(0);
  // The next time the box opens on the tab of the last time; Esc drops the temporary block.
  await page.getByTestId("calendar-create").click();
  await expect(page.getByTestId("quick-tab-task")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("quick-create")).toHaveCount(0);
  await expect(page.getByTestId("cal-temp")).toHaveCount(0);
  // 375px: the box is a sheet at the bottom, opened by the small + (a finger cannot drag-create).
  await page.setViewportSize({ width: 375, height: 800 });
  await page.getByRole("button", { name: "Thao tác của trang" }).click(); // 375px: the actions of the top bar sit behind "..."
  await page.getByTestId("calendar-create").click();
  await expect(page.getByTestId("quick-create")).toBeVisible();
  await expect(page.getByTestId("quick-title")).toBeFocused();
  await page.waitForTimeout(250);
  await leadS.shot("lich-tao-nhanh-375");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("thẻ sự kiện: Tạo việc chép tên, chọn list, ưu tiên; làm xong thì nút thành Mở việc", async () => {
  const page = leadS.page;
  const calls = await fakeCalendar(page, { details: { ev1: { recurrence: [], attendees: [] } } });
  await page.goto("/lich");
  await page.getByTestId("cal-event").filter({ hasText: "Giao ban đầu ngày" }).click();
  await expect(page.getByTestId("event-actions")).toBeVisible();
  await expect(page.getByTestId("event-open-task")).toHaveCount(0);
  await page.getByTestId("event-to-task").click();
  await expect(page.getByTestId("to-task-name")).toHaveValue("Giao ban đầu ngày");
  await page.getByRole("combobox", { name: "Ưu tiên" }).click();
  await page.getByRole("option", { name: "Cao" }).click();
  await leadS.shot("lich-tao-viec-tu-su-kien");
  await page.getByTestId("to-task-name").fill("Chuẩn bị giao ban");
  await page.route(/\/api\/v1\/calendar\/events\/ev1\?/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ data: { ...DETAIL("ev1"), recurrence: [], attendees: [], task_id: "00000000-0000-4000-8000-000000000001" } }) }));
  await page.getByTestId("to-task-save").click();
  await expect.poll(() => calls.find((c) => /\/task$/.test(c.path))).toBeTruthy();
  expect(calls.find((c) => /\/task$/.test(c.path))!.body).toEqual({ calendar_id: "primary", name: "Chuẩn bị giao ban", priority: "high" });
  await expect(page.getByTestId("event-open-task")).toBeVisible();
  await expect(page.getByTestId("event-to-task")).toHaveCount(0);
});

const dayOf = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(Date.parse(`${today}T12:00:00+07:00`) + n * 86_400_000));

test("màu đặc như Google: lịch xanh nhạt vẫn ra khối đậm, đã qua không mờ; chưa trả lời và từ chối ra dạng viền (10U-H), từ chối gạch", async () => {
  const page = leadS.page;
  const ev = (id: string, title: string, h: string, e: string, d: number, extra: Record<string, unknown> = {}) => ({ id: null, calendar_id: "primary", event_id: id, title, start: at(h, dayOf(d)), end: at(e, dayOf(d)), all_day: false, busy: true, source: "cache", ...extra });
  const items = [
    ev("p1", "Giao ban", "08:30", "09:30", -3), ev("p2", "Họp khách hàng", "10:00", "11:30", -3), ev("p3", "Review deal", "14:00", "15:00", -2),
    ev("p4", "Đào tạo nội bộ", "09:00", "12:00", -2), ev("p5", "Họp nhóm", "15:30", "16:30", -1), ev("p6", "Chốt số liệu", "10:00", "11:00", -1),
    ev("n1", "Họp chưa trả lời", "13:00", "14:30", 0, { response_status: "needsAction" }), ev("n2", "Demo sản phẩm", "09:00", "10:00", 1, { response_status: "needsAction" }),
    ev("d1", "Họp đã từ chối", "16:00", "17:00", 0, { response_status: "declined" }), ev("f1", "Họp tuần sau", "10:00", "11:00", 2),
    { id: null, calendar_id: "primary", event_id: "a1", title: "Nghỉ phép", start: at("00:00", dayOf(-1)), end: at("00:00", dayOf(0)), all_day: true, busy: false, source: "cache" },
  ];
  const cals = [{ id: "primary", summary: "Lịch của tôi", primary: true, color: "#9fe1e7", selected: true, owned: true }];
  await fakeCalendar(page, { items, people: { "minh@congty.vn": { access: "details", items: [PERSON("Họp của Minh", "11:30", "12:30"), PERSON(null, "15:00", "16:00")] } } });
  await page.route(/\/api\/v1\/calendar\/events(\?|$)/, (r) => r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { linked: true, state: "ok", calendars: cals, calendars_loaded: true, items, last_sync_at: null, last_error: null, syncing: false } }) }) : r.fallback());
  for (const [name, a, b, d] of [["Việc setup", "09:00", "10:00", 0], ["Việc báo cáo", "14:00", "15:30", -1]] as const) {
    await (await new ApiClient(API).login(email("lead"), PASSWORD())).call("POST", "/workspace/tasks", { name, assignee_id: leadId, plan_start: at(a, dayOf(d)), plan_end: at(b, dayOf(d)) });
  }
  await (await new ApiClient(API).login(email("lead"), PASSWORD())).call("POST", "/workspace/tasks", { name: "Việc có hạn", assignee_id: leadId, due_date: dayOf(1) });
  await page.goto("/lich");
  await expect(page.getByTestId("cal-event").filter({ hasText: "Họp khách hàng" })).toBeVisible();
  await expect(page.getByTestId("cal-task").first()).toBeVisible();
  // every block is a solid, dark colour: never pale, white, grey or see-through
  const blocks = await page.locator('[data-testid="cal-event"], [data-testid="cal-task"]').evaluateAll((els) => els.map((el) => { const cs = getComputedStyle(el); return { t: (el.textContent ?? "").slice(0, 24), bg: cs.backgroundColor, op: cs.opacity, fg: cs.color, shadow: cs.boxShadow }; }));
  expect(blocks.length).toBeGreaterThan(8);
  for (const b of blocks) {
    expect(b.op, b.t).toBe("1");
    const m = b.bg.match(/\d+(\.\d+)?/g)!.map(Number);
    const [r, g, bl] = m as [number, number, number];
    expect(m[3] ?? 1, b.t).toBe(1);
    if (/chưa trả lời|Demo sản phẩm|đã từ chối/.test(b.t)) {
      // not accepted: the card behind (not see-through), the frame and the text in the colour of the calendar
      expect(b.bg, b.t).toBe("rgb(255, 255, 255)");
      expect(b.shadow, b.t).toContain("inset");
      const [fr, fg, fb] = b.fg.match(/\d+/g)!.map(Number) as [number, number, number];
      expect(Math.max(fr, fg, fb) - Math.min(fr, fg, fb), `${b.t} text ${b.fg}`).toBeGreaterThan(40);
      continue;
    }
    expect(Math.max(r, g, bl) - Math.min(r, g, bl), `${b.t} ${b.bg}`).toBeGreaterThan(60); // not grey or white
  }
  await expect(page.getByTestId("cal-event").filter({ hasText: "Họp đã từ chối" })).toHaveClass(/line-through/);
  await leadS.shot("lich-mau-dac-tuan");
  await page.getByRole("radio", { name: "Tháng", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Tháng", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.waitForTimeout(250);
  await leadS.shot("lich-mau-dac-thang");
});

test("hộp nhanh tab Sự kiện: thêm khách, lưu hỏi gửi email; thẻ: icon mở Google, chép link Meet, khách gọn", async () => {
  const page = leadS.page;
  const calls = await fakeCalendar(page, { details: { ev1: { recurrence: [], attendees: [1, 2, 3, 4, 5, 6, 7].map((i) => ({ email: `k${i}@congty.vn`, name: i === 1 ? "Người tổ chức rất dài tên" : null, response_status: "accepted", self: false, organizer: i === 1, optional: false, resource: false })) } } });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/lich");
  await page.getByRole("radio", { name: "Tuần", exact: true }).click();
  await page.getByTestId("calendar-create").click();
  await page.getByTestId("quick-title").fill("Họp có khách");
  await expect(page.getByRole("combobox", { name: "Lịch" })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Thêm khách" }).fill("minh");
  await page.getByRole("option", { name: /Minh Trần/ }).click();
  await expect(page.getByTestId("guest-chip")).toHaveCount(1);
  await leadS.shot("lich-tao-nhanh-khach");
  await page.getByTestId("quick-save").click();
  await expect(page.getByTestId("write-dialog")).toContainText("Gửi email mời cho khách?");
  await page.getByTestId("send-all").click();
  await expect.poll(() => calls.find((c) => c.method === "POST" && c.path === "/events")).toBeTruthy();
  const body = calls.find((c) => c.method === "POST" && c.path === "/events")!.body as { send_updates: string; attendees: { email: string }[] };
  expect(body.send_updates).toBe("all");
  expect((body as { meet?: boolean }).meet).toBe(true); // guests: Google Meet by itself
  expect(body.attendees.map((a) => a.email)).toEqual(["minh@congty.vn"]);
  await page.getByTestId("cal-event").filter({ hasText: "Giao ban đầu ngày" }).click();
  await expect(page.getByTestId("event-open-google")).toHaveAttribute("href", /.+/);
  await expect(page.getByTestId("event-meet-link")).toHaveText("meet.google.com/abc-defg-hij");
  await page.getByTestId("event-meet-copy").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("https://meet.google.com/abc-defg-hij");
  await expect(page.getByTestId("event-guest")).toHaveCount(5);
  await expect(page.getByTestId("event-guests-more")).toHaveText("+2 khách khác");
  await expect(page.getByTestId("event-card")).toContainText("Người tổ chức");
  await leadS.shot("lich-the-su-kien-gon");
});

test("Lịch của tôi một màu; Lịch khác có lịch đã đăng ký (không tick sẵn, đọc trực tiếp); gập nhóm nhớ; lưới thẳng hàng và lề phải", async () => {
  const page = leadS.page;
  const HOL = "en.vietnamese#holiday@group.v.calendar.google.com";
  const cals = [
    { id: "primary", summary: "Lịch của tôi", primary: true, color: "#9fe1e7", selected: true, owned: true },
    { id: "team", summary: "Lịch cả nhóm", primary: false, color: "#0b8043", selected: true, owned: true },
    { id: "hanh@congty.vn", summary: "Hạnh Thử", primary: false, color: "#616161", selected: false, owned: false },
    { id: HOL, summary: "Ngày lễ ở Việt Nam", primary: false, color: "#0b8043", selected: false, owned: false },
  ];
  const items = [
    { ...ITEMS[0]!, start: at("10:00"), end: at("11:00") },
    { ...ITEMS[1]!, start: at("11:30"), end: at("12:30"), event_id: "evx" },
  ];
  const calls = await fakeCalendar(page, { items, people: { [HOL]: { access: "details", items: [{ id: "h1", title: "Quốc khánh", start: at("00:00"), end: at("00:00", dayOf(1)), all_day: true, busy: false, visibility: "default" }] } } });
  await page.route(/\/api\/v1\/calendar\/events(\?|$)/, (r) => r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { linked: true, state: "ok", calendars: cals, calendars_loaded: true, items, last_sync_at: null, last_error: null, syncing: false } }) }) : r.fallback());
  await (await new ApiClient(API).login(email("lead"), PASSWORD())).call("POST", "/workspace/tasks", { name: "Việc cùng màu", assignee_id: leadId, plan_start: at("14:00"), plan_end: at("15:00") });
  await page.goto("/lich");
  await page.getByRole("radio", { name: "Tuần", exact: true }).click();
  await expect(page.getByTestId("cal-task").first()).toBeVisible();
  const bg = (loc: Locator) => loc.first().evaluate((el) => getComputedStyle(el).backgroundColor);
  const first = await bg(page.getByTestId("cal-event").filter({ hasText: "Giao ban đầu ngày" }));
  expect(await bg(page.getByTestId("cal-event").filter({ hasText: "Họp nhóm hằng tuần" }))).toBe(first);
  expect(await bg(page.getByTestId("cal-task"))).toBe(first);
  // the groups: mine (two calendars + tasks) and the others (two subscribed, not ticked)
  await expect(page.getByTestId("calendar-tick")).toHaveCount(2);
  await expect(page.getByTestId("people-tick")).toHaveCount(2);
  await expect(page.getByTestId("people-tick").first()).not.toBeChecked();
  await expect(page.getByTestId("people-list")).toContainText("Lịch khác");
  await expect(page.getByTestId("people-remove")).toHaveCount(0);
  await expect(page.getByTestId("people-row").filter({ hasText: "Hạnh Thử" })).toHaveAttribute("title", "hanh@congty.vn");
  // ticking the holiday calendar keeps it in the overlay pref only (read live), and the event shows
  await page.getByTestId("people-row").filter({ hasText: "Ngày lễ" }).getByTestId("people-tick").click();
  await expect(page.getByTestId("people-row").filter({ hasText: "Ngày lễ" }).getByTestId("people-tick")).toBeChecked();
  await expect.poll(() => calls.find((c) => c.path === "/prefs/overlay")).toBeTruthy();
  expect((calls.find((c) => c.path === "/prefs/overlay")!.body as { email: string }[]).map((x) => x.email)).toEqual([HOL]);
  await expect(page.getByTestId("cal-person-event").filter({ hasText: "Quốc khánh" })).toBeVisible();
  // the group folds and remembers it
  await page.getByTestId("people-list-fold").click();
  await expect(page.getByTestId("people-row")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("calendar-tick").first()).toBeVisible();
  await expect(page.getByTestId("people-row")).toHaveCount(0);
  await page.getByTestId("people-list-fold").click();
  await expect(page.getByTestId("people-row")).toHaveCount(2);
  // the grid: the right edge is the right edge of the mode switch, the columns line up from the head to the hours
  await page.getByTestId("cal-title").waitFor();
  const box = async (loc: Locator) => (await loc.boundingBox())!;
  const sunday = dayOf(-(((new Date(`${today}T12:00:00+07:00`).getUTCDay() + 6) % 7) - 6));
  const head = await box(page.getByTestId(`cal-head-${sunday}`).locator(".."));
  const col = await box(page.getByTestId(`cal-day-${sunday}`));
  expect(Math.abs(head.x - col.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(head.x + head.width - (col.x + col.width))).toBeLessThanOrEqual(1);
  const grid = await box(page.getByTestId("cal-time-grid"));
  const sw = await box(page.getByLabel("Chế độ lịch"));
  expect(Math.abs(grid.x + grid.width - 16 - (sw.x + sw.width))).toBeLessThanOrEqual(1);
  await leadS.shot("lich-mot-mau-tuan");
  await page.getByRole("radio", { name: "Tháng", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Tháng", exact: true })).toHaveAttribute("aria-checked", "true");
  const mg = await box(page.getByTestId("cal-month-grid"));
  expect(Math.abs(mg.x + mg.width - 16 - (sw.x + sw.width))).toBeLessThanOrEqual(1);
  await page.waitForTimeout(250);
  await leadS.shot("lich-mot-mau-thang");
});

test("xếp chồng như Google, chữ canh từ trên xuống, hai khối trên hình nền (10U-H)", async () => {
  const page = leadS.page;
  const ev = (id: string, title: string, h: string, e: string, extra: Record<string, unknown> = {}) => ({ id: null, calendar_id: "primary", event_id: id, title, start: at(h, dayOf(0)), end: at(e, dayOf(0)), all_day: false, busy: true, source: "cache", ...extra });
  const items = [ev("s1", "Khối dài đầu ngày", "09:00", "13:00"), ev("s2", "Khối cùng giờ", "09:00", "10:00", { response_status: "needsAction" }), ev("s3", "Khối đến muộn", "11:00", "11:30"), ev("s4", "Khối nối đuôi", "13:00", "14:00")];
  const cals = [{ id: "primary", summary: "Lịch của tôi", primary: true, color: "#9fe1e7", selected: true, owned: true }];
  await fakeCalendar(page, { items, overlay: [{ email: "minh@congty.vn", name: "Minh" }], people: { "minh@congty.vn": { access: "details", items: [PERSON("Họp của Minh", "16:00", "17:30")] } } });
  await page.route(/\/api\/v1\/calendar\/events(\?|$)/, (r) => r.request().method() === "GET" ? r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { linked: true, state: "ok", calendars: cals, calendars_loaded: true, items, last_sync_at: null, last_error: null, syncing: false } }) }) : r.fallback());
  await page.goto("/lich");
  await page.getByTestId("tasks-tick").uncheck(); // the tasks of the earlier tests are not part of this check
  await page.getByRole("radio", { name: "Ngày", exact: true }).click();
  await page.getByTestId("cal-scroll").evaluate((e) => { e.scrollTop = 8 * 56; });
  const one = (t: string) => page.getByTestId("cal-event").filter({ hasText: t });
  await expect(one("Khối dài đầu ngày")).toBeVisible();
  const box = async (loc: Locator) => (await loc.first().boundingBox())!;
  const col = await box(page.getByTestId(`cal-day-${today}`));
  const a = await box(one("Khối dài đầu ngày"));
  const b = await box(one("Khối cùng giờ"));
  const c = await box(one("Khối đến muộn"));
  const d = await box(one("Khối nối đuôi"));
  // the same start: the later block is on the right half, over the first; the first keeps a strip on the left and is wider than half
  expect(b.x - col.x).toBeGreaterThan(col.width * 0.4);
  expect(a.width).toBeGreaterThan(col.width * 0.5);
  expect(a.x + a.width).toBeGreaterThan(b.x + 10);
  expect(Math.abs(b.x + b.width - (col.x + col.width - 10))).toBeLessThanOrEqual(3); // the 10px margin at the right of the day
  // late over a long block: steps in a little and takes almost all the width
  expect(c.x - a.x).toBeGreaterThan(8);
  expect(c.x - a.x).toBeLessThan(col.width * 0.25);
  expect(Math.abs(c.x + c.width - (col.x + col.width - 10))).toBeLessThanOrEqual(3); // the 10px margin at the right of the day
  // a block that follows the long one (13:00 after 13:00) is not overlapping: the whole width
  expect(d.width).toBeGreaterThan(col.width - 16);
  expect(d.x + d.width).toBeLessThanOrEqual(col.x + col.width - 9); // no block goes into the margin
  // hover lifts a block over the ones around it
  await one("Khối dài đầu ngày").hover({ position: { x: 6, y: 100 } });
  expect(await one("Khối dài đầu ngày").evaluate((el) => getComputedStyle(el).zIndex)).toBe("4");
  // the text starts at the top of the block, also for another person's event
  const top = (loc: Locator) => loc.first().evaluate((el) => { const r = el.getBoundingClientRect(); const t = el.querySelector("span")!.getBoundingClientRect(); return t.top - r.top; });
  expect(await top(one("Khối dài đầu ngày"))).toBeLessThan(8);
  expect(await top(page.getByTestId("cal-person-event").filter({ hasText: "Họp của Minh" }))).toBeLessThan(8);
  await leadS.shot("lich-xep-chong");
  // two cards on the background: the side card and the grid card, with a gap, and room at the edges
  const side = await box(page.getByLabel("Lịch", { exact: true }));
  const main = await box(page.getByTestId("calendar-main"));
  expect(main.x - (side.x + side.width)).toBeGreaterThanOrEqual(8);
  expect(await page.getByTestId("calendar-main").evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  expect(await page.getByLabel("Lịch", { exact: true }).evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  const vw = page.viewportSize()!.width;
  expect(vw - (main.x + main.width)).toBeGreaterThanOrEqual(8);
});

test("lưới mở ở 7:30: mở lần đầu, tải lại, đi từ trang khác sang; đổi tuần thì giữ chỗ; tên khoảng ngày nằm giữa hai mũi tên (10U-H)", async () => {
  const page = leadS.page;
  await fakeCalendar(page);
  const top = () => page.getByTestId("cal-scroll").evaluate((el) => el.scrollTop - (parseFloat(getComputedStyle(el).paddingTop) + (450 / 60) * 56));
  await page.goto("/lich");
  await expect(page.getByTestId("cal-scroll")).toBeVisible();
  await expect.poll(async () => Math.abs(await top())).toBeLessThanOrEqual(2);
  await leadS.shot("lich-730");
  await page.reload();
  await expect(page.getByTestId("cal-scroll")).toBeVisible();
  await expect.poll(async () => Math.abs(await top())).toBeLessThanOrEqual(2);
  await page.goto("/workhub");
  await page.getByRole("link", { name: "Lịch" }).first().click();
  await expect(page.getByTestId("cal-scroll")).toBeVisible();
  await expect.poll(async () => Math.abs(await top())).toBeLessThanOrEqual(2);
  // The user's own scroll stays when the week changes.
  await page.getByTestId("cal-scroll").evaluate((el) => { el.scrollTop = 300; });
  await page.getByRole("button", { name: "Kỳ sau" }).click();
  await page.waitForTimeout(500);
  expect(await page.getByTestId("cal-scroll").evaluate((el) => el.scrollTop)).toBe(300);
  // The title sits between the two arrows and the arrows do not move from week to week.
  const x = async (name: string) => (await page.getByRole("button", { name }).boundingBox())!.x;
  const t = (await page.getByTestId("cal-title").boundingBox())!;
  expect(await x("Kỳ trước")).toBeLessThan(t.x);
  expect(await x("Kỳ sau")).toBeGreaterThan(t.x + t.width - 1);
  const before = await x("Kỳ sau");
  await page.getByRole("button", { name: "Kỳ sau" }).click();
  expect(Math.abs((await x("Kỳ sau")) - before)).toBeLessThanOrEqual(1);
});

test("khay Việc chưa xếp lịch: ở cột trái, kéo vào một giờ đặt Lịch làm, vào giờ nghỉ trưa thì báo lỗi, ẩn khi tắt Việc Workhub (bỏ Lịch ở Workhub, 18/12)", async () => {
  const page = leadS.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  const me = await new ApiClient(API).login(email("lead"), PASSWORD());
  const A = `Khay A ${RUN}`;
  const B = `Khay B ${RUN}`;
  const a = await me.call<{ id: string }>("POST", "/workspace/tasks", { name: A, assignee_id: leadId, priority: "high" });
  await me.call("POST", "/workspace/tasks", { name: B, assignee_id: leadId, priority: "low" });
  await fakeCalendar(page, { items: [] });
  await page.goto("/lich");
  await page.getByRole("radio", { name: "Tuần", exact: true }).click();
  const tray = page.getByTestId("cal-tray");
  await expect(tray).toBeVisible();
  await expect(tray.getByTestId("cal-tray-task").filter({ hasText: A })).toBeVisible();
  // left column: a frame pinned at the bottom, under the calendar groups
  const yTray = (await tray.boundingBox())!.y;
  expect((await page.getByTestId("mini-month").boundingBox())!.y).toBeLessThan(yTray);
  expect((await page.getByTestId("calendar-list").boundingBox())!.y).toBeLessThan(yTray);
  expect((await page.getByTestId("cal-tray-list").boundingBox())!.height).toBeLessThanOrEqual(129);
  await leadS.shot("khay-chua-ngay");
  // lunch: refused with the reason, the task stays in the tray
  await page.getByTestId("cal-scroll").evaluate((el) => { el.scrollTop = 8 * 56; });
  const row = tray.getByTestId("cal-tray-task").filter({ hasText: A });
  const col = (await page.getByTestId(`cal-day-${today}`).boundingBox())!;
  await dragToPoint(page, row, col.x + col.width / 2, col.y + 12.5 * 56);
  await expect(page.getByText(/Nghỉ trưa .*: không đặt việc/)).toBeVisible();
  await expect(row).toBeVisible();
  // a time slot: Lịch làm is set and the task leaves the tray
  await dragToPoint(page, row, col.x + col.width / 2, col.y + 10 * 56);
  await expect(async () => {
    const t = await me.call<{ plan_start: string | null }>("GET", `/workspace/tasks/${a.id}`);
    expect(t.plan_start).not.toBeNull();
  }).toPass({ timeout: 8000 });
  await expect(tray.getByTestId("cal-tray-task").filter({ hasText: A })).toHaveCount(0);
  // the tray hides with the tick of Việc Workhub
  await page.getByTestId("tasks-tick").uncheck();
  await expect(page.getByTestId("cal-tray")).toHaveCount(0);
  await page.getByTestId("tasks-tick").check();
  await expect(page.getByTestId("cal-tray")).toBeVisible();
});

test("khay có cả việc có hạn: quá hạn trước, hạn gần, không hạn cuối; hạn hiện bên phải (quá hạn đỏ); kéo vào giờ chỉ đặt Lịch làm, Hạn giữ nguyên", async () => {
  const page = leadS.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  const me = await new ApiClient(API).login(email("lead"), PASSWORD());
  const day = (n: number) => new Date(new Date(`${today}T12:00:00+07:00`).getTime() + n * 86400_000).toISOString().slice(0, 10);
  const N = (x: string) => `Khay ${x} ${RUN}`;
  const mk = (x: string, extra: Record<string, unknown>) => me.call<{ id: string }>("POST", "/workspace/tasks", { name: N(x), assignee_id: leadId, ...extra });
  await mk("không hạn", {});
  await mk("xa", { due_date: day(9) });
  const late = await mk("quá hạn", { due_date: day(-2) });
  await mk("gần", { due_date: day(1) });
  expect((await me.call<{ due_date: string | null }>("GET", `/workspace/tasks/${late.id}`)).due_date).toBe(day(-2));
  await fakeCalendar(page, { items: [] });
  await page.goto("/lich");
  await page.getByRole("radio", { name: "Tuần", exact: true }).click();
  const tray = page.getByTestId("cal-tray");
  const rows = tray.getByTestId("cal-tray-task").filter({ hasText: RUN });
  await expect(rows.first()).toBeVisible();
  const names = (await rows.allInnerTexts()).map((x) => x.split("\n")[0]!.replace(` ${RUN}`, "").trim());
  const want = ["Khay quá hạn", "Khay gần", "Khay xa", "Khay không hạn"];
  expect(names.filter((x) => want.includes(x))).toEqual(want);
  const lateRow = rows.filter({ hasText: "quá hạn" });
  await expect(lateRow.locator(".text-bad")).toHaveCount(1); // the late deadline is red, on the right of the row
  await expect(rows.filter({ hasText: "không hạn" }).locator(".tabular-nums")).toHaveCount(0);
  await leadS.shot("h-khay-han");
  // a drop on a time slot only sets Lịch làm; the deadline (past the day of the drop or not) stays
  await page.getByTestId("cal-scroll").evaluate((el) => { el.scrollTop = 8 * 56; });
  const col = (await page.getByTestId(`cal-day-${today}`).boundingBox())!;
  await dragToPoint(page, lateRow, col.x + col.width / 2, col.y + 10 * 56);
  await expect(async () => {
    const t = await me.call<{ plan_start: string | null; due_date: string | null }>("GET", `/workspace/tasks/${late.id}`);
    expect(t.plan_start).not.toBeNull();
    expect(t.due_date).toBe(day(-2));
  }).toPass({ timeout: 8000 });
  await expect(rows.filter({ hasText: "quá hạn" })).toHaveCount(0);
});

test("khay Việc chưa xếp lịch trong khung đáy cột trái: 12 việc + 8 lịch không làm cột cuộn, kéo việc thứ 10 vào lưới được, gập còn một hàng", async () => {
  const page = leadS.page;
  const me = await new ApiClient(API).login(email("lead"), PASSWORD());
  const names: string[] = [];
  for (let i = 1; i <= 12; i++) { names.push(`Khung ${String(i).padStart(2, "0")} ${RUN}`); await me.call("POST", "/workspace/tasks", { name: names[i - 1], assignee_id: leadId }); }
  const colors = ["#4285f4", "#0b8043", "#d50000", "#8e24aa", "#f4511e", "#039be5", "#616161", "#e67c73"];
  const cals = colors.map((c, i) => ({ id: i === 0 ? "primary" : `c${i}`, summary: i === 0 ? "Lịch của tôi" : `Lịch phụ ${i}`, primary: i === 0, color: c, selected: true, owned: i < 2 }));
  await fakeCalendar(page, { items: [], cals });
  for (const [size, shot] of [[{ width: 1440, height: 900 }, "h-khay-khung-1440"], [{ width: 1280, height: 720 }, "h-khay-khung-1280"]] as const) {
    await page.setViewportSize(size);
    await page.goto("/lich");
    await page.getByRole("radio", { name: "Tuần", exact: true }).click();
    const tray = page.getByTestId("cal-tray");
    await expect(tray).toBeVisible();
    const m = await page.getByRole("complementary", { name: "Lịch" }).evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
    expect(m.sh).toBeLessThanOrEqual(m.ch + 1);
    const tb = (await tray.boundingBox())!;
    expect(tb.y + tb.height).toBeLessThanOrEqual(size.height);
    expect((await page.getByTestId("cal-tray-list").boundingBox())!.height).toBeLessThanOrEqual(129);
    await leadS.shot(shot);
  }
  // the 10th row: scroll the tray list to it, then drag it into a time slot
  const row = page.getByTestId("cal-tray-task").filter({ hasText: names[9]! });
  await row.scrollIntoViewIfNeeded();
  const col = (await page.getByTestId(`cal-day-${today}`).boundingBox())!;
  await page.getByTestId("cal-scroll").evaluate((el) => { el.scrollTop = 8 * 56; });
  await dragToPoint(page, row, col.x + col.width / 2, col.y + 10 * 56);
  await expect(page.getByTestId("cal-tray-task").filter({ hasText: names[9]! })).toHaveCount(0, { timeout: 8000 });
  // fold: only the header row is left
  await page.getByTestId("cal-tray").getByTestId("group-fold").click();
  expect((await page.getByTestId("cal-tray").boundingBox())!.height).toBeLessThan(60);
  await leadS.shot("h-khay-gap");
  await page.getByTestId("cal-tray").getByTestId("group-fold").click();
});

async function dragToPoint(page: Page, from: Locator, x: number, y: number) {
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 });
  await page.mouse.move(x, y, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

for (const [hm, how] of [["20:30", "button"], ["22:30", "button"], ["02:00", "button"], ["22:30", "slot"]] as const) {
  test(`tạo sự kiện lúc ${hm} (${how === "button" ? "nút Tạo" : "bấm ô 22h"}): hộp nằm trong màn hình, đứng yên, nút Lưu bấm được`, async () => {
    const page = leadS.page;
    await page.clock.setSystemTime(new Date(`${today}T${hm}:00+07:00`));
    const calls = await fakeCalendar(page);
    await page.goto("/lich");
    await page.getByRole("radio", { name: "Tuần", exact: true }).click();
    if (how === "button") await page.getByTestId("calendar-create").click();
    else {
      const col = page.getByTestId(`cal-day-${today}`);
      await page.getByTestId("cal-scroll").evaluate((e) => { e.scrollTop = e.scrollHeight; });
      const b = (await col.boundingBox())!;
      const sc = (await page.getByTestId("cal-scroll").boundingBox())!;
      await page.mouse.click(b.x + 20, sc.y + sc.height - 30);
    }
    const box = page.getByTestId("quick-create");
    await expect(box).toBeVisible();
    const vh = page.viewportSize()!.height;
    const inView = async () => { const r = (await box.boundingBox())!; return r.y >= 0 && r.y + r.height <= vh; };
    await expect.poll(inView).toBe(true);
    await page.waitForTimeout(400); // the box has settled (fade-in)
    const still = (await box.boundingBox())!;
    await page.waitForTimeout(600);
    expect(await box.boundingBox()).toEqual(still); // does not jump
    await page.getByTestId("cal-scroll").evaluate((e) => { e.scrollTop = 0; }); // the block scrolls out of sight: the box stays on screen
    await expect.poll(inView).toBe(true);
    await page.getByTestId("quick-title").fill(`Sự kiện ${hm}`);
    await page.getByTestId("quick-save").click();
    await expect.poll(() => calls.find((c) => c.method === "POST" && c.path === "/events")).toBeTruthy();
  });
}
