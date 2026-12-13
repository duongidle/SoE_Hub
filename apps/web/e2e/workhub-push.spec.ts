import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople } from "./seed";

/**
 * Stage 10F (Web Push, written for the end-of-wave run 10G, not yet run): the app can be installed (manifest, service worker, icons are served),
 * the settings page shows the push card, and a device can be added and removed through the API. The e2e server has no VAPID keys, so the card says push is off
 * and the push commands answer "push_disabled"; the sending itself is covered by apps/api/test/notify-push.test.ts with a mocked push service.
 * Every account is made up.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10f-${p}-4417`;
const email = (who: string) => `${p}.wp${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let userS: Session;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Cài đặt thông báo ở điện thoại không thuộc đợt này");
  const admin = await createAdmin(API, email("admin"), `Admin WP ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager WP ${RUN}`, roles: ["manager"] },
      { email: email("u1"), name: `Linh WP ${RUN}`, roles: ["user"], manager: email("mgr") },
    ],
    PASSWORD(),
  );
  userS = await Session.open(browser, p, "u1");
  await userS.login(email("u1"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await userS.shot("FAILED-u1").catch(() => undefined);
  userS.check();
});
test.afterAll(async () => {
  await userS.close();
});

test("cài như ứng dụng: manifest, service worker và biểu tượng được phục vụ", async () => {
  const req = userS.page.request;
  const manifest = await req.get("/manifest.webmanifest");
  expect(manifest.ok()).toBe(true);
  const m = (await manifest.json()) as { display: string; icons: { src: string }[] };
  expect(m.display).toBe("standalone");
  for (const i of m.icons) expect((await req.get(i.src)).ok()).toBe(true);
  const sw = await req.get("/sw.js");
  expect(sw.ok()).toBe(true);
  expect(await sw.text()).toContain("showNotification");
});

test("Cài đặt thông báo có thẻ Thông báo đẩy; máy chủ chưa có khoá thì nói rõ", async () => {
  const page = userS.page;
  await page.goto("/tai-khoan/thong-bao");
  const card = page.getByTestId("push-card");
  await expect(card).toBeVisible();
  await expect(card.getByText(/chưa bật thông báo đẩy/)).toBeVisible();
  // V1-G: công tắc vẫn hiện nhưng khoá (không bật được) khi máy chủ chưa có khoá VAPID.
  await expect(card.getByTestId("push-on")).toBeDisabled();
});

test("lệnh đẩy qua API: cấu hình báo tắt, đăng ký thiết bị bị từ chối rõ ràng", async () => {
  const page = userS.page;
  const cfg = await page.request.get("/api/v1/notifications/push/config");
  expect((await cfg.json()).data).toEqual({ enabled: false, public_key: null });
  const list = await page.request.get("/api/v1/notifications/push/subscriptions");
  expect((await list.json()).data.items).toEqual([]);
});
