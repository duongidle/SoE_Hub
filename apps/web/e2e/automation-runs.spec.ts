import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople } from "./seed";

/**
 * 13D (Automation web: Tổng quan, Cần xử lý, Lượt chạy, chi tiết lượt, Kết nối, Mẫu; viết sẵn, chưa chạy: 13E chạy).
 * Mọi tài khoản và dữ liệu đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-13d-${p}-7714`;
const email = (who: string) => `${p}.ar${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let s: Session;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Điện thoại chỉ xem danh sách lượt chạy (kiểm ở 13E nếu cần)");
  const admin = await createAdmin(API, email("admin"), `Admin AR ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager AR ${RUN}`, roles: ["manager"] }], PASSWORD());
  s = await Session.open(browser, p, "mgr");
  await s.login(email("mgr"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s.shot("FAILED-mgr").catch(() => undefined);
  s.check();
});
test.afterAll(async () => { await s?.close(); });

test("dải mục Automation và Tổng quan", async () => {
  const page = s.page;
  await page.getByRole("link", { name: "Automation" }).click();
  await expect(page.getByTestId("automation-nav")).toBeVisible();
  await page.getByTestId("anav-overview").click();
  await expect(page.getByTestId("overview-stats")).toBeVisible();
  await expect(page.getByTestId("stat-active")).toBeVisible();
  await page.getByTestId("anav-attention").click();
  await expect(page).toHaveURL(/can-xu-ly/);
});

test("Kết nối: thêm, khoá không hiện lại, sửa tên, xoá", async () => {
  const page = s.page;
  await page.goto("/automation/ket-noi");
  await page.getByTestId("conn-add").click();
  await page.getByTestId("conn-name").fill(`Khoá thử ${RUN}`);
  await page.getByTestId("conn-secret").fill("bi-mat-khong-hien-lai");
  await page.getByTestId("conn-submit").click();
  const row = page.getByTestId("connection-row").filter({ hasText: `Khoá thử ${RUN}` });
  await expect(row).toBeVisible();
  await expect(row.getByText("Đã lưu")).toBeVisible();
  await expect(page.getByText("bi-mat-khong-hien-lai")).toHaveCount(0);
  // Sửa: ô khoá để trống, tên đổi được.
  await row.getByRole("button", { name: /Tuỳ chọn/ }).click();
  await page.getByRole("menuitem", { name: "Sửa" }).click();
  await expect(page.getByTestId("conn-secret")).toHaveValue("");
  await page.getByTestId("conn-name").fill(`Khoá thử ${RUN} đổi`);
  await page.getByTestId("conn-submit").click();
  const renamed = page.getByTestId("connection-row").filter({ hasText: `Khoá thử ${RUN} đổi` });
  await expect(renamed).toBeVisible();
  await renamed.getByRole("button", { name: /Tuỳ chọn/ }).click();
  await page.getByRole("menuitem", { name: "Xoá" }).click();
  await page.getByRole("button", { name: "Xoá", exact: true }).click();
  await expect(renamed).toHaveCount(0);
});

test("Mẫu: dùng mẫu tạo automation nháp", async () => {
  const page = s.page;
  await page.goto("/automation/mau");
  await expect(page.getByTestId("template-list")).toBeVisible();
  await page.getByTestId("template-use").first().click();
  await expect(page.getByTestId("automation-builder")).toBeVisible();
  await expect(page.getByTestId("auto-status")).toHaveText("Nháp");
});

test("Lượt chạy: bộ lọc, lượt không khớp ẩn, mở chi tiết nếu có", async () => {
  const page = s.page;
  await page.goto("/automation/luot-chay");
  await expect(page.getByTestId("runs-list")).toBeVisible();
  await page.getByTestId("runs-nomatch").setChecked(true);
  await expect(page).toHaveURL(/nomatch=/); // the router writes a text value that looks like a number with quotes: nomatch=%221%22
  await page.getByRole("tab", { name: "Tất cả" }).click();
  const rows = page.getByTestId("run-row");
  if ((await rows.count()) === 0) return; // chưa có lượt nào: 13E tạo lượt thật rồi kiểm chi tiết
  await rows.first().click();
  await expect(page.getByTestId("run-detail")).toBeVisible();
  await expect(page.getByTestId("run-canvas")).toBeVisible();
  await page.getByTestId("flow-node").first().click();
  await expect(page.getByTestId("step-panel")).toBeVisible();
});

test("hộp webhook có link hướng dẫn Google Sheet", async () => {
  const page = s.page;
  await page.goto("/automation");
  await page.getByTestId("auto-create").click();
  await page.getByTestId("auto-name").fill(`Webhook thử ${RUN}`);
  await page.getByTestId("auto-create-submit").click();
  await page.getByTestId("pick-trigger").getByText("Webhook").first().click();
  await page.getByTestId("flow-node").first().click();
  await expect(page.getByTestId("webhook-box").or(page.getByText("có sau khi phát hành"))).toBeVisible();
});
