import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople } from "./seed";

/**
 * 12H-47A: personal appearance. Pick an accent and a backdrop on Cài đặt → Giao diện: it applies at once, survives a reload,
 * the sign-in page stays Classic, and "Về mặc định (Classic)" brings Classic back. Invented data only.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const PASSWORD = () => `Kiem-thu-12h47-${p}-4412`;
const RUN = Date.now().toString(36);
const email = (who: string) => `${p}.t${who}${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const SHOTS = process.env.T47_SHOTS ?? path.join(process.cwd(), "e2e/results/stage12h47");
let s: Session;

const primary = (page: Page) => page.evaluate(() => document.documentElement.style.getPropertyValue("--primary").trim());
const appBg = (page: Page) => page.evaluate(() => document.documentElement.style.getPropertyValue("--app-bg").trim());
const shot = async (name: string) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await s.page.setViewportSize({ width: 1440, height: 900 });
  await s.page.waitForTimeout(400);
  await s.page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  const admin = await createAdmin(API, email("admin"), `Admin 12H47 ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("u1"), name: `Thành viên 12H47 ${RUN}`, roles: ["manager"] }], PASSWORD());
  s = await Session.open(browser, p, "u1");
  await s.login(email("u1"), PASSWORD());
  // The sign-in request must finish before the first goto, or the goto aborts it and the page stays on the sign-in form.
  await expect(s.page.getByRole("navigation", { name: "Menu chính" })).toBeVisible();
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s.shot("FAILED").catch(() => undefined);
  s.check();
});
test.afterAll(async () => { await s.close(); });

test("chọn màu nhấn và nền: áp ngay, tải lại vẫn giữ, trang đăng nhập vẫn Classic, Về mặc định trả Classic", async () => {
  const page = s.page;
  await page.goto("/tai-khoan/giao-dien");
  await expect(page.getByTestId("appearance")).toBeVisible();
  expect(await primary(page)).toBe("");
  await shot("giao-dien-classic");

  // Xanh ngọc + ảnh Biển
  await page.getByTestId("accent-teal").click();
  await expect(page.getByTestId("accent-teal")).toHaveAttribute("aria-checked", "true");
  expect(await primary(page)).toBe("#0f766e");
  await page.getByTestId("backdrop-img-bien").click();
  expect(await appBg(page)).toContain("/themes/img-bien.webp");
  await page.getByTestId("page-cream").click();
  await expect(page.getByTestId("theme-reset")).toBeEnabled();
  await page.waitForResponse((r) => r.url().includes("/me/prefs/theme") && r.request().method() === "PUT").catch(() => undefined);
  await page.waitForTimeout(500);
  await shot("giao-dien-ngoc-bien");
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Menu chính" })).toBeVisible();
  await shot("tong-quan-ngoc-bien");

  // Tải lại: vẫn giữ (từ máy chủ), và nhìn ngay từ lần vẽ đầu (script trong index.html).
  await page.reload();
  expect(await primary(page)).toBe("#0f766e");
  expect(await appBg(page)).toContain("/themes/img-bien.webp");
  await page.goto("/tai-khoan/giao-dien");
  await expect(page.getByTestId("accent-teal")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("backdrop-img-bien")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("page-cream")).toHaveAttribute("aria-checked", "true");

  // Cam + màu trơn
  await page.getByTestId("accent-orange").click();
  await page.getByTestId("backdrop-solid-mint").click();
  await page.getByTestId("page-classic").click();
  expect(await primary(page)).toBe("#c2410c");
  await page.waitForTimeout(500);
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Menu chính" })).toBeVisible();
  await shot("tong-quan-cam-tron");

  // Chế độ Tối (47B): html có data-theme="dark", nền body và thẻ tối, màu nhấn là bản tối; trở lại Sáng thì mất.
  await page.goto("/tai-khoan/giao-dien");
  await page.getByTestId("mode-dark").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const luma = (c: string) => { const m = /(\d+)\D+(\d+)\D+(\d+)/.exec(c)!; return (0.2126 * +m[1]! + 0.7152 * +m[2]! + 0.0722 * +m[3]!) / 255; };
  const colorOf = (sel: string, prop: "backgroundColor" | "color") => page.evaluate(([s, pr]) => getComputedStyle(document.querySelector(s!)!)[pr as "color"], [sel, prop]);
  const tokenColor = (n: string) => page.evaluate((v) => { const e = document.createElement("i"); e.style.color = `var(${v})`; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; }, n);
  expect(luma(await tokenColor("--card"))).toBeLessThan(0.15);
  expect(luma(await tokenColor("--background"))).toBeLessThan(0.15);
  expect(luma(await colorOf("main", "color"))).toBeGreaterThan(0.5);
  expect(await primary(page)).toBe("#fb923c");
  await expect(page.getByTestId("appearance")).toBeVisible();
  await shot("giao-dien-toi");
  await page.getByTestId("mode-light").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");

  // Đăng xuất: trang đăng nhập luôn Classic.
  await s.logout();
  await expect(page).toHaveURL(/dang-nhap/);
  expect(await primary(page)).toBe("");
  await page.reload();
  expect(await primary(page)).toBe("");
  await s.login(email("u1"), PASSWORD());
  await expect(page.getByRole("navigation", { name: "Menu chính" })).toBeVisible();
  expect(await primary(page)).toBe("#c2410c");
  await page.goto("/tai-khoan/giao-dien");
  await expect(page.getByTestId("accent-orange")).toHaveAttribute("aria-checked", "true");

  // Về mặc định
  await page.getByTestId("theme-reset").click();
  await expect(page.getByTestId("accent-classic")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("backdrop-classic")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("theme-reset")).toBeDisabled();
  expect(await primary(page)).toBe("");
  expect(await appBg(page)).toBe("");
  await page.waitForTimeout(500);
  await page.reload();
  expect(await primary(page)).toBe("");
  await shot("giao-dien-classic-sau-reset");
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Menu chính" })).toBeVisible();
  await shot("tong-quan-classic");
});
