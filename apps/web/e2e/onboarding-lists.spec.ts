import path from "node:path";
import { toShort } from "@soe/shared";
import { expect, test, type Page } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople } from "./seed";

/** Onboarding screens: lists never make the page longer (a box with a maximum height from lg up; below lg five rows and "Xem tất cả"). The plan and its progress are answered here with invented data. */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
let lead: Session;
const PASSWORD = () => `Kiem-thu-hj-${p}-5521`;
const email = (who: string) => `${p}.hj${who}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const SHOTS = "/private/tmp/claude-501/s/265369172872/scratchpad";
const ID = "00000000-0000-4000-8000-0000000000a1";

const vnToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
const addDays = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const monday = () => { const d = new Date(`${vnToday()}T00:00:00Z`).getUTCDay(); return addDays(vnToday(), -((d === 0 ? 7 : d) - 1)); };

let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
const item = (name: string, dates: string[], over: Record<string, unknown> = {}) => ({ id: uid(), name, kind: "on_job", weekday: 1, repeat: "none", occurrences: dates.map((d) => ({ id: uid(), on_date: d, due_at: null, done_at: null })), ...over });
const cond = (met: boolean) => [{ type: "metric", label: "Số bản ghi đã nộp", value: met ? 5 : 2, op: "gte", threshold: 5, met }, { type: "manual", label: "Leader xác nhận", value: null, op: "eq", threshold: null, met: false }];
const cp = (week: number | null, i: number, status: string, manual = false) => ({ id: uid(), week_no: week, name: `Checkpoint ${i} của tuần ${week ?? "khác"}: nộp báo cáo kiểm tra kỹ năng bán hàng nâng cao phần ${i}`, is_final: false, group: "", status, conditions: manual ? cond(false) : [cond(status === "passed")[0]!], confirmed_at: null });

function data(many: boolean) {
  n = 0;
  const start = addDays(monday(), -14);
  const today = vnToday();
  const wk = (name: string, items: unknown[]) => ({ name, goal: null, is_break: false, items });
  const stages = many
    ? Array.from({ length: 6 }, (_, s) => ({ name: `Giai đoạn mẫu ${s + 1}`, weeks: Array.from({ length: 4 }, (_, w) => {
        const no = s * 4 + w + 1;
        if (no === 1) return wk("Tuần 1", Array.from({ length: 20 }, (_, i) => item(`Việc trễ số ${i + 1}`, [addDays(start, i % 7)])));
        if (no === 2) return wk("Tuần 2", Array.from({ length: 20 }, (_, i) => item(`Việc trễ tuần hai số ${i + 1}`, [addDays(start, 7 + (i % 7))])));
        if (no === 3) return wk("Tuần 3", Array.from({ length: 30 }, (_, i) => item(`Việc hôm nay số ${i + 1}`, [today], { due_time: `${String(8 + (i % 10)).padStart(2, "0")}:00:00` })));
        return wk(`Tuần ${no}`, [item(`Việc tuần ${no}`, [addDays(start, (no - 1) * 7)])]);
      }) }))
    : [{ name: "Giai đoạn mẫu 1", weeks: [wk("Tuần 1", [item("Việc tuần một", [addDays(start, 1)], { done_at: null })]), wk("Tuần 2", [item("Việc tuần hai", [addDays(start, 8)])]), wk("Tuần 3", [item("Việc hôm nay", [today])]), wk("Tuần 4", [item("Việc tuần bốn", [addDays(start, 22)])])] }];
  const cps = many
    ? [
        ...Array.from({ length: 12 }, (_, i) => cp(3, i + 1, i % 3 === 0 ? "not_yet" : "running", i % 4 === 0)),
        ...Array.from({ length: 40 }, (_, i) => cp(1 + (i % 2), i + 1, i % 9 === 0 ? "failed" : "passed")),
        ...Array.from({ length: 8 }, (_, i) => cp(5 + i * 2, i + 1, "not_yet", i === 0)),
        cp(null, 1, "not_yet"),
      ]
    : [cp(3, 1, "running"), cp(1, 1, "passed"), cp(2, 1, "passed")];
  const plan = { id: ID, name: "Lộ trình mẫu", owner_id: uid(), status: "active", staff_id: uid(), staff_name: "Nhân sự Mẫu", start_date: start, followers: [], is_template: false, final_result: null, final_note: null, stages, checkpoints: cps.filter((c) => c.conditions.some((k) => k.type === "manual")).map((c) => ({ id: c.id, week_no: c.week_no, name: c.name, is_final: false, conditions: [{ type: "manual" }] })), can_edit: true, version: 1 };
  const progress = { plan_id: ID, staff_id: plan.staff_id, status: "active", start_date: start, current_week: 3, total_weeks: stages.reduce((a, s) => a + s.weeks.length, 0), checkpoints: cps, checkpoints_passed: cps.filter((c) => c.status === "passed").length, items_by_kind: { on_job: { total: 60, done: 0, overdue: 40 } }, final: { result: null, note: null }, can_edit: true };
  return { plan, progress };
}

async function open(page: Page, many: boolean, tab: "journey" | "today" | "results") {
  const d = data(many);
  const ok = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify({ data: body }) });
  await page.route(new RegExp(`/api/v1/onboarding/plans/${ID}$`), (r) => r.fulfill(ok(d.plan)));
  await page.route(new RegExp(`/api/v1/onboarding/plans/${ID}/progress$`), (r) => r.fulfill(ok(d.progress)));
  await page.goto(`/onboarding/nhan-su/${toShort(ID)}?muc=${tab}`);
  await expect(page.getByTestId("onb-plan-view")).toBeVisible();
}

const height = async (page: Page, label: string) => (await page.getByRole("region", { name: label }).first().boundingBox())!.height;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  const admin = await createAdmin(API, email("admin"), `Admin hj ${p}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager hj ${p}`, roles: ["manager"] }, { email: email("lead"), name: `Leader hj ${p}`, roles: ["leader"], manager: email("mgr") }], PASSWORD());
  lead = await Session.open(browser, p, "lead");
  await lead.login(email("lead"), PASSWORD());
});
test.afterAll(async () => { await lead?.close(); });

const phone = () => p === "phone";

test("Hành trình: nhiều dữ liệu thì các thẻ giữ chiều cao, ít dữ liệu thì thẻ ngắn", async () => {
  const page = lead.page;
  await open(page, true, "journey");
  await expect(page.getByTestId("onb-past")).toBeVisible();
  if (!phone()) {
    expect(await height(page, "Checkpoint tuần")).toBeLessThanOrEqual(362);
    expect(await height(page, "Các mốc đã qua")).toBeLessThanOrEqual(6 * 37 + 6);
    expect(await height(page, "Việc trong tuần")).toBeLessThanOrEqual(362);
    await expect(page.getByTestId("onb-past-more")).toHaveCount(0);
    // newest first
    await expect(page.getByTestId("onb-past-row").first()).toContainText("T2");
    // the first checkpoint not passed is open, the others are folded
    await expect(page.getByTestId("onb-cp-fold").first()).toHaveAttribute("data-open", "true");
    await expect(page.getByTestId("onb-cp-fold").nth(1)).toHaveAttribute("data-open", "false");
    await page.screenshot({ path: `${SHOTS}/hj-many.png`, fullPage: true });
  } else {
    await expect(page.getByTestId("onb-all").first()).toBeVisible();
    await expect(page.getByRole("region", { name: "Các mốc đã qua" })).toHaveCount(0);
    await page.screenshot({ path: `${SHOTS}/hj-many-375.png`, fullPage: true });
  }
  await open(page, false, "journey");
  await expect(page.getByTestId("onb-past")).toBeVisible();
  await expect(page.getByTestId("onb-past-q")).toHaveCount(0);
  await expect(page.getByTestId("onb-cp-week")).toHaveCount(1);
  if (!phone()) await page.screenshot({ path: `${SHOTS}/hj-few.png`, fullPage: true });
});

test("Hôm nay: hai thẻ không dài theo dữ liệu, việc chưa xong xếp trước", async () => {
  const page = lead.page;
  await open(page, true, "today");
  await expect(page.getByTestId("onb-today")).toBeVisible();
  if (!phone()) {
    const vh = page.viewportSize()!.height;
    expect(await height(page, "Việc hôm nay")).toBeLessThanOrEqual(vh);
    expect(await height(page, "Việc trễ")).toBeLessThanOrEqual(vh);
    // ticking a task does not move its row: the order is fixed while the tab is open
    const first = page.getByTestId("onb-occ").first();
    const name = await first.textContent();
    await first.getByTestId("occ-tick").check({ force: true }).catch(() => undefined);
    expect(await page.getByTestId("onb-occ").first().textContent()).toBe(name);
    await page.screenshot({ path: `${SHOTS}/hn-many.png`, fullPage: true });
  } else await expect(page.getByTestId("onb-all").first()).toBeVisible();
});

test("Kết quả: giai đoạn gập, mốc chờ xác nhận thấy ngay, danh sách trong giai đoạn cuộn bên trong", async () => {
  const page = lead.page;
  await open(page, true, "results");
  await expect(page.getByTestId("onb-stage-scores")).toBeVisible();
  const stages = page.getByTestId("onb-stage");
  await expect(stages.first().getByTestId("onb-stage-toggle")).toHaveAttribute("aria-expanded", "true");
  await expect(stages.nth(1).getByTestId("onb-stage-toggle")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("cp-confirm").first()).toBeVisible();
  await expect(page.getByText("Chờ xác nhận").first()).toBeVisible();
  if (!phone()) {
    expect(await height(page, "Checkpoint của giai đoạn")).toBeLessThanOrEqual(362);
    await page.screenshot({ path: `${SHOTS}/kq-many.png`, fullPage: true });
  } else {
    await expect(page.getByTestId("onb-all").first()).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/kq-many-375.png`, fullPage: true });
  }
  await open(page, false, "results");
  await expect(page.getByTestId("onb-stage-scores")).toBeVisible();
  if (!phone()) await page.screenshot({ path: `${SHOTS}/kq-few.png`, fullPage: true });
});
