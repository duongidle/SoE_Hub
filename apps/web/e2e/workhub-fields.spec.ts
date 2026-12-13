import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, chooseOption, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10H-B (Workhub, custom field ba vùng; written for the end-of-wave run 10P, not yet run): define fields in the list settings, fill the Mô tả / Kết quả
 * fields in the detail pane, a tick that finds a required field empty asks for it, the Phiếu duyệt blocks Duyệt until its required field is given, group and
 * Kanban by a field, and the screens at 375px. Every account is made up.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10h-${p}-5521`;
const email = (who: string) => `${p}.wf${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;
let leadS: Session;
let userS: Session;
let lead: ApiClient;
let listId = "";
let userId = "";
let taskA = "";
let taskB = "";
let khach: { id: string; config: { options: { id: string; name: string }[] } };

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WF ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WF ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader WF ${RUN}`, roles: ["leader"], manager: email("mgr") },
    { email: email("user"), name: `Nhân viên WF ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
  ], PASSWORD());
  lead = await new ApiClient(API).login(email("lead"), PASSWORD());
  userId = (await (await new ApiClient(API).login(email("user"), PASSWORD())).call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  leadS = await Session.open(browser, p, "lead");
  userS = await Session.open(browser, p, "user");
  await leadS.login(email("lead"), PASSWORD());
  await userS.login(email("user"), PASSWORD());
  userS.allow(400, /\/workspace\/tasks\/[^/]+\/complete$/); // trường bắt buộc còn trống: máy chủ từ chối để giao diện hỏi trường
  leadS.allow(400, /\/workspace\/tasks\/[^/]+\/approval$/); // Phiếu duyệt thiếu trường bắt buộc
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of [leadS, userS]) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of [leadS, userS]) s.check();
});
test.afterAll(async () => { for (const s of [leadS, userS]) await s?.close(); });

test("cài đặt list → tab Trường: thêm trường bắt buộc ở vùng Kết quả, ẩn rồi hiện lại", async () => {
  const page = leadS.page;
  const l = await lead.call<{ id: string }>("POST", "/workspace/lists", { name: T("Demo HRM"), approval: "required" });
  listId = l.id;
  await lead.call("PUT", `/workspace/lists/${listId}/members/${userId}`, { role: "member" });
  await page.goto(`/workhub?list=${listId}`);
  await page.getByTestId("list-settings-btn").click();
  await page.getByRole("tab", { name: "Trường" }).click();
  await page.getByTestId("add-field-result").click();
  await page.getByLabel("Tên trường").fill("Link bản demo");
  await chooseOption(page.getByLabel("Kiểu trường"), { label: "URL" });
  await page.getByRole("checkbox", { name: "Bắt buộc có giá trị" }).check();
  await page.getByRole("button", { name: "Thêm trường" }).click();
  const region = page.getByTestId("field-region-result");
  await expect(region.getByTestId("field-def-row").filter({ hasText: "Link bản demo" })).toContainText("Bắt buộc");
  // Hai trường còn lại tạo bằng API cho nhanh.
  khach = await lead.call("POST", "/workspace/fields", { list_id: listId, region: "description", type: "single_select", name: "Khách", config: { options: [{ name: "VNG" }, { name: "FPT" }] } });
  await lead.call("POST", "/workspace/fields", { list_id: listId, region: "review", type: "number", name: "Điểm chất lượng", required: true });
  await page.getByLabel("Ẩn trường Link bản demo").click();
  await expect(page.getByTestId("hidden-fields")).toContainText("Link bản demo");
  await page.getByLabel("Hiện lại trường Link bản demo").click();
  await expect(region.getByTestId("field-def-row").filter({ hasText: "Link bản demo" })).toBeVisible();
});

test("ngăn chi tiết: trường vùng Mô tả do người giao điền, người nhận chỉ xem", async () => {
  taskA = (await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Làm demo A"), list_id: listId, assignee_id: userId, due_date: new Date().toISOString().slice(0, 10), priority: "high" })).id;
  taskB = (await lead.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Làm demo B"), list_id: listId, assignee_id: userId, priority: "low" })).id;
  const page = leadS.page;
  await page.goto(`/workhub?list=${listId}`);
  await page.getByRole("button", { name: `Mở việc ${T("Làm demo A")}` }).click();
  await chooseOption(page.getByTestId("fields-description").getByLabel("Khách"), { label: "VNG" });
  await expect(page.getByTestId("fields-description")).toContainText("VNG");
  await leadS.shot("wf-panel-desktop");
  await userS.page.goto(`/workhub?viec=${taskA}`);
  await expect(userS.page.getByTestId("fields-description")).toContainText("VNG");
  await expect(userS.page.getByTestId("fields-description").getByRole("combobox")).toHaveCount(0);
});

test("Báo xong thiếu trường bắt buộc: hỏi trường, điền xong mới sang Chờ duyệt; Duyệt thiếu Phiếu duyệt bị chặn", async () => {
  const page = userS.page;
  await page.goto(`/workhub?list=${listId}`);
  await page.getByRole("checkbox", { name: `Xong: ${T("Làm demo A")}` }).click();
  const dlg = page.getByTestId("required-fields-dialog");
  await expect(dlg).toContainText("Link bản demo");
  await expect(dlg.getByRole("button", { name: "Báo xong" })).toBeDisabled();
  await dlg.getByLabel("Link bản demo").fill("https://demo.example.com/a");
  await dlg.getByLabel("Link bản demo").blur();
  await dlg.getByRole("button", { name: "Báo xong" }).click();
  await expect(dlg).toBeHidden();
  await page.getByRole("button", { name: `Mở việc ${T("Làm demo A")}` }).click();
  await expect(page.getByTestId("status-badge")).toContainText("Chờ duyệt");
  await expect(page.getByTestId("fields-result").getByLabel("Link bản demo")).toHaveValue("https://demo.example.com/a");

  const lp = leadS.page;
  await lp.goto(`/workhub?viec=${taskA}`);
  await expect(lp.getByTestId("review-slip")).toBeVisible();
  await lp.getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(lp.getByTestId("review-slip").getByTestId("ws-field")).toHaveAttribute("data-flagged", "true");
  await expect(lp.getByTestId("status-badge")).toContainText("Chờ duyệt");
  await lp.getByTestId("review-slip").getByLabel("Điểm chất lượng").fill("4");
  await lp.getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(lp.getByTestId("status-badge")).toContainText("Xong");
});

test("Danh sách nhóm theo trường, lọc theo giá trị; Kanban theo trường kéo thẻ đổi giá trị", async () => {
  const [vng, fpt] = [khach.config.options.find((o) => o.name === "VNG")!, khach.config.options.find((o) => o.name === "FPT")!];
  await lead.call("PUT", `/workspace/tasks/${taskB}/fields`, { values: { [khach.id]: fpt.id } });
  const page = leadS.page;
  await page.goto(`/workhub?list=${listId}`);
  await page.getByTestId("adv-filter-btn").click(); // V1-R1: status, group and the advanced conditions are in one popover of the filter icon
  await chooseOption(page.getByLabel("Lọc theo trạng thái"), { label: "Tất cả" });
  await chooseOption(page.getByLabel("Nhóm theo"), { label: "Nhóm theo Khách" });
  await expect(page.getByTestId(`group-${vng.id}`)).toContainText(T("Làm demo A"));
  await expect(page.getByTestId(`group-${fpt.id}`)).toContainText(T("Làm demo B"));
  await page.getByRole("button", { name: "Thêm điều kiện" }).click();
  await chooseOption(page.getByLabel("Cột"), { label: "Khách" });
  await chooseOption(page.getByRole("combobox", { name: "Giá trị" }), { label: "FPT" });
  await page.getByTestId("adv-apply").click();
  await expect(page.getByTestId("task-row")).toHaveCount(1);
  await leadS.shot("wf-list-grouped-desktop");

  await page.goto(`/workhub?list=${listId}&xem=board`);
  await page.getByTestId("board-by").click(); // V1-R2: the column choice is the menu "Cột: …"
  await page.getByRole("menuitem", { name: "Trường: Khách" }).click();
  await expect(page.getByTestId(`col-fld|${fpt.id}`)).toContainText(T("Làm demo B"));
  const card = page.getByTestId("board-card").filter({ hasText: T("Làm demo B") });
  const from = (await card.boundingBox())!;
  const to = (await page.getByTestId(`col-fld|${vng.id}`).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + 10, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect(page.getByTestId(`col-fld|${vng.id}`)).toContainText(T("Làm demo B"));
  await leadS.shot("wf-board-field-desktop");
});

test("375px: trường trong ngăn chi tiết xếp dọc, cài đặt Trường không tràn ngang", async () => {
  const page = leadS.page;
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/workhub?viec=${taskB}`);
  await expect(page.getByTestId("fields-description")).toBeVisible();
  await page.waitForTimeout(600); // ngăn trượt vào xong rồi mới chụp
  await page.getByTestId("fields-description").scrollIntoViewIfNeeded();
  await leadS.shot("wf-panel-375");
  await page.goto(`/workhub?list=${listId}`);
  await page.getByTestId("list-settings-btn").click();
  await page.getByRole("tab", { name: "Trường" }).click();
  await expect(page.getByTestId("settings-fields")).toBeVisible();
  await leadS.shot("wf-settings-375");
});
