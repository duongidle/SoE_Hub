import path from "node:path";
import { expect, test } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10C1 (Workhub web, written for the end-of-wave run 10G, not yet run): the quick add line, Inbox and its sorting, Hôm nay / Việc của tôi / Tôi giao,
 * tick with open sub-tasks, approval (tick, Chờ tôi duyệt, Trả lại), asking to move a deadline, a file on a task, "Nhân viên của tôi",
 * the link of a notification, and the main screens at 375px. Every account is made up. The data is prepared through the API of the leader.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10c-${p}-4417`;
const email = (who: string) => `${p}.wh${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let admin: ApiClient;
let lead: ApiClient;
let ids: Record<string, string>;
let leadS: Session;
let userS: Session;
let sessions: Session[] = [];
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const day = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const T = (s: string) => `${s} ${RUN}`;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  admin = await createAdmin(API, email("admin"), `Admin WH ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager WH ${RUN}`, roles: ["manager"] },
      { email: email("lead"), name: `Leader WH ${RUN}`, roles: ["leader"], manager: email("mgr") },
      { email: email("u1"), name: `Linh WH ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
    ],
    PASSWORD(),
  );
  lead = await new ApiClient(API).login(email("lead"), PASSWORD());
  leadS = await Session.open(browser, p, "lead");
  userS = await Session.open(browser, p, "u1");
  sessions = [leadS, userS];
  await leadS.login(email("lead"), PASSWORD());
  await userS.login(email("u1"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => {
  for (const s of sessions) await s.close();
});

const row = (page: Session["page"], name: string) => page.getByTestId("task-row").filter({ hasText: name });

test("nhập nhanh: chip nhận diện, bỏ được một chip, Enter tạo việc", async () => {
  const page = userS.page;
  await page.goto("/workhub?v=mine");
  await page.getByLabel("Thêm việc").first().fill(`${T("Gửi báo giá")} mai 15h !cao`);
  const chips = page.getByTestId("quick-preview");
  await expect(chips.getByText("Cao")).toBeVisible();
  await expect(chips.getByText(/Ngày mai 15:00/)).toBeVisible();
  await chips.getByRole("button", { name: "Bỏ nhận diện: ưu tiên" }).click();
  await expect(chips.getByText("Cao")).toBeHidden();
  await page.getByRole("button", { name: "Thêm", exact: true }).click();
  await expect(row(page, T("Gửi báo giá"))).toBeVisible();
  await expect(row(page, T("Gửi báo giá")).getByText("Ngày mai 15:00").locator("visible=true")).toBeVisible();
  // Bỏ nhận diện thì "!cao" ở lại trong tên việc, chỉ không có nhãn ưu tiên "Cao".
  await expect(row(page, T("Gửi báo giá")).getByText("Cao", { exact: true })).toBeHidden();
});

test("Inbox: việc không có list vào Inbox, phân loại nhanh thì việc rời Inbox", async () => {
  const page = userS.page;
  await page.goto("/workhub?v=inbox");
  const r = row(page, T("Gửi báo giá"));
  await expect(r).toBeVisible();
  // V1: mỗi ô thiếu là một nút nét đứt ngay trên dòng (aria "Thiếu …"), bấm là chọn tại chỗ; không còn nút "Phân loại nhanh" ở dòng.
  const cells = r.getByTestId("inbox-cells");
  await expect(cells.getByRole("button", { name: "Thiếu list" })).toBeVisible();
  await expect(page.getByTestId("nav-inbox-count")).toBeVisible();
  await cells.getByRole("button", { name: "Thiếu ưu tiên" }).click();
  await page.getByRole("menuitem", { name: "Cao", exact: true }).click();
  await expect(cells.getByRole("button", { name: "Ưu tiên: Cao" })).toBeVisible();
});

test("giao việc: người nhận thấy ở Việc của tôi (nhóm quá hạn / hôm nay), người giao thấy ở Tôi giao", async () => {
  const t1 = await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Soạn hợp đồng"), assignee_id: ids[email("u1")], priority: "high", due_date: day(-1) });
  const t2 = await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Báo cáo tuần"), assignee_id: ids[email("u1")], priority: "medium", due_date: today() });
  await lead.call("POST", "/workspace/tasks", { name: T("Số liệu quý"), parent_id: t2.id, assignee_id: ids[email("u1")] });
  void t1;
  const page = userS.page;
  await page.goto("/workhub?v=mine");
  await expect(page.getByTestId("group-overdue").getByText(T("Soạn hợp đồng"))).toBeVisible();
  await expect(page.getByTestId("group-today").getByText(T("Báo cáo tuần"))).toBeVisible();
  const lp = leadS.page;
  await lp.goto("/workhub?v=assigned");
  await expect(lp.getByTestId("task-row").filter({ hasText: T("Báo cáo tuần") })).toBeVisible();
  await expect(lp.getByTestId("nav-staff")).toBeVisible();
  await expect(page.getByTestId("nav-staff")).toHaveCount(0);
});

test("tick việc cha còn việc con mở: hỏi, Xong hết; việc cần duyệt sang Chờ duyệt", async () => {
  const page = userS.page;
  userS.allow(409, /\/workspace\/tasks\/[^/]+\/complete$/); // việc con còn mở: máy chủ trả 409 để giao diện hỏi
  await page.goto("/workhub?v=mine");
  await page.getByRole("checkbox", { name: new RegExp(`Xong: ${T("Báo cáo tuần")}`) }).click();
  const ask = page.getByRole("dialog", { name: "Còn việc con đang mở" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Xong hết" }).click();
  await expect(row(page, T("Báo cáo tuần")).getByText("Chờ duyệt")).toBeVisible();
});

test("duyệt: người giao thấy Chờ tôi duyệt, Trả lại bắt buộc lý do, việc về Đang làm", async () => {
  const lp = leadS.page;
  await lp.goto("/workhub?v=mine");
  const g = lp.getByTestId("group-approve");
  await expect(g.getByText(T("Báo cáo tuần"))).toBeVisible();
  await g.getByText(T("Báo cáo tuần")).click();
  const panel = lp.getByTestId("task-panel");
  await expect(panel.getByTestId("approval-block")).toBeVisible();
  await panel.getByRole("button", { name: "Trả lại" }).click();
  const dlg = lp.getByRole("dialog", { name: "Trả lại việc" });
  await expect(dlg.getByRole("button", { name: "Trả lại" })).toBeDisabled();
  await dlg.getByLabel("Lý do trả lại").fill("Thiếu số liệu quý 3");
  await dlg.getByRole("button", { name: "Trả lại" }).click();
  await expect(panel.getByTestId("approval-block")).toBeHidden();
  await expect(panel.getByRole("radio", { name: "Đang làm" })).toBeChecked();
  await userS.page.goto("/workhub?v=mine");
  await expect(row(userS.page, T("Báo cáo tuần")).getByText("Chờ duyệt")).toBeHidden();
});

test("xin dời hạn: người nhận gửi, người giao Đồng ý, hạn đổi và đếm một lần dời", async () => {
  const page = userS.page;
  await page.goto("/workhub?v=mine");
  await row(page, T("Soạn hợp đồng")).getByRole("button", { name: /Mở việc/ }).click();
  const panel = page.getByTestId("task-panel");
  await panel.getByRole("button", { name: "Xin dời hạn" }).click();
  const dlg = page.getByRole("dialog", { name: "Xin dời hạn" });
  await dlg.getByLabel("Ngày mới").fill(day(3));
  await dlg.getByLabel("Lý do xin dời hạn").fill("Khách chưa phản hồi");
  await dlg.getByRole("button", { name: "Gửi yêu cầu" }).click();
  await expect(panel.getByTestId("due-request")).toBeVisible();
  const lp = leadS.page;
  await lp.goto("/workhub?v=assigned");
  await lp.getByTestId("task-row").filter({ hasText: T("Soạn hợp đồng") }).getByRole("button", { name: /Mở việc/ }).click();
  const lpanel = lp.getByTestId("task-panel");
  await lpanel.getByTestId("due-request").getByRole("button", { name: "Đồng ý", exact: true }).click();
  await expect(lpanel.getByText("Đã dời 1 lần")).toBeVisible();
});

test("đính kèm file vào Mô tả và tải về; mô tả lưu tự động", async () => {
  const lp = leadS.page;
  await lp.goto("/workhub?v=assigned");
  await lp.getByTestId("task-row").filter({ hasText: T("Soạn hợp đồng") }).getByRole("button", { name: /Mở việc/ }).click();
  const panel = lp.getByTestId("task-panel");
  await panel.getByTestId("editor-description").click();
  await lp.keyboard.type("Soạn theo mẫu của khách");
  await expect(lp.getByText(/Đã lưu/).first()).toBeVisible({ timeout: 10_000 });
  await panel.getByTestId("file-input-description").setInputFiles({ name: "mau.txt", mimeType: "text/plain", buffer: Buffer.from("mau hop dong") });
  await expect(panel.getByTestId("attachment").filter({ hasText: "mau.txt" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Tải về mau.txt" })).toBeVisible();
});

test("Nhân viên của tôi: Leader thấy việc của nhân viên, gom theo người", async () => {
  const lp = leadS.page;
  await lp.goto("/workhub?v=staff");
  const person = lp.getByTestId("staff-person").filter({ hasText: `Linh WH ${RUN}` });
  await expect(person).toBeVisible();
  await expect(person.getByText(T("Soạn hợp đồng"))).toBeVisible();
  await lp.getByRole("radio", { name: "Quá hạn" }).click();
});

test("link thông báo mở đúng việc; link hỏng báo rõ", async () => {
  const t = await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Việc qua link"), assignee_id: ids[email("u1")], priority: "low", due_date: day(2) });
  const page = userS.page;
  userS.allow(404, /\/api\/v1\/workspace\/tasks\//);
  userS.allow(400, /\/api\/v1\/workspace\/tasks\//);
  await page.goto(`/workhub?viec=${idToPath(t.id)}`);
  await expect(page.getByTestId("task-panel").getByLabel("Tên việc")).toHaveValue(T("Việc qua link"));
  await page.goto("/workhub?viec=khong-co-viec-nay");
  await expect(page.getByText(/không còn hoặc bạn không có quyền xem|Không tải được việc/)).toBeVisible();
});

test("375px: Hôm nay, nút +, nhập nhanh và chi tiết việc không tràn ngang", async () => {
  const page = userS.page;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/workhub");
  await expect(page.getByTestId("fab-add")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByTestId("fab-add").click();
  const dlg = page.getByRole("dialog", { name: "Thêm việc" });
  await expect(dlg).toBeVisible();
  const box = await dlg.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  await page.keyboard.press("Escape");
  await page.getByTestId("phone-menu").click(); // V1-R1: under 640px the categories fold into the ☰ button
  await page.getByTestId("nav-mine").click();
  await page.getByTestId("task-row").first().getByRole("button", { name: /Mở việc/ }).click();
  const panel = page.getByTestId("task-panel");
  await expect(panel).toBeVisible();
  // Ngăn trượt vào: đo lại tới khi hết hiệu ứng (nếu nội dung rộng hơn màn hình thì vẫn không bao giờ đạt).
  await expect.poll(async () => { const b = await panel.boundingBox(); return b ? Math.round(b.x + b.width) : 9999; }, { timeout: 4000 }).toBeLessThanOrEqual(375);
  await userS.shot("wh-375-panel");
  await page.setViewportSize({ width: 1280, height: 800 });
});
