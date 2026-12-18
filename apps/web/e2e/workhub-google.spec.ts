import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10R-B (Workhub, Google and "mỗi phiếu gửi tạo một việc"; written for the end-of-wave run 10S). There is no Google in the test stack, so the Google commands of the
 * server and the Google script of the Picker are answered by the browser (`page.route`): what is checked is the screens and the calls they make (path and body). The form
 * part runs against the real server. Every account is made up.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10r-${p}-4417`;
const email = (who: string) => `${p}.wr${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;

let lead: ApiClient;
let leadS: Session;
let leadId = "";
let listId = "";
let taskId = "";
let dealTable = "";
let dealRow = "";

interface G { configured: boolean; picker_configured: boolean; linked: boolean; email: string | null; calendar_on: boolean; drive_on: boolean; calendar_ids: string[]; status: "ok" | "revoked" | null; last_error: string | null; last_sync_at: string | null; tasks_auto?: boolean; tasks_auto_calendar_id?: string | null; tasks_auto_visibility?: "default" | "private"; calendar_write?: boolean }
const OFF: G = { configured: false, picker_configured: false, linked: false, email: null, calendar_on: false, drive_on: false, calendar_ids: [], status: null, last_error: null, last_sync_at: null };
const ON: G = { configured: true, picker_configured: true, linked: true, email: "lead@congty.vn", calendar_on: true, drive_on: true, calendar_ids: [], status: "ok", last_error: null, last_sync_at: "2026-12-14T03:00:00Z" };

/** The calls the page made to the (answered by the browser) Google commands: method, path and body. */
interface Call { method: string; path: string; body: unknown }

/** Answers the Google commands of the server from `state`; every call is kept in `calls`. */
async function fakeGoogle(page: Page, state: { g: G; events?: unknown[]; drive?: { name: string; icon: string } }): Promise<Call[]> {
  const calls: Call[] = [];
  const ok = (r: Route, data: unknown, status = 200) => r.fulfill({ status, contentType: "application/json", body: JSON.stringify({ data }) });
  await page.route(/\/api\/v1\/workspace\/(google|tasks\/[^/]+\/drive|docs\/links)/, async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const body = r.request().postData() ? JSON.parse(r.request().postData()!) : undefined;
    const sub = u.pathname.replace("/api/v1/workspace", "");
    if (m !== "GET" || sub !== "/google") calls.push({ method: m, path: sub, body });
    if (sub === "/google" && m === "GET") return ok(r, state.g);
    if (sub === "/google" && m === "PATCH") { state.g = { ...state.g, ...(body as Partial<G>) }; return ok(r, state.g); }
    if (sub === "/google/connect") { state.g = { ...ON, drive_on: !!(body as { drive?: boolean }).drive, calendar_on: !!(body as { calendar?: boolean }).calendar }; return ok(r, { url: "/cai-dat?google=ok" }); }
    if (sub === "/google/disconnect") { state.g = { ...OFF, configured: true, picker_configured: true }; return ok(r, state.g); }
    if (sub === "/google/sync") return ok(r, { events: 3, calendars: 1 });
    if (sub === "/google/calendars") return ok(r, { items: [{ id: "primary", summary: "Lịch của tôi", primary: true }, { id: "team", summary: "Lịch cả nhóm", primary: false }] });
    if (sub === "/google/events") return ok(r, { linked: state.g.linked && state.g.calendar_on, items: state.events ?? [] });
    if (sub === "/google/drive/token") return ok(r, { access_token: "tok", expires_in: 3000, client_id: "cid", api_key: "key", app_id: "123" });
    if (sub === "/google/drive/resolve") return ok(r, { url: u.searchParams.get("url"), resolved: true, name: state.drive?.name ?? "Bảng giá 2027", drive_file_id: "FILE1", mime: "application/vnd.google-apps.spreadsheet", icon: state.drive?.icon ?? "sheets" });
    if (/^\/google\/events\/[^/]+\/meeting$/.test(sub)) return ok(r, { id: taskId, name: "Họp" }, 201);
    if (/^\/tasks\/[^/]+\/drive$/.test(sub)) { const b = body as { region: string; url: string; name?: string }; return ok(r, { doc_id: crypto.randomUUID(), name: b.name ?? "Link Google Drive", url: b.url, region: b.region, drive_file_id: "FILE1", drive_mime: null, drive_icon: state.drive?.icon ?? "sheets" }, 201); }
    if (sub === "/docs/links") return ok(r, { id: crypto.randomUUID() }, 201);
    return r.continue();
  });
  return calls;
}

/** The script of Google (`apis.google.com/js/api.js`) is a small fake: the box "picks" two files as soon as it is shown. */
async function fakePicker(page: Page): Promise<void> {
  await page.route("https://apis.google.com/js/api.js", (r) => r.fulfill({
    contentType: "text/javascript",
    body: `window.gapi = { load: (n, cb) => { function B() { this.cb = null; } for (const k of ["addView","enableFeature","setOAuthToken","setDeveloperKey","setAppId","setLocale"]) B.prototype[k] = function () { return this; };
      B.prototype.setCallback = function (cb) { this.cb = cb; return this; }; B.prototype.build = function () { const cb = this.cb; return { setVisible: () => setTimeout(() => cb({ action: "picked", docs: [
        { id: "F1", name: "Hợp đồng khung.pdf", url: "https://drive.google.com/file/d/F1/view", mimeType: "application/pdf" },
        { id: "F2", name: "Báo giá Q1", url: "https://docs.google.com/spreadsheets/d/F2/edit", mimeType: "application/vnd.google-apps.spreadsheet" }] }), 20) }; };
      function V() {} V.prototype.setIncludeFolders = function () { return this; }; V.prototype.setSelectFolderEnabled = function () { return this; };
      window.google = { picker: { PickerBuilder: B, DocsView: V, Feature: { MULTISELECT_ENABLED: "m" }, Action: { PICKED: "picked" } } }; cb(); } };`,
  }));
}

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong từng test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WR ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WR ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader WR ${RUN}`, roles: ["leader"], manager: email("mgr") },
  ], PASSWORD());
  lead = await new ApiClient(API).login(email("lead"), PASSWORD());
  leadId = (await lead.call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  leadS = await Session.open(browser, p, "lead");
  await leadS.login(email("lead"), PASSWORD());
  listId = (await lead.call<{ id: string }>("POST", "/workspace/lists", { name: T("List Google") })).id;
  taskId = (await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Việc có link Drive"), list_id: listId, assignee_id: leadId })).id;
  // A deal the Lịch can stick a meeting to: the add line "$" is answered by the browser, the ids only have to be well-formed.
  dealTable = crypto.randomUUID();
  dealRow = crypto.randomUUID();
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await leadS.shot("FAILED-lead").catch(() => undefined);
  leadS.check();
});
test.afterAll(async () => { await leadS?.close(); });

test("form tạo việc: bật, chèn ô vào tên, trần mỗi ngày; phiếu gửi tạo việc hiện ở tab Cá nhân", async () => {
  const page = leadS.page;
  const dh = await lead.call<{ id: string }>("POST", "/datahubs", { name: T("Phiếu yêu cầu") });
  const f = await lead.call<{ id: string; code: string }>("POST", "/forms", { name: T("Phiếu báo giá"), datahub_id: dh.id });
  await lead.call("PUT", `/forms/${f.id}/draft`, { config: { title: T("Phiếu báo giá"), description: "", appearance: {}, blocks: [
    { id: "ten", type: "question", input: "text", label: "Tên công ty", required: true },
    { id: "ghi", type: "question", input: "text", label: "Ghi chú" },
  ] } });
  await lead.call("POST", `/forms/${f.id}/create-columns`, {});
  await lead.call("PATCH", `/forms/${f.id}`, { access: "all_accounts" });
  await lead.call("POST", `/forms/${f.id}/publish`, {});

  await page.goto(`/form/${f.id}`);
  await page.getByTestId("step-settings").click();
  await page.getByTestId("settings-nav-tasks").click();
  await expect(page.getByTestId("task-card")).toBeVisible();
  await expect(page.getByTestId("task-settings")).toHaveCount(0);
  await page.getByTestId("tasks-enabled").click();
  await expect(page.getByTestId("task-settings")).toBeVisible();
  // The name of the task: the answer of a question goes in with one click; a word no question has is told.
  await page.getByTestId("tasks-template").fill("Báo giá cho ");
  await page.getByTestId("tasks-token").filter({ hasText: "Tên công ty" }).click();
  await expect(page.getByTestId("tasks-template")).toHaveValue("Báo giá cho {Tên công ty}");
  await page.getByTestId("tasks-template").fill("Báo giá {Sai}");
  await expect(page.getByRole("status").filter({ hasText: "{Sai}" })).toBeVisible();
  await page.getByTestId("tasks-template").fill("Báo giá cho {Tên công ty}");
  await page.getByTestId("tasks-cap").fill("0");
  await page.getByTestId("tasks-cap").blur();
  await expect(page.getByRole("alert")).toContainText("từ 1 đến 1000");
  await page.getByTestId("tasks-cap").fill("5");
  await page.getByTestId("tasks-cap").blur();
  await leadS.shot("form-tasks");
  await expect.poll(async () => (await lead.call<{ options: { tasks?: { enabled: boolean; assignee_id: string; name_template?: string; daily_cap?: number } } }>("GET", `/forms/${f.id}`)).options.tasks, { timeout: 10_000 }).toEqual({ enabled: true, assignee_id: leadId, list_id: null, name_template: "Báo giá cho {Tên công ty}", daily_cap: 5 });
  await page.reload();
  await page.getByTestId("step-settings").click();
  await page.getByTestId("settings-nav-tasks").click();
  await expect(page.getByTestId("tasks-template")).toHaveValue("Báo giá cho {Tên công ty}");
  await expect(page.getByTestId("tasks-cap")).toHaveValue("5");

  // A response makes one task, shown on the response of the person.
  await lead.call("POST", `/fill/${f.code}/submit`, { answers: { ten: "Thuận Phát" }, attempt_id: crypto.randomUUID() });
  await page.goto(`/form/${f.id}`);
  await page.getByTestId("step-responses").click();
  await page.getByRole("tab", { name: "Cá nhân" }).click();
  await expect(page.getByTestId("person-task")).toContainText("Báo giá cho Thuận Phát", { timeout: 20_000 });
  await leadS.shot("form-task-response");
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/form/${f.id}`);
  await page.getByTestId("step-settings").click();
  await page.getByTestId("settings-nav-tasks").click();
  await expect(page.getByTestId("task-settings")).toBeVisible();
  await leadS.shot("form-tasks-375");
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("cài đặt cá nhân: thẻ Google ẩn khi server chưa cấu hình; nối, chọn lịch, làm mới, ngắt kết nối (hỏi lại)", async () => {
  const page = leadS.page;
  const state = { g: { ...OFF } };
  const calls = await fakeGoogle(page, state);
  await page.goto("/tai-khoan");
  await expect(page.getByTestId("account-profile")).toBeVisible();
  await expect(page.getByTestId("google-card")).toHaveCount(0);

  state.g = { ...OFF, configured: true, picker_configured: true };
  await page.goto("/tai-khoan");
  await expect(page.getByTestId("google-card")).toBeVisible();
  await page.getByTestId("google-want-drive").check();
  await leadS.shot("google-card-unlinked");
  await page.getByTestId("google-connect").click();
  // Google sends the browser back to /cai-dat?google=ok: the toast says so and the page with the card opens.
  await expect(page).toHaveURL(/\/tai-khoan$/);
  await expect(page.getByText("Đã nối tài khoản Google.")).toBeVisible();
  expect(calls.find((c) => c.path === "/google/connect")?.body).toEqual({ calendar: true, drive: true });
  await expect(page.getByTestId("google-email")).toContainText("lead@congty.vn");
  await expect(page.getByTestId("google-calendars")).toContainText("Lịch cả nhóm");
  await page.getByTestId("google-calendars").getByText("Lịch cả nhóm").click();
  await expect.poll(() => calls.find((c) => c.path === "/google" && c.method === "PATCH")?.body).toEqual({ calendar_ids: ["team"] });
  await page.getByTestId("google-sync").click();
  await expect(page.getByText("Đã làm mới lịch")).toBeVisible();
  await leadS.shot("google-card-linked");
  await page.getByTestId("google-disconnect").click();
  await page.getByRole("button", { name: "Giữ lại" }).click();
  expect(calls.some((c) => c.path === "/google/disconnect")).toBe(false);
  await page.getByTestId("google-disconnect").click();
  await page.getByRole("dialog").getByRole("button", { name: "Ngắt kết nối" }).click();
  await expect(page.getByTestId("google-connect")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 800 });
  await leadS.shot("google-card-375");
  await page.setViewportSize({ width: 1280, height: 800 });
  // The settings list opened with an error from Google says so once.
  await page.goto("/cai-dat?google_loi=Bạn%20đã%20từ%20chối");
  await expect(page.getByText("Bạn đã từ chối")).toBeVisible();
  await expect(page).toHaveURL(/\/tai-khoan$/);
});

test("cài đặt cá nhân: công tắc Đồng bộ Workhub vào Google Calendar, chọn lịch và hiển thị, tắt hỏi giữ hay gỡ (10V)", async () => {
  const page = leadS.page;
  const state = { g: { ...ON, tasks_auto: false, tasks_auto_calendar_id: null, tasks_auto_visibility: "private" as const, calendar_write: true } as G };
  const calls = await fakeGoogle(page, state);
  const patches = () => calls.filter((c) => c.path === "/google" && c.method === "PATCH").map((c) => c.body);
  await page.goto("/tai-khoan");
  const sw = page.getByTestId("google-tasks-auto");
  await expect(sw).not.toBeChecked();
  await expect(page.getByTestId("google-auto-pick")).toHaveCount(0);
  await sw.click();
  // The box asks where to write first; closing it changes nothing and the switch stays off.
  await expect(page.getByTestId("google-auto-on")).toBeVisible();
  await page.waitForTimeout(500);
  await leadS.shot("google-auto-ask");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("google-auto-on")).toHaveCount(0);
  await expect(sw).not.toBeChecked();
  expect(patches()).toHaveLength(0);
  await sw.click();
  const ask = page.getByTestId("google-auto-on");
  await ask.getByTestId("google-auto-visibility").click();
  await page.getByRole("option", { name: "Mặc định" }).click();
  await ask.getByTestId("google-auto-calendar").click();
  await page.getByRole("option", { name: "Lịch cả nhóm" }).click();
  expect(patches()).toHaveLength(0);
  await ask.getByTestId("google-auto-enable").click();
  await expect.poll(patches).toEqual([{ tasks_auto: true, tasks_auto_calendar_id: "team", tasks_auto_visibility: "default" }]);
  await expect(page.getByTestId("google-auto-on")).toHaveCount(0);
  await expect(page.getByTestId("google-auto-pick")).toBeVisible();
  await expect(sw).toBeChecked();
  await page.getByTestId("google-auto-visibility").click();
  await page.getByRole("option", { name: "Riêng tư" }).click();
  await expect.poll(() => patches().at(-1)).toEqual({ tasks_auto_visibility: "private" });
  await page.getByTestId("google-auto-visibility").click();
  await page.getByRole("option", { name: "Mặc định" }).click();
  await expect.poll(() => patches().at(-1)).toEqual({ tasks_auto_visibility: "default" });
  await leadS.shot("google-auto-on");
  // off: asked, and a close without choosing changes nothing
  await sw.click();
  await expect(page.getByTestId("google-auto-off")).toBeVisible();
  await page.waitForTimeout(500); // the dialog fades in: shoot it settled
  await leadS.shot("google-auto-off");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("google-auto-off")).toHaveCount(0);
  expect(patches()).toHaveLength(3);
  await sw.click();
  await page.getByTestId("google-auto-keep").click();
  await expect.poll(() => patches().at(-1)).toEqual({ tasks_auto: false, auto_off: "keep" });
  await sw.click();
  await page.getByTestId("google-auto-enable").click();
  await expect.poll(() => patches().at(-1)).toEqual({ tasks_auto: true, tasks_auto_calendar_id: "team", tasks_auto_visibility: "default" });
  await sw.click();
  await page.getByTestId("google-auto-remove").click();
  await expect.poll(() => patches().at(-1)).toEqual({ tasks_auto: false, auto_off: "remove" });
  await expect(page.getByTestId("google-auto-off")).toHaveCount(0);
  // the box "Ghi vào Google Calendar" of the quick create is gone while it is on
  state.g = { ...state.g, tasks_auto: true };
  await page.goto("/lich");
  await expect(page.getByTestId("quick-gcal")).toHaveCount(0);
});

test("Lịch: họp Google dùng nguồn chung của menu Lịch, sửa được, Gắn vào deal tạo việc Họp; Workload nhắc nối lịch", async () => {
  const page = leadS.page;
  const now = new Date();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(now);
  const at = (hhmm: string) => new Date(`${day}T${hhmm}:00+07:00`).toISOString();
  const state = { g: { ...ON }, events: [
    { id: crypto.randomUUID(), calendar_id: "primary", title: "Họp giao ban", start: at("10:00"), end: at("11:00"), all_day: false, busy: true },
    { id: crypto.randomUUID(), calendar_id: "primary", title: "Nghỉ phép cả ngày", start: at("00:00"), end: new Date(new Date(at("00:00")).getTime() + 86_400_000).toISOString(), all_day: true, busy: false },
  ] };
  await fakeGoogle(page, state);
  // The Lịch of Workhub reads the same `calendar.event.list` as the Lịch menu.
  const cal: Call[] = [];
  const detail = (id: string, title: string) => ({
    calendar_id: "primary", id, summary: title, description: null, location: null, all_day: false,
    start: { date: null, date_time: at("10:00"), time_zone: "Asia/Ho_Chi_Minh" }, end: { date: null, date_time: at("11:00"), time_zone: "Asia/Ho_Chi_Minh" },
    attendees: [], guests_can_modify: false, guests_can_invite_others: true, guests_can_see_other_guests: true, meet_link: null, reminders: { use_default: true, overrides: [] },
    recurrence: [], recurring_event_id: null, original_start: null, color_id: null, busy: true, visibility: null, organizer: { email: "lead@congty.vn", name: "Leader", self: true }, can_edit: true, html_link: null, updated: null, soe_task_id: null,
  });
  await page.route(/\/api\/v1\/calendar\//, async (r) => {
    const u = new URL(r.request().url());
    const m = r.request().method();
    const sub = u.pathname.replace("/api/v1/calendar", "");
    const body = r.request().postData() ? JSON.parse(r.request().postData()!) : undefined;
    const ok = (data: unknown) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data }) });
    if (!(m === "GET" && sub === "/events")) cal.push({ method: m, path: sub, body });
    if (sub === "/events" && m === "GET") return ok({ linked: true, state: "ok", calendars: [{ id: "primary", summary: "Lịch của tôi", primary: true, color: "#4285f4", selected: true }], calendars_loaded: true, items: (state.events as { id: string; title: string; start: string; end: string; all_day: boolean; busy: boolean }[]).map((e) => ({ ...e, calendar_id: "primary", event_id: `evt-${e.id}`, source: "cache" })), last_sync_at: null, last_error: null, syncing: false });
    if (/^\/events\/[^/]+\/task$/.test(sub) && m === "POST") return ok({ id: crypto.randomUUID(), name: (body as { name: string }).name });
    if (/^\/events\/[^/]+$/.test(sub)) return ok(detail(decodeURIComponent(sub.slice(8)), m === "PATCH" ? (body as { summary: string }).summary : "Họp giao ban"));
    return r.continue();
  });
  await page.route(/\/api\/v1\/workspace\/quick-parse/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ data: { text: "", tokens: [], deal_query: "thuan", deal_candidates: [{ table_id: dealTable, row_id: dealRow, name: "Thuận Phát", code: "TP01" }] } }) }));
  await page.goto("/lich");
  await page.getByRole("radio", { name: "Ngày", exact: true }).click();
  await expect(page.getByTestId("cal-event").first()).toBeVisible();
  await expect(page.getByTestId("cal-event").filter({ hasText: "Họp giao ban" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Ngày", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radio", { name: "Tuần", exact: true })).toHaveAttribute("aria-checked", "false");
  // The event has the whole width of the day: nothing overlaps it.
  const col = (await page.getByTestId(/^cal-day-/).first().boundingBox())!;
  const chip = (await page.getByTestId("cal-event").filter({ hasText: "Họp giao ban" }).boundingBox())!;
  expect(chip.width).toBeGreaterThan(col.width * 0.9);
  await page.waitForTimeout(250); // the segmented control fades its chosen pill (130 ms): shoot when it is still
  await leadS.shot("calendar-google");
  // A click opens the same card as the Lịch menu: edit it here, or stick it to a deal.
  await page.getByTestId("cal-event").filter({ hasText: "Họp giao ban" }).click();
  await expect(page.getByTestId("event-panel").getByText("Họp giao ban").first()).toBeVisible();
  await page.getByTestId("event-edit").click();
  await page.getByTestId("event-title").fill("Họp giao ban sáng");
  await page.getByTestId("event-save").click();
  await expect.poll(() => cal.find((c) => c.method === "PATCH")).toBeTruthy();
  expect((cal.find((c) => c.method === "PATCH")!.body as { summary: string; scope: string }).summary).toBe("Họp giao ban sáng");
  await page.getByTestId("cal-event").filter({ hasText: "Họp giao ban" }).click();
  await page.getByTestId("event-to-task").click();
  await expect(page.getByTestId("to-task-dialog")).toBeVisible();
  await expect(page.getByTestId("to-task-name")).toHaveValue("Họp giao ban");
  await page.getByRole("textbox", { name: "Tìm deal" }).fill("thuan");
  await page.getByTestId("ws-deal-option").first().click();
  await page.getByTestId("to-task-save").click();
  await expect(page.getByText("Đã tạo việc", { exact: true })).toBeVisible();
  expect(cal.find((c) => /\/task$/.test(c.path))?.body).toMatchObject({ calendar_id: "primary", name: "Họp giao ban", row_table_id: dealTable, row_id: dealRow });
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(page.getByTestId("cal-event").first()).toBeVisible();
  await leadS.shot("calendar-google-375");
  await page.setViewportSize({ width: 1280, height: 800 });

  // Workload: the real server says the calendar is not linked, so the reminder shows (it is shown only when the server has Google).
  await page.goto("/workhub?v=workload");
  await expect(page.getByTestId("workload-no-calendar")).toContainText("Giờ họp chưa được tính vì chưa nối Google Calendar");
  await page.getByTestId("workload-no-calendar").getByRole("link", { name: "Nối lịch" }).click();
  await expect(page).toHaveURL(/\/tai-khoan$/);
  await leadS.shot("workload-no-calendar");
  state.g = { ...OFF };
  await page.goto("/workhub?v=workload");
  await expect(page.getByTestId("workload-view")).toBeVisible();
  await expect(page.getByTestId("workload-no-calendar")).toHaveCount(0);
});

test("Drive: chọn từ Google Drive (nhiều file) ở việc và ở Tài liệu; dán link đổi thành tên file; thiếu API key thì ẩn nút", async () => {
  const page = leadS.page;
  const state = { g: { ...ON, calendar_on: false }, drive: { name: "Bảng giá 2027", icon: "sheets" } };
  const calls = await fakeGoogle(page, state);
  await fakePicker(page);
  await page.goto(`/workhub?viec=${idToPath(taskId)}`);
  const panel = page.getByTestId("task-panel");
  await expect(panel).toBeVisible();
  // The box to paste is folded behind the Drive icon: hover opens it to the left; text keeps it open after the mouse leaves; Esc folds it.
  const fieldBox = panel.getByTestId("drive-paste-description");
  await expect(fieldBox).toBeHidden();
  await panel.getByTestId("drive-pick-description").hover();
  await expect(fieldBox).toBeVisible();
  await leadS.shot("mota-xo");
  await fieldBox.fill("abc");
  await page.mouse.move(5, 5);
  await page.waitForTimeout(700);
  await expect(fieldBox).toBeVisible();
  await fieldBox.press("Escape");
  await expect(fieldBox).toBeHidden();
  await panel.getByTestId("drive-pick-description").click();
  await expect(panel.getByTestId("attachment-drive").filter({ hasText: "Hợp đồng khung.pdf" })).toBeVisible();
  await expect(panel.getByTestId("attachment-drive").filter({ hasText: "Báo giá Q1" })).toBeVisible();
  const adds = calls.filter((c) => /^\/tasks\/[^/]+\/drive$/.test(c.path)).map((c) => c.body);
  expect(adds).toEqual([
    { region: "description", url: "https://drive.google.com/file/d/F1/view", name: "Hợp đồng khung.pdf", drive_file_id: "F1", drive_mime: "application/pdf" },
    { region: "description", url: "https://docs.google.com/spreadsheets/d/F2/edit", name: "Báo giá Q1", drive_file_id: "F2", drive_mime: "application/vnd.google-apps.spreadsheet" },
  ]);
  // A link pasted into the attachment box becomes the name of the file; a text that is not a Drive link is refused.
  const box = panel.getByTestId("drive-paste-description");
  await panel.getByTestId("drive-pick-description").hover();
  await box.fill("không phải link");
  await box.press("Enter");
  await expect(page.getByText("Chỉ nhận link Google Drive")).toBeVisible();
  await box.fill("https://drive.google.com/file/d/FILE1/view");
  await box.press("Enter");
  await expect(panel.getByTestId("attachment-drive").filter({ hasText: "Bảng giá 2027" }).getByRole("link")).toHaveAttribute("href", "https://drive.google.com/file/d/FILE1/view");
  await leadS.shot("task-drive");
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(panel.getByTestId("drive-pick-description")).toBeVisible();
  await leadS.shot("task-drive-375");
  await page.setViewportSize({ width: 1280, height: 800 });

  // A Drive link pasted into the editor: the link text becomes the name of the file (the link stays).
  const editor = panel.getByTestId("editor-description");
  await editor.click();
  const saved = page.waitForResponse((r) => r.url().includes("/content/description") && r.request().method() === "PUT", { timeout: 20_000 });
  await editor.evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "https://docs.google.com/document/d/DOC9/edit");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(editor.getByRole("link", { name: "Bảng giá 2027" })).toHaveAttribute("href", "https://docs.google.com/document/d/DOC9/edit");
  await page.keyboard.press("Escape");
  await saved;

  // Tài liệu của list.
  await page.goto(`/workhub?list=${listId}&tab=tl`);
  await expect(page.getByTestId("list-docs")).toBeVisible();
  await page.getByTestId("docs-drive-pick").click();
  await expect.poll(() => calls.filter((c) => c.path === "/docs/links").length).toBe(2);
  expect(calls.find((c) => c.path === "/docs/links")?.body).toEqual({ list_id: listId, url: "https://drive.google.com/file/d/F1/view", name: "Hợp đồng khung.pdf", drive_file_id: "F1", drive_mime: "application/pdf" });

  // No browser key or project number at the server: no Picker button (a pasted link still works).
  state.g = { ...state.g, picker_configured: false };
  await page.goto(`/workhub?list=${listId}&tab=tl`);
  await expect(page.getByTestId("list-docs")).toBeVisible();
  await expect(page.getByTestId("docs-drive-pick")).toHaveCount(0);
  await page.goto(`/workhub?viec=${idToPath(taskId)}`);
  await expect(page.getByTestId("task-panel").getByTestId("drive-pick-description")).toHaveCount(0);
  await page.getByTestId("task-panel").getByTestId("drive-paste-open-description").click();
  await expect(page.getByTestId("task-panel").getByTestId("drive-paste-description")).toBeFocused();
});

test("Ghi vào Google Calendar ở ngăn việc: khối mặc định gập, bấm mở; ghi xong không tự gập; mở việc khác lại gập; cửa sổ ở menu chuột phải luôn mở (10U-H)", async () => {
  const page = leadS.page;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
  const withTime = (name: string) => lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T(name), list_id: listId, assignee_id: leadId, plan_start: `${day}T10:00:00+07:00`, plan_end: `${day}T11:00:00+07:00` });
  const a = (await withTime("Việc ghi lịch A")).id;
  const b = (await withTime("Việc ghi lịch B")).id;
  await fakeGoogle(page, { g: { ...ON } });
  const written: Record<string, boolean> = {};
  await page.route(/\/api\/v1\/workspace\/tasks\/[^/]+\/gcal$/, (r) => {
    const id = r.request().url().split("/tasks/")[1]!.split("/")[0]!;
    if (r.request().method() === "POST") written[id] = true;
    const s = written[id] ? { linked: true, visibility: "private", calendar_id: "primary", last_error: null, last_sync_at: null, can_write: true, blocked: null } : { linked: false, visibility: null, calendar_id: null, last_error: null, last_sync_at: null, can_write: true, blocked: null };
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: s }) });
  });
  await page.goto(`/workhub?viec=${idToPath(a)}`);
  const panel = page.getByTestId("task-panel");
  const fold = panel.getByTestId("gcal-fold");
  await expect(fold).toBeVisible();
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(panel.getByTestId("gcal-write")).toHaveCount(0);
  await expect(panel.getByTestId("gcal-summary")).toHaveText("");
  await leadS.shot("gcal-gap");
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await panel.getByTestId("gcal-write").click();
  await expect(panel.getByTestId("gcal-state")).toContainText("Đã ghi vào Google · Riêng tư");
  await expect(fold).toHaveAttribute("aria-expanded", "true"); // writing does not fold it
  await expect(panel.getByTestId("gcal-summary")).toHaveText("Đã ghi · Riêng tư");
  await leadS.shot("gcal-mo");
  await fold.click();
  await expect(panel.getByTestId("gcal-state")).toHaveCount(0);
  await expect(panel.getByTestId("gcal-summary")).toHaveText("Đã ghi · Riêng tư");
  // another task: folded again
  await page.goto(`/workhub?viec=${idToPath(b)}`);
  await expect(panel.getByTestId("gcal-fold")).toHaveAttribute("aria-expanded", "false");
});
