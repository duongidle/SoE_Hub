import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/** 13J-D: hộp "Thêm bước" chọn ứng dụng trước, rồi thao tác. Mọi dữ liệu đều là dữ liệu bịa. */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-13jd-${p}-7714`;
const email = (who: string) => `${p}.cv${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const SHOTS = process.env.E2E_SHOT_DIR;
let usr: ApiClient;
let s: Session;

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const shot = async (name: string) => { if (SHOTS) await s.page.screenshot({ path: path.join(SHOTS, `jd-${name}.png`) }); };

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Builder chỉ xem ở điện thoại");
  const admin = await createAdmin(API, email("admin"), `Admin PK ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager PK ${RUN}`, roles: ["manager"] }, { email: email("usr"), name: `Thành viên PK ${RUN}`, roles: ["user"], manager: email("mgr") }], PASSWORD());
  usr = await new ApiClient(API).login(email("usr"), PASSWORD());
  s = await Session.open(browser, p, "usr");
  await s.login(email("usr"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s.shot("FAILED-picker").catch(() => undefined);
});
test.afterAll(async () => { await s?.close(); });

let id = "";
test("ứng dụng trước: lưới có Điều kiện và lặp, Workhub, Knowledge…; không còn 'Thao tác khác'", async () => {
  const page = s.page;
  const made = await usr.call<{ id: string }>("POST", "/automations", { kind: "personal", name: `Chọn ứng dụng ${RUN}`, flow: { nodes: [node("t1", "trigger.manual", {})], edges: [] } });
  id = made.id;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/automation/${id}`);
  await page.getByTestId("edge-plus").first().click();
  const list = page.getByTestId("picker-panel");
  await expect(list.getByTestId("app-logic")).toBeVisible();
  await expect(list.getByTestId("app-workhub")).toContainText("thao tác");
  await expect(list.getByTestId("app-knowledge")).toBeVisible();
  await expect(list.getByText("Thao tác khác")).toHaveCount(0);
  await shot("luoi");
});

test("bấm ứng dụng: danh sách thao tác, quay lại; chọn thao tác registry tạo node có sẵn thao tác", async () => {
  const page = s.page;
  const list = page.getByTestId("picker-panel");
  await list.getByTestId("app-knowledge").click();
  await expect(list.getByTestId("app-back")).toContainText("Knowledge");
  await shot("trong-ung-dung");
  await list.getByTestId("app-back").click();
  await expect(list.getByTestId("app-knowledge")).toBeVisible();
  await list.getByTestId("app-knowledge").click();
  const first = list.locator('[data-testid^="pick-op-"]').first();
  const label = (await first.locator("span.font-medium").textContent())!.trim();
  await first.click();
  await expect(page.getByTestId("flow-node")).toHaveCount(2);
  await expect(page.locator('[data-testid="flow-node"]').nth(1).getByTestId("step-title")).toHaveText(label);
});

test("tìm phẳng mọi ứng dụng có nhãn ứng dụng; Backspace khi ô tìm trống về lưới; Esc đóng", async () => {
  const page = s.page;
  await page.getByTestId("edge-plus").last().click();
  const list = page.getByTestId("picker-panel");
  await list.getByRole("textbox").fill("bài");
  await expect(list.getByTestId("pick-app-tag").first()).toBeVisible();
  await shot("tim");
  await list.getByRole("textbox").fill("");
  await list.getByTestId("app-knowledge").click();
  await list.getByRole("textbox").focus();
  await page.keyboard.press("Backspace");
  await expect(list.getByTestId("app-back")).toHaveCount(0);
  await expect(list.getByTestId("app-knowledge")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(list.getByTestId("app-logic")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("picker-panel")).toHaveCount(0);
});

test("khay bước dùng cùng ứng dụng; kéo một thao tác vào khe", async () => {
  const page = s.page;
  await page.keyboard.press("Escape");
  await page.getByTestId("tray-toggle").click();
  const tray = page.getByTestId("step-tray");
  await expect(tray.getByTestId("app-workhub")).toBeVisible();
  await tray.getByTestId("app-knowledge").click();
  await shot("khay");
  const item = tray.locator('[data-testid^="pick-op-"]').first();
  const label = (await item.locator("span.font-medium").textContent())!.trim();
  const b = (await item.boundingBox())!;
  await page.mouse.move(b.x + 30, b.y + 14);
  await page.mouse.down();
  await page.mouse.move(b.x + 80, b.y + 60, { steps: 6 });
  const zone = page.locator('[data-testid="drop-zone"][data-ok="true"]').last();
  const z = (await zone.boundingBox())!;
  await page.mouse.move(z.x + z.width / 2, z.y + z.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId("flow-node")).toHaveCount(3);
  await expect(page.locator('[data-testid="flow-node"]').last().getByTestId("step-title")).toHaveText(label);
});
