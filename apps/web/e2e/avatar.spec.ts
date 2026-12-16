import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin } from "./seed";

/**
 * Profile photo (v1.2): a person sets their own photo on the account page (cropped and scaled to 256px in the browser), sees it in the
 * profile card and the top bar, keeps it after a reload, then removes it (confirmed) and sees the initials again. The picture is a
 * 1×1 PNG made here; the account is made up. Desktop only.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-avatar-${p}-7314`;
const email = (who: string) => `${p}.av${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let s: Session;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Ảnh đại diện chỉ chạy ở desktop");
  await createAdmin(API, email("admin"), `Ảnh Đại Diện ${RUN}`, PASSWORD(), ROOT);
  s = await Session.open(browser, p, "admin");
  await s.login(email("admin"), PASSWORD());
  await expect(s.page.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s.shot("FAILED-avatar").catch(() => undefined);
  s.check();
});
test.afterAll(async () => {
  await s?.close();
});

test("tự đổi ảnh đại diện, thấy ở hồ sơ và top bar, rồi gỡ ảnh", async () => {
  const page = s.page;
  await page.goto("/tai-khoan");
  const profile = page.getByTestId("account-profile");
  const topBar = page.getByRole("link", { name: "Tài khoản của tôi" });
  await expect(profile).toContainText(`Ảnh Đại Diện ${RUN}`);
  await expect(profile.locator("[data-initials]")).toHaveAttribute("data-initials", /\S/);
  await expect(profile.locator("img")).toHaveCount(0);
  await expect(page.getByTestId("avatar-clear")).toHaveCount(0);

  await page.getByTestId("avatar-input").setInputFiles({ name: "anh.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByText("Đã đổi ảnh đại diện")).toBeVisible();
  const photo = profile.locator("img");
  await expect(photo).toBeVisible();
  // The browser uploaded the 256px square it made, and the link really loads.
  await expect.poll(() => photo.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0))).toBe(256);
  await expect(topBar.locator("img")).toBeVisible();
  await expect(profile.locator("[data-initials]")).toHaveAttribute("data-photo", "true");

  await page.reload();
  await expect(profile.locator("img")).toBeVisible();
  await expect(topBar.locator("img")).toBeVisible();

  await page.getByTestId("avatar-clear").click();
  const dialog = page.getByRole("dialog", { name: "Gỡ ảnh đại diện?" });
  await dialog.getByRole("button", { name: "Gỡ ảnh" }).click();
  await expect(page.getByText("Đã gỡ ảnh đại diện")).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(profile.locator("img")).toHaveCount(0);
  await expect(topBar.locator("img")).toHaveCount(0);
  await expect(profile.locator("[data-initials]")).not.toHaveAttribute("data-photo", "true");
  await expect(page.getByTestId("avatar-clear")).toHaveCount(0);
  await s.shot("avatar-cleared");
});
