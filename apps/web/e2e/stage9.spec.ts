import path from "node:path";
import { fromShort, toShort } from "@soe/shared";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName, chooseOption } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/** Stage 9D: Onboarding through the real screens. Two flows, invented accounts only. Desktop only (the 375px check opens its own phone-sized window). */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const PASSWORD = () => `Kiem-thu-9-${p}-5521`;
const email = (who: string) => `${p}.s9${who}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let lead: Session;
let user: Session;
let leadApi: ApiClient;
let sessions: Session[] = [];
let planId = "";
const USER_NAME = () => `Nhân sự 9 ${p}`;

/** Today in Vietnam, the Monday of this week (the plan starts there, so today is in week 1) and today's weekday (1 = Monday ... 7 = Sunday). */
const vnToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
const dayOfWeek = () => { const d = new Date(`${vnToday()}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };
const mondayOfWeek = () => new Date(new Date(`${vnToday()}T00:00:00Z`).getTime() - (dayOfWeek() - 1) * 86400000).toISOString().slice(0, 10);

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Stage 9D chỉ chạy ở desktop");
  const admin = await createAdmin(API, email("admin"), `Admin 9 ${p}`, PASSWORD(), ROOT);
  await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager 9 ${p}`, roles: ["manager"] },
      { email: email("lead"), name: `Leader 9 ${p}`, roles: ["leader"], manager: email("mgr") },
      { email: email("u1"), name: USER_NAME(), roles: ["user"], manager: email("mgr"), leader: email("lead") },
    ],
    PASSWORD(),
  );
  leadApi = await new ApiClient(API).login(email("lead"), PASSWORD());
  lead = await Session.open(browser, p, "lead");
  user = await Session.open(browser, p, "u1");
  sessions = [lead, user];
  await lead.login(email("lead"), PASSWORD());
  await user.login(email("u1"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => {
  for (const s of sessions) await s.close();
});

test("Leader gắn lộ trình mẫu cho nhân sự, sửa trong trình sửa; nhân sự tick việc, gửi Q&A, thấy Q&A 1/10", async () => {
  test.setTimeout(240_000);
  // The worker makes the sample plan of a new Leader within a minute.
  // The templates of the tree are the Manager's sample and the Leader's own; only the Leader's keeps the forms the Leader can see, so wait for THAT one (the worker builds them one after another).
  const leadId = ((await leadApi.call<{ user: { id: string } }>("GET", "/auth/me")).user.id);
  await expect.poll(async () => (await leadApi.call<{ owner_id: string }[]>("GET", "/onboarding/plans?scope=template")).some((x) => x.owner_id === leadId), { timeout: 150_000, intervals: [3000] }).toBe(true);
  // Pick the row by the plan id, not by its position: the worker may add the Manager's sample later and move the rows (that clone would have no forms).
  const ownPlanId = (await leadApi.call<{ id: string; owner_id: string }[]>("GET", "/onboarding/plans?scope=template")).find((x) => x.owner_id === leadId)!.id;

  const lp = lead.page;
  // Clone the sample (it keeps the forms, no new tables), then assign the clone from the same tab.
  await lp.goto("/onboarding/lo-trinh");
  await lp.getByRole("button", { name: "Mẫu", exact: true }).click();
  await lp.getByTestId("plan-row").filter({ has: lp.locator(`a[href$="/${toShort(ownPlanId)}"]`) }).getByTestId("plan-clone").click();
  await expect(lp.getByTestId("onb-editor")).toBeVisible();
  await lp.goto("/onboarding/lo-trinh");
  await lp.getByRole("button", { name: "Mẫu", exact: true }).click(); // a clone of a template is a template
  await lp.getByTestId("plan-row").filter({ hasText: "(bản sao)" }).first().getByTestId("plan-assign").click();
  await chooseOption(lp.getByTestId("assign-staff"), { label: USER_NAME() });
  await lp.getByTestId("assign-start").fill(mondayOfWeek());
  await lp.getByTestId("assign-ok").click();
  await expect(lp.getByTestId("onb-plan-view")).toBeVisible();
  planId = fromShort(/\/nhan-su\/([0-9A-Za-z]{22})/.exec(lp.url())![1]!);

  // The weekly Q&A item moves to today, so the person has something to do today (the editor of a running plan).
  // V1-F: the editor opens on the week board; the list mode (che=danh-sach) keeps the form of the old editor.
  await lp.goto(`/onboarding/lo-trinh/${planId}?che=danh-sach`);
  await expect(lp.getByTestId("onb-editor")).toBeVisible();
  const item = lp.locator('[data-testid="ed-item"]').filter({ has: lp.locator('input[value="Gửi câu hỏi Q&A trong tuần"]') }).first();
  await expect(item).toBeVisible();
  await chooseOption(item.locator('label:has(> span > span:text-is("Thứ")) [role="combobox"]'), String(dayOfWeek()));
  // One save is one request and one notice: the notice of the first save goes away (4 s) before the second save, so a second notice would show as two.
  let puts = 0;
  lp.on("request", (r) => { if (r.method() === "PUT" && /\/onboarding\/plans\/[^/]+$/.test(r.url())) puts++; });
  const saveOnce = async () => {
    const was = puts;
    await expect(lp.getByText("Đã lưu lộ trình.")).toHaveCount(0);
    await lp.getByTestId("plan-save").click();
    await expect(lp.getByText("Đã lưu lộ trình.")).toHaveCount(1);
    await lp.waitForTimeout(500);
    await expect(lp.getByText("Đã lưu lộ trình.")).toHaveCount(1);
    expect(puts - was).toBe(1);
  };
  await saveOnce();

  // A checkpoint that counts the done Workhub tasks of the person (design module10 5.5): the source select hides the form and the person column, and it is saved as `source: "workhub"`.
  await lp.getByRole("tab", { name: /^Checkpoint/ }).click();
  const before = await lp.getByTestId("ed-cp").count();
  await lp.getByTestId("ed-add-cp").click();
  const cp = lp.getByTestId("ed-cp").nth(before);
  await cp.getByTestId("ed-cp-name").fill("Việc xong trên Workhub");
  await chooseOption(cp.locator('label:has(> span > span:text-is("Thuộc")) [role="combobox"]'), "final");
  await chooseOption(cp.getByTestId("cond-source"), { label: "Việc (Workhub)" });
  await expect(cp.getByTestId("cond-workhub-note")).toBeVisible();
  await expect(cp.getByTestId("form-pick")).toHaveCount(0);
  await chooseOption(cp.locator('label:has(> span > span:text-is("Khoảng thời gian")) [role="combobox"]'), "plan"); // a final checkpoint has no week
  await cp.getByTestId("cond-threshold").fill("3");
  await saveOnce();
  await expect.poll(async () => {
    const plan = await leadApi.call<{ checkpoints: { name: string; conditions: { source?: string }[] }[] }>("GET", `/onboarding/plans/${planId}`);
    const k = plan.checkpoints.find((c) => c.name === "Việc xong trên Workhub");
    return k ? (k.conditions[0]?.source ?? "(không có source)") : "(chưa có checkpoint)";
  }).toBe("workhub");
  await lp.getByRole("tab", { name: /^Cấu trúc/ }).click();

  // The person: Today, tick, send one Q&A, My results.
  const up = user.page;
  await up.goto("/onboarding");
  await up.getByRole("tab", { name: "Hôm nay" }).click(); // 12F-1: the page opens on the Journey
  await expect(up.getByTestId("onb-today")).toBeVisible();
  const occ = up.getByTestId("onb-occ").filter({ hasText: "Gửi câu hỏi Q&A trong tuần" }).first();
  await expect(occ).toBeVisible();
  // 10O-A: the item has a form attached, so ticking opens "Nộp phiếu để xong việc"; it turns Done only when the form is submitted.
  user.allow(409, /\/(onboarding|workspace)\//); // the expected form_required refusal
  await occ.getByTestId("occ-tick").click();
  const dlg = up.getByTestId("form-required");
  await expect(dlg).toBeVisible();
  await expect(occ.getByTestId("occ-tick")).not.toBeChecked();
  const href = await dlg.getByTestId("form-required-open").getAttribute("href");
  await up.goto(href!);
  await up.getByLabel("Ngày").fill(vnToday());
  await up.getByLabel("Ứng dụng").fill("HRM");
  await up.getByLabel("Câu hỏi").fill("Làm sao tạo ca làm việc mới?");
  await up.getByTestId("form-submit").click();
  await expect(up.getByTestId("fill-notice")).toBeVisible();

  // The submission completes the item.
  await expect(async () => {
    await up.goto("/onboarding");
    await up.getByRole("tab", { name: "Hôm nay" }).click();
    await expect(up.getByTestId("onb-occ").filter({ hasText: "Gửi câu hỏi Q&A trong tuần" }).first().getByTestId("occ-tick")).toBeChecked();
  }).toPass({ timeout: 30_000 });

  await expect(async () => {
    await up.goto("/onboarding");
    await up.getByRole("tab", { name: "Kết quả của tôi" }).click();
    await expect(up.getByTestId("onb-cp").filter({ hasText: "Q&A 10 câu" }).first()).toContainText(/Số câu Q&A trong tuần: 1 ≥ 10/);
  }).toPass({ timeout: 60_000 });
});

test("Leader mở Theo dõi, vào trang nhân sự, xác nhận tay checkpoint; Hành trình của nhân sự ở 375px không tràn", async ({ browser }) => {
  test.setTimeout(120_000);
  const lp = lead.page;
  await lp.goto("/onboarding/theo-doi");
  const row = lp.getByTestId("onb-row").filter({ hasText: USER_NAME() });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("onb-row-progress")).toContainText("%");
  await row.click();
  await expect(lp.getByTestId("onb-plan-view")).toBeVisible();
  expect(lp.url()).toContain(toShort(planId));
  await lp.getByRole("tab", { name: "Kết quả" }).click();
  // The results are folded by stage (4eadbb9c): open the folded ones, the checkpoint can be in any of them.
  const folded = lp.locator('[data-testid="onb-stage-toggle"][aria-expanded="false"]');
  await expect(lp.getByTestId("onb-stage-toggle").first()).toBeVisible();
  while ((await folded.count()) > 0) await folded.first().click();
  const cp = lp.getByTestId("onb-cp").filter({ hasText: "Mockup done" });
  await cp.getByTestId("cp-confirm").click();
  await expect(cp.getByTestId("cp-confirm")).toHaveText("Bỏ xác nhận");
  await expect(cp).toContainText("Leader đã xác nhận");

  const phone = await Session.open(browser, "phone", "u1phone");
  sessions.push(phone);
  await phone.login(email("u1"), PASSWORD());
  await expect(phone.page.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
  await phone.page.goto("/onboarding");
  await phone.page.getByRole("tab", { name: "Hành trình" }).click();
  await expect(phone.page.getByTestId("onb-journey")).toBeVisible();
  await phone.page.getByTestId("onb-week").first().click(); // 12F-1: the week node itself opens the drawer
  await expect(phone.page.getByTestId("onb-week-drawer")).toBeVisible();
  const o = await phone.page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  expect(o.s).toBeLessThanOrEqual(o.c);
});

test("Theo dõi: nút Nhắc Leader đổi thành Đã nhắc ngay, tự về sau 24 giờ, tooltip hiện bằng bàn phím (dữ liệu giả)", async () => {
  const pg = lead.page;
  const now = Date.now();
  const row = (id: string, name: string, over: Record<string, unknown>) => ({ plan_id: id, plan_name: "Lộ trình mẫu", status: "active", staff_id: `00000000-0000-4000-8000-0000000000${id.slice(-2)}`, staff_name: name, leader_id: "00000000-0000-4000-8000-000000000099", leader_name: "Leader Mẫu", start_date: "2026-12-01", current_week: 2, total_weeks: 8, progress_pct: 30, items_done: 3, items_total: 10, overdue: 2, final_result: null, mentor_id: "00000000-0000-4000-8000-000000000099", mentor_name: "Leader Mẫu", last_mentor_nudge_at: null, ...over });
  const rows = [
    row("00000000-0000-4000-8000-000000000011", "An Mẫu", {}),
    row("00000000-0000-4000-8000-000000000012", "Bình Mẫu", { last_mentor_nudge_at: new Date(now - 3600_000).toISOString() }),
    row("00000000-0000-4000-8000-000000000013", "Chi Mẫu", { mentor_id: null, mentor_name: null, leader_id: null, leader_name: null }),
    row("00000000-0000-4000-8000-000000000014", "Dũng Mẫu", { last_mentor_nudge_at: new Date(now - 24 * 3600_000 + 3000).toISOString() }),
  ];
  await pg.route(/\/api\/v1\/onboarding\/overview/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: rows }) }));
  await pg.route(/\/nudge-mentor$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: { plan_id: "x", mentor_id: "m", mentor_name: "Leader Mẫu", late_total: 2, late_items: [], sent: 0, last_nudge_at: new Date().toISOString() } }) }));
  await pg.goto("/onboarding/theo-doi");
  const nudge = (name: string) => pg.getByTestId("onb-row").filter({ hasText: name }).getByTestId("onb-nudge");
  await expect(nudge("An Mẫu")).toHaveAttribute("data-state", "ready");
  await expect(nudge("Bình Mẫu")).toHaveAttribute("data-state", "sent");
  await expect(nudge("Bình Mẫu")).toContainText("Đã nhắc");
  await expect(nudge("Chi Mẫu")).toBeDisabled();
  await expect(nudge("Chi Mẫu")).toContainText("Nhắc Leader");
  const w = async (n: string) => (await nudge(n).boundingBox())!.width;
  expect(Math.abs((await w("An Mẫu")) - (await w("Bình Mẫu")))).toBeLessThan(1);
  await pg.screenshot({ path: "/private/tmp/claude-501/s/265369172872/scratchpad/nudge.png" });
  // the tooltip opens from the keyboard on the wrapper of the disabled button
  await nudge("Bình Mẫu").locator("xpath=..").focus();
  await expect(pg.getByRole("tooltip").first()).toContainText(/Đã nhắc Leader Mẫu lúc .*Nhắc lại được từ/);
  await pg.keyboard.press("Escape");
  // a click turns it to "Đã nhắc" at once (the server wrote it even when the person turned the notification off: sent 0)
  await nudge("An Mẫu").click();
  await expect(nudge("An Mẫu")).toHaveAttribute("data-state", "sent");
  // 24 hours end while the page is open: back to "Nhắc Leader" by one timer
  await expect(nudge("Dũng Mẫu")).toHaveAttribute("data-state", "sent");
  await expect(nudge("Dũng Mẫu")).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
});
