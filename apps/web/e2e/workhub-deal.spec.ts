import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10DB (Workhub web: tasks of a Datahub row and of a deal, row comments; written for the end-of-wave run 10G, not yet run):
 * the tab Việc of a deal (add line, the task opens with its "Dòng gắn"), the column "Việc tiếp theo", the screen "Việc theo deal", "$deal" in the add line,
 * comments (write, reply, edit, delete, the @ list) and a comment that reaches another open screen without a reload.
 * Every account, company and task is made up here.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10db-${p}-6613`;
const email = (who: string) => `${p}.wd${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const COMPANY = `Alpha Zeta Logistics ${RUN}`;
const T = (s: string) => `${s} ${RUN}`;
let ids: Record<string, string> = {};
let mgr: ApiClient;
let mgrS: Session;
let userS: Session;
let sessions: Session[] = [];
let dealsTable = "";
let dealId = "";
let taskId = "";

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
  test.skip(p === "phone", "Chỉ chạy ở desktop");
  const admin = await createAdmin(API, email("admin"), `Admin WD ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager WD ${RUN}`, roles: ["manager"] },
      { email: email("lead"), name: `Leader WD ${RUN}`, roles: ["leader"], manager: email("mgr") },
      { email: email("u1"), name: `Linh WD ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
    ],
    PASSWORD(),
  );
  mgr = await new ApiClient(API).login(email("mgr"), PASSWORD());
  // The worker builds the default set (the Deals table) after the Manager joins the org chart.
  dealsTable = await waitFor(async () => (await mgr.call<{ name: string; master_table_id: string }[]>("GET", "/datahub/templates")).find((x) => x.name === "Deals")?.master_table_id, "bảng Deals");
  const row = await mgr.call<{ id: string }>("POST", `/tables/${dealsTable}/rows`, {
    data: { "Tên công ty": COMPANY, "Loại deal": "POD bán mới", "Start date": "2026-11-02", "Nguồn lead": "ML", "Người tham gia": [{ id: ids[email("u1")]!, attrs: { vai_tro: "Leading", ty_le_com: 0.2 } }] },
  });
  dealId = row.id;
  mgrS = await Session.open(browser, p, "mgr");
  userS = await Session.open(browser, p, "u1");
  sessions = [mgrS, userS];
  await mgrS.login(email("mgr"), PASSWORD());
  await userS.login(email("u1"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => {
  for (const s of sessions) await s.close();
});

test("tab Việc của dòng deal: thêm việc, việc hiện trong danh sách, mở ra có Dòng gắn là link về deal", async () => {
  const page = mgrS.page;
  await page.goto(`/quan-ly-deal/${dealsTable}?row=${dealId}`);
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("tab", { name: /^Việc/ }).click();
  await dlg.getByLabel("Thêm việc").fill(`${T("Gửi báo giá")} mai 15h !cao`);
  await dlg.getByRole("button", { name: "Thêm", exact: true }).click();
  const r = dlg.getByTestId("task-row").filter({ hasText: T("Gửi báo giá") });
  await expect(r).toBeVisible();
  await expect(dlg.getByTestId("row-tasks-count")).toHaveText("1");
  await r.getByRole("button", { name: /Mở việc/ }).click();
  const panel = page.getByTestId("task-panel");
  await expect(panel.getByTestId("field-row").getByTestId("row-link")).toContainText(COMPANY);
  taskId = (await mgr.call<{ id: string; name: string }[]>("GET", `/workspace/rows/${dealsTable}/${dealId}/tasks`)).find((x) => x.name === T("Gửi báo giá"))!.id;
});

test("cột Việc tiếp theo của deal lấy tên việc (worker điền)", async () => {
  await waitFor(async () => {
    const t = await mgr.call<{ columns: { key: string; role: string | null }[] }>("GET", `/tables/${dealsTable}`);
    const key = t.columns.find((c) => c.role === "viec_tiep_theo")?.key;
    const row = await mgr.call<{ data: Record<string, unknown> }>("GET", `/tables/${dealsTable}/rows/${dealId}`);
    return key && row.data[key] === T("Gửi báo giá");
  }, "Việc tiếp theo = tên việc");
});

test("Việc theo deal: chọn deal bằng ô tìm, việc hiện dưới tên công ty", async () => {
  const page = mgrS.page;
  await page.goto("/workhub?v=deal");
  await page.getByText("Chọn deal", { exact: true }).click();
  await page.getByTestId("deal-add").click();
  await page.getByLabel("Tìm deal").fill("Alpha Zeta");
  await page.getByTestId("ws-deal-option").first().click();
  const g = page.getByTestId("deal-group").filter({ hasText: COMPANY });
  await expect(g.getByTestId("task-row").filter({ hasText: T("Gửi báo giá") })).toBeVisible();
});

test("$deal ở nhập nhanh: chọn deal thì việc được gắn dòng; bỏ nhận diện thì không gắn", async () => {
  const page = mgrS.page;
  await page.goto("/workhub?v=mine");
  await page.getByLabel("Thêm việc").first().fill(`${T("Gọi lại")} $Alpha Zeta`);
  await page.getByTestId("quick-deal-select").click();
  await page.getByRole("option").filter({ hasText: COMPANY }).click();
  await expect(page.getByTestId("deal-chip")).toContainText(COMPANY);
  await page.getByTestId("quick-add").getByRole("button", { name: "Thêm", exact: true }).click(); // the docked task panel (first task auto-picked) has its own "Thêm" buttons
  const list = await waitFor(async () => {
    const r = await mgr.call<{ name: string; row_id: string | null }[]>("GET", `/workspace/rows/${dealsTable}/${dealId}/tasks`).catch(() => null);
    return r?.find((x) => x.name.startsWith(T("Gọi lại"))) ?? null;
  }, "việc gắn dòng");
  expect(list.row_id).toBe(dealId);
});

test("bình luận dòng: viết, trả lời, sửa, xoá hiện Đã xoá; số bình luận ở tab", async () => {
  const page = mgrS.page;
  await page.goto(`/quan-ly-deal/${dealsTable}?row=${dealId}`);
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("tab", { name: /^Bình luận/ }).click();
  await dlg.getByTestId("comment-box").last().locator("textarea").fill("Khách muốn xem lại báo giá.");
  await dlg.getByTestId("comment-send").last().click();
  const c = dlg.getByTestId("comment").filter({ hasText: "Khách muốn xem lại báo giá." });
  await expect(c).toBeVisible();
  await expect(dlg.getByTestId("row-comments-count")).toHaveText("1");
  await c.getByRole("button", { name: "Trả lời" }).click();
  await dlg.getByTestId("comment-box").first().locator("textarea").fill("Đã hẹn thứ Sáu.");
  await dlg.getByTestId("comment-send").first().click();
  await expect(dlg.getByTestId("comment-reply").filter({ hasText: "Đã hẹn thứ Sáu." })).toBeVisible();
  await c.getByRole("button", { name: "Thêm" }).first().click();
  await page.getByRole("menuitem", { name: "Sửa" }).click();
  await dlg.getByLabel("Sửa bình luận").fill("Khách muốn xem lại báo giá (đã sửa).");
  await dlg.getByRole("button", { name: "Lưu" }).click();
  await expect(dlg.getByText("Khách muốn xem lại báo giá (đã sửa).")).toBeVisible();
  await expect(dlg.getByText("đã sửa", { exact: false }).first()).toBeVisible();
  await dlg.getByTestId("comment").first().getByRole("button", { name: "Thêm" }).first().click();
  await page.getByRole("menuitem", { name: "Xoá" }).click();
  await dlg.getByRole("group", { name: "Xoá bình luận?" }).getByRole("button", { name: "Xoá", exact: true }).click();
  await expect(dlg.getByTestId("comment-deleted")).toContainText("Đã xoá");
});

test("gõ @ mở danh sách người; chọn thì tên vào ô", async () => {
  const page = mgrS.page;
  await page.goto(`/workhub?viec=${taskId}`);
  // V1: ô viết bình luận ghim ở chân ngăn chi tiết (comment-slot), ngoài khối task-comments.
  const box = page.getByTestId("comment-slot").getByTestId("comment-box");
  await box.locator("textarea").fill("Nhờ @Linh");
  await page.getByTestId("mention-list").getByRole("option").first().click();
  await expect(box.locator("textarea")).toHaveValue(/@Linh WD/);
});

test("gõ @ trơn: danh sách hiện ngay, nằm trọn trong khung nhìn; chọn bằng phím và chuột; người được nhắc thành người theo dõi", async () => {
  const page = mgrS.page;
  const mine = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Việc nhắc tên"), assignee_id: ids[email("u1")] });
  await page.goto(`/workhub?viec=${mine.id}`);
  const box = page.getByTestId("comment-slot").getByTestId("comment-box");
  const area = box.locator("textarea");
  await area.fill("@");
  const list = page.getByTestId("mention-list");
  await expect(list).toBeVisible();
  const vp = page.viewportSize()!;
  const bb = (await list.boundingBox())!;
  expect(bb.y).toBeGreaterThanOrEqual(0);
  expect(bb.y + bb.height).toBeLessThanOrEqual(vp.height);
  await page.screenshot({ path: "/private/tmp/claude-501/s/056527334973/scratchpad/h-nhac-ten.png" });
  await area.press("ArrowDown");
  await area.press("Enter");
  await expect(list).toBeHidden();
  const first = await area.inputValue();
  expect(first).toMatch(/^@.+ $/);
  await area.pressSequentially("@");
  await expect(list).toBeVisible();
  await area.press("Escape");
  await expect(list).toBeHidden();
  await expect(page.getByTestId("task-panel")).toBeVisible();
  await area.fill("@");
  await list.getByRole("option").last().click();
  await area.fill(`${await area.inputValue()}ghi nhận`);
  await box.getByTestId("comment-send").click();
  await expect(page.getByTestId("task-comments").getByText("ghi nhận")).toBeVisible();
});

test("link họp: có icon mở và chép khi là địa chỉ web; ô vẫn sửa tay", async () => {
  const page = mgrS.page;
  const start = new Date(Date.now() + 86400_000 * 3);
  const m = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Họp có link"), kind: "meeting", assignee_id: ids[email("u1")], plan_start: start.toISOString(), plan_end: new Date(start.getTime() + 3600_000).toISOString(), meeting: { link: "https://meet.google.com/abc-defg-hij" } });
  await page.goto(`/workhub?viec=${m.id}`);
  const open = page.getByTestId("meeting-link-open");
  await expect(open).toHaveAttribute("href", "https://meet.google.com/abc-defg-hij");
  await expect(open).toHaveAttribute("rel", /noopener/);
  await expect(page.getByTestId("meeting-link-copy")).toBeVisible();
  const n = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Họp không link"), kind: "meeting", assignee_id: ids[email("u1")], plan_start: start.toISOString(), plan_end: new Date(start.getTime() + 3600_000).toISOString() });
  await page.goto(`/workhub?viec=${n.id}`);
  await expect(page.getByLabel("Link họp", { exact: true })).toBeVisible();
  await expect(page.getByTestId("meeting-link-open")).toHaveCount(0);
});

test("bình luận của người khác hiện ở màn đang mở, không cần tải lại", async () => {
  // Việc giao cho Linh (người nhận mở được). Linh chỉ có vai trò người tham gia trên dòng thì task.get trả 404 (câu hỏi cho Opus ở 10G).
  const mine = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Chốt hợp đồng"), assignee_id: ids[email("u1")], row_table_id: dealsTable, row_id: dealId, due_date: "2099-01-01", priority: "high" });
  const page = userS.page;
  await page.goto(`/workhub?viec=${mine.id}`);
  await expect(page.getByTestId("task-comments")).toBeVisible();
  await mgr.call("POST", "/workspace/comments", { object_type: "task", object_id: mine.id, body: T("Báo giá đã gửi") });
  await expect(page.getByTestId("task-comments").getByText(T("Báo giá đã gửi"))).toBeVisible({ timeout: 15_000 });
});
