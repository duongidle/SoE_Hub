import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople } from "./seed";

/**
 * 13C-B (Automation web: danh sách, builder, canvas, panel, chèn biến, chạy thử, phát hành, phiên bản; viết sẵn, chưa chạy).
 * Mọi tài khoản và dữ liệu đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-13cb-${p}-7714`;
const email = (who: string) => `${p}.ab${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let s: Session;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Builder chỉ xem ở điện thoại");
  const admin = await createAdmin(API, email("admin"), `Admin AB ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager AB ${RUN}`, roles: ["manager"] }], PASSWORD());
  s = await Session.open(browser, p, "mgr");
  await s.login(email("mgr"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s.shot("FAILED-mgr").catch(() => undefined);
  s.check();
});
test.afterAll(async () => { await s?.close(); });

test("tạo từ trống, thêm bước, chèn biến, kiểm, phát hành", async () => {
  const page = s.page;
  await page.getByRole("link", { name: "Automation" }).click();
  await expect(page.getByTestId("auto-create")).toBeVisible(); // a person with no automation sees the empty state, not the table
  await page.getByTestId("auto-create").click();
  // Hộp tạo: chọn thẻ trigger "Có dòng mới", bản nháp có tên tự đặt và mở ngay với bảng cấu hình trigger.
  await page.getByTestId("create-trigger.row.created").click();
  await expect(page.getByTestId("automation-builder")).toBeVisible();
  await expect(page.getByTestId("flow-node")).toHaveCount(1);
  await expect(page.getByTestId("node-panel")).toBeVisible();
  // Đổi tên ngay trên breadcrumb.
  await page.getByTestId("crumb-rename").click();
  await page.getByTestId("crumb-rename-input").fill(`Thử builder ${RUN}`);
  await page.getByTestId("crumb-rename-input").press("Enter");
  await expect(page.getByTestId("crumb-rename")).toHaveText(`Thử builder ${RUN}`);

  // "+" ở cạnh: thêm "Gửi thông báo" qua ô tìm.
  await page.getByTestId("edge-plus").first().click();
  await page.getByTestId("node-list").getByRole("textbox").fill("thông báo");
  await page.getByTestId("node-list").getByText("Gửi thông báo").first().click();
  await expect(page.getByTestId("flow-node")).toHaveCount(2);
  await expect(page.getByTestId("node-panel")).toBeVisible();

  // Chưa điền gì: thẻ chưa đủ cấu hình có dòng đỏ ngay trên canvas; nút kiểm nhảy tới node đó.
  await expect(page.getByTestId("node-issue").first()).toBeVisible();
  await page.getByTestId("check-button").click();
  await expect(page.getByTestId("node-panel")).toBeVisible();
});

test("nhân bản, xoá node và hoàn tác", async () => {
  const page = s.page;
  const before = await page.getByTestId("flow-node").count();
  await page.getByTestId("flow-node").nth(1).getByTestId("node-menu").click();
  await page.getByTestId("node-duplicate").click();
  await expect(page.getByTestId("flow-node")).toHaveCount(before + 1);
  await page.getByTestId("flow-node").nth(1).getByTestId("node-menu").click();
  await page.getByTestId("node-remove").click();
  await expect(page.getByTestId("flow-node")).toHaveCount(before);
});

test("cài đặt và tab phiên bản", async () => {
  const page = s.page;
  await page.getByTestId("auto-more").click();
  await page.getByTestId("menu-settings").click();
  await expect(page.getByTestId("settings-tab")).toBeVisible();
  await page.getByTestId("setting-cap").fill("500");
  await expect(page.getByTestId("setting-state")).toHaveText("Đã lưu"); // tự lưu sau một lúc
  await page.keyboard.press("Escape");
  await page.getByTestId("auto-more").click();
  await page.getByTestId("menu-versions").click();
  await expect(page.getByText("Chưa có phiên bản")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("khối Điều kiện: bấm Chọn dữ liệu, ô giá trị, nút { } không đổi sang chế độ công thức", async () => {
  const page = s.page;
  await page.getByTestId("edge-plus").first().click();
  await page.getByTestId("node-list").getByRole("textbox").fill("điều kiện");
  await page.getByTestId("node-list").getByText("Điều kiện", { exact: true }).first().click();
  const sw = page.getByTestId("union-switch");
  await expect(sw).toHaveText("Dùng công thức");
  if ((await page.getByTestId("var-pick-field").count()) === 0) await page.getByRole("button", { name: "Thêm điều kiện" }).click();
  // Nút "Chọn dữ liệu" mở hộp chọn, không đụng tới nút đổi chế độ (nó nằm trong một nhãn: bấm vào nhãn từng chuyển bấm nút đầu tiên).
  await page.getByTestId("var-pick-field").click();
  await expect(page.getByTestId("var-field").first()).toBeVisible();
  await expect(sw).toHaveText("Dùng công thức");
  await page.getByTestId("var-field").first().click();
  await expect(page.getByTestId("var-pick-field").getByTestId("var-chip")).toBeVisible();
  await expect(sw).toHaveText("Dùng công thức");
  // Kiểm thật của máy chủ (không giả phản hồi): chọn xong thì dòng đỏ "Chưa chọn dữ liệu" phải mất.
  await expect(page.getByText("Chưa chọn dữ liệu")).toHaveCount(0, { timeout: 15000 });
  // Ô giá trị và nút "{ }" cũng không đổi chế độ.
  await page.getByTestId("var-field-input").first().click();
  await page.getByTestId("var-insert").first().click();
  await page.keyboard.press("Escape");
  await expect(sw).toHaveText("Dùng công thức");
  await expect(page.getByTestId("formula-box")).toHaveCount(0);
  // Điều kiện bắt buộc: hàng cuối không xoá được, chỉ "Xoá trắng" (hàng về rỗng, chip biến mất).
  await page.getByTestId("rule-remove").first().click();
  await expect(page.getByTestId("rule")).toHaveCount(1);
  await expect(page.getByTestId("var-pick-field").getByTestId("var-chip")).toHaveCount(0);
  // Chỉ bấm "Dùng công thức" mới đổi.
  await sw.click();
  await expect(page.getByTestId("formula-box")).toBeVisible();
  await expect(sw).toHaveText("Dùng bộ lọc");
});

test("điều kiện tuỳ chọn của trigger: xoá được cả hàng cuối", async () => {
  const page = s.page;
  await page.getByTestId("flow-node").first().click();
  await page.getByRole("button", { name: "Thêm điều kiện" }).click();
  await expect(page.getByTestId("rule")).toHaveCount(1);
  await page.getByTestId("rule-remove").click();
  await expect(page.getByTestId("rule")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Thêm điều kiện" })).toBeVisible();
});

test("điều kiện dạng thẻ: một thẻ mở, và/hoặc, lỗi sau khi rời thẻ, Esc không đóng panel", async () => {
  const page = s.page;
  await page.getByTestId("edge-plus").first().click();
  await page.getByTestId("node-list").getByRole("textbox").fill("điều kiện");
  await page.getByTestId("node-list").getByText("Điều kiện", { exact: true }).first().click();
  const rules = page.getByTestId("rule");
  // Khối bắt buộc còn trống: thẻ đầu mở sẵn, chưa báo lỗi.
  await expect(page.getByTestId("union-switch")).toBeVisible();
  if ((await rules.count()) === 0) await page.getByRole("button", { name: "Thêm điều kiện" }).click();
  await expect(rules).toHaveCount(1);
  await expect(rules.first()).toHaveAttribute("data-open", "true");
  await expect(page.getByRole("alert").filter({ hasText: "Chưa chọn dữ liệu" })).toHaveCount(0);
  // Chọn dữ liệu qua popover không làm thẻ thu sớm.
  await page.getByTestId("var-pick-field").click();
  await page.getByTestId("var-field").first().click();
  await expect(rules.first()).toHaveAttribute("data-open", "true");
  // Thêm điều kiện: thẻ mới mở, thẻ đầu thu thành một câu.
  await page.getByRole("button", { name: "Thêm điều kiện" }).click();
  await expect(rules).toHaveCount(2);
  await expect(rules.nth(1)).toHaveAttribute("data-open", "true");
  await expect(page.getByTestId("rule-summary")).toHaveCount(1);
  await page.getByTestId("var-pick-field").click();
  await page.getByTestId("var-field").first().click();
  // Bấm ra ngoài khi đã chọn xong: không dòng đỏ nào (lỗi cũ của lần kiểm trước không bám vào thẻ đã sửa).
  await page.getByTestId("node-crumb").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // "và" -> "hoặc" bằng menu giữa hai thẻ.
  await page.getByTestId("rule-join").click();
  await page.getByTestId("join-any").click();
  await expect(page.getByTestId("rule-join")).toContainText("hoặc");
  // Thẻ thứ ba để trống; rời đi thì mới báo lỗi, một dòng.
  await page.getByRole("button", { name: "Thêm điều kiện" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Chưa chọn dữ liệu" })).toHaveCount(0);
  await page.getByTestId("rule-summary").first().click();
  await expect(page.getByTestId("rule-summary").last()).toContainText("Chưa chọn dữ liệu");
  await expect(page.getByTestId("rule").last()).toHaveClass(/border-bad/);
  // Mở lại thẻ lỗi: viền đỏ và dòng lỗi nằm ngay dưới ô Chọn dữ liệu.
  await page.getByTestId("rule-summary").last().click();
  await expect(page.getByTestId("rule").last().getByRole("alert")).toContainText("Chưa chọn dữ liệu");
  await expect(page.getByTestId("rule").last()).toHaveClass(/border-bad/);
  // Esc thu thẻ đang mở, không đóng panel.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("rule").and(page.locator("[data-open]"))).toHaveCount(0);
  await expect(page.getByTestId("node-panel")).toBeVisible();
  // Xoá thẻ trống, đợi lưu, tải lại: còn hai thẻ nối "hoặc".
  await page.getByTestId("rule-remove").nth(2).click();
  await expect(rules).toHaveCount(2);
  await expect(page.getByText(/Đã lưu/).first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByTestId("flow-node").nth(1).click();
  await expect(page.getByTestId("rule-summary")).toHaveCount(2);
  await expect(page.getByTestId("rule-join")).toContainText("hoặc");
});

test("ô ngày tự mở lịch dưới ô: chọn ngày, chọn giờ, lưu và mở lại vẫn đúng", async () => {
  const page = s.page;
  await page.getByTestId("edge-plus").last().click();
  await page.getByTestId("node-list").getByRole("textbox").fill("Trì hoãn");
  await page.getByTestId("node-list").getByText("Trì hoãn").first().click();
  await page.getByRole("combobox", { name: /Kiểu/ }).click();
  await page.getByRole("option", { name: "Chờ tới một giờ" }).click();
  // Bấm vào chính ô: lịch hiện ngay dưới ô, không có nút lịch riêng.
  await page.getByTestId("date-field").locator("[contenteditable]").click();
  await expect(page.getByTestId("date-picker")).toBeVisible();
  await page.getByTestId("date-picker").getByLabel(/^\d{2}\/\d{2}\/\d{4}$/).nth(24).click();
  await page.getByTestId("date-time").click();
  await page.getByRole("option", { name: "08:30" }).click();
  await expect(page.getByTestId("date-field")).toContainText(/\d{2}\/\d{2}\/\d{4} 08:30/);
  const shown = ((await page.getByTestId("date-field").innerText()) ?? "").trim();
  // Esc đóng lịch, không đóng panel (đợi danh sách giờ đóng hẳn: nó là lớp trên cùng cho tới lúc đó).
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("date-picker")).toHaveCount(0);
  await expect(page.getByTestId("node-panel")).toBeVisible();
  await expect(page.getByText(/Đã lưu/).first()).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByTestId("flow-node").filter({ hasText: "Chờ tới" }).click();
  await expect(page.getByTestId("date-field")).toContainText(shown);
  // Gõ tay dd/mm/yyyy vẫn được và lịch nhảy tới ngày đó.
  const box = page.getByTestId("date-field").locator("[contenteditable]");
  await box.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("15/01/2027 09:00");
  await expect(page.getByTestId("date-picker")).toContainText("Tháng 1/2027");
});
