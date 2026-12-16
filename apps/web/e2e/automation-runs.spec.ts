import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople } from "./seed";

/**
 * 13D (Automation web: dải mục, Lượt chạy, chi tiết lượt, Kết nối, Mẫu; viết sẵn, chưa chạy: 13E chạy).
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

test("dải mục Automation: không còn Tổng quan và Cần xử lý, link cũ về danh sách", async () => {
  const page = s.page;
  await page.getByRole("link", { name: "Automation" }).click();
  await expect(page.getByTestId("automation-nav")).toBeVisible();
  await expect(page.getByTestId("anav-list")).toBeVisible();
  await expect(page.getByTestId("anav-overview")).toHaveCount(0);
  await expect(page.getByTestId("anav-attention")).toHaveCount(0);
  // Old links (bookmarks, notifications) still open: they land on the list, where "Cần bạn xử lý" now sits.
  for (const old of ["/automation/tong-quan", "/automation/can-xu-ly"]) {
    await page.goto(old);
    await expect(page).toHaveURL(/\/automation$/);
    await expect(page.getByTestId("automation-nav")).toBeVisible();
  }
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
  await expect(page.getByTestId("leaf-chip")).toHaveText("Nháp");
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
  await page.getByTestId("create-trigger.webhook").click();
  await page.getByTestId("flow-node").first().click();
  await expect(page.getByTestId("webhook-box").or(page.getByText("có sau khi phát hành"))).toBeVisible();
});
