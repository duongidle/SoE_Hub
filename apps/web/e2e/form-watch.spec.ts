import path from "node:path";
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/** v1.2: "Nhận thông báo khi có phản hồi mới": the owner switches it on in Thiết lập, a response comes in, the bell shows it, a click opens the Phản hồi tab. Desktop only. */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const PASSWORD = () => `Kiem-thu-fw-${p}-5521`;
const email = (who: string) => `${p}.fw${who}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let mgr: Session;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Chỉ chạy ở desktop");
  const admin = await createAdmin(API, email("admin"), `Admin FW ${p}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager FW ${p}`, roles: ["manager"] },
    { email: email("u1"), name: `Thành viên FW ${p}`, roles: ["user"], manager: email("mgr") },
  ], PASSWORD());
  mgr = await Session.open(browser, p, "mgr");
  await mgr.login(email("mgr"), PASSWORD());
  await expect(mgr.page.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await mgr.shot("FAILED-mgr").catch(() => undefined);
  mgr.check();
});
test.afterAll(async () => {
  await mgr.close();
});

test("bật công tắc, có phản hồi thì chuông báo, bấm mở tab Phản hồi", async () => {
  test.setTimeout(120_000);
  const mgrApi = await new ApiClient(API).login(email("mgr"), PASSWORD());
  const userApi = await new ApiClient(API).login(email("u1"), PASSWORD());
  const dh = await mgrApi.call<{ id: string }>("POST", "/datahubs", { name: `Khảo sát FW ${p}` });
  const f = await mgrApi.call<{ id: string; code: string }>("POST", "/forms", { name: `Đăng ký demo ${p}`, datahub_id: dh.id });
  await mgrApi.call("PUT", `/forms/${f.id}/draft`, { config: { title: "Đăng ký demo", description: "", appearance: {}, blocks: [{ id: "n", type: "question", input: "text", label: "Tên" }] } });
  await mgrApi.call("POST", `/forms/${f.id}/create-columns`, {});
  await mgrApi.call("POST", `/forms/${f.id}/publish`, {});
  await mgrApi.call("PATCH", `/forms/${f.id}`, { access: "all_accounts" });

  const page = mgr.page;
  await page.goto(`/form/${f.id}`);
  await page.getByRole("tab", { name: "Thiết lập" }).click();
  await page.getByTestId("settings-nav-receive").click();
  const box = page.getByTestId("notify-new-response").getByRole("checkbox");
  await expect(box).toBeEnabled();
  await expect(box).not.toBeChecked();
  await box.click();
  await expect(box).toBeChecked();
  await expect(page.getByTestId("notify-new-response")).not.toContainText("Sắp có");
  await page.waitForTimeout(500);
  await page.screenshot({ path: "/private/tmp/claude-501/s/056527334973/scratchpad/fb-congtac.png" });

  const before = await mgr.bellCount();
  await userApi.call("POST", `/fill/${f.code}/submit`, { answers: { n: "Nguyễn Văn A" }, attempt_id: randomUUID() });
  await expect.poll(() => mgr.bellCount(), { message: "chuông cập nhật qua SSE" }).toBeGreaterThan(before);
  await page.getByRole("button", { name: /^Thông báo/ }).click();
  const item = page.getByTestId("notification-item").filter({ hasText: "Có phản hồi mới" }).first();
  await expect(item).toContainText(`Đăng ký demo ${p}`);
  await expect(item).not.toContainText("Nguyễn Văn A");
  await item.click();
  await expect(page).toHaveURL(/\/form\/.*buoc=phan-hoi/);
  await expect(page.getByTestId("resp-stats")).toBeVisible();
});
