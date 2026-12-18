import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin, seedPeople } from "./seed";

/** 13J-A: kéo bước đổi chỗ trên canvas, hoàn tác, kéo từ khay, "Chuyển tới…". Mọi tài khoản và dữ liệu đều là dữ liệu bịa. */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-13j-${p}-7714`;
const email = (who: string) => `${p}.dr${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const SHOTS = process.env.E2E_SHOT_DIR;
let s: Session;
let ids: string[] = [];

/** Node ids from top to bottom of the picture. */
async function order(page: Page): Promise<string[]> {
  const cards = await page.getByTestId("flow-node").all();
  const rows = await Promise.all(cards.map(async (c) => ({ id: (await c.getAttribute("data-node-id"))!, y: (await c.boundingBox())!.y })));
  return rows.sort((a, b) => a.y - b.y).map((r) => r.id);
}
const card = (page: Page, id: string): Locator => page.locator(`[data-testid="flow-node"][data-node-id="${id}"]`);
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `j-${name}.png`) }); };

/** Presses on a card (left part, away from its menu) and carries it to a point. */
/** The picture glides to its place after a panel opens or closes (13J-B): press only once the card stands still. */
async function still(page: Page, id: string) {
  let prev = JSON.stringify(await card(page, id).boundingBox());
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(120);
    const now = JSON.stringify(await card(page, id).boundingBox());
    if (now === prev) return;
    prev = now;
  }
}
async function carry(page: Page, id: string) {
  await still(page, id);
  const b = (await card(page, id).boundingBox())!;
  await page.mouse.move(b.x + 60, b.y + 18);
  await page.mouse.down();
  await page.mouse.move(b.x + 90, b.y + 60, { steps: 6 });
}
async function center(page: Page, selector: string) {
  const b = (await page.locator(selector).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Builder chỉ xem ở điện thoại");
  const admin = await createAdmin(API, email("admin"), `Admin DR ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager DR ${RUN}`, roles: ["manager"] }], PASSWORD());
  s = await Session.open(browser, p, "mgr");
  await s.login(email("mgr"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s.shot("FAILED-drag").catch(() => undefined);
  s.check();
});
test.afterAll(async () => { await s?.close(); });

test("dựng luồng 3 bước thông báo", async () => {
  const page = s.page;
  await page.getByRole("link", { name: "Automation" }).click();
  await page.getByTestId("auto-create").click();
  await page.getByTestId("create-app-datahub").click();
  await page.getByTestId("create-trigger.row.created").click();
  await expect(page.getByTestId("flow-node")).toHaveCount(1);
  for (let i = 0; i < 3; i++) {
    await page.getByTestId("edge-plus").nth(i).click();
    await page.getByTestId("node-list").getByRole("textbox").fill("thông báo");
    await page.getByTestId("node-list").getByText("Gửi thông báo").first().click();
    await expect(page.getByTestId("flow-node")).toHaveCount(i + 2);
  }
  ids = await order(page);
  expect(ids).toHaveLength(4);
});

test("kéo bước 1 xuống cuối, khe sáng, rồi hoàn tác bằng nút trên toast", async () => {
  const page = s.page;
  await page.keyboard.press("Escape");
  await carry(page, ids[1]!);
  await expect(page.getByTestId("drag-ghost")).toBeVisible();
  await expect(page.locator('[data-testid="drop-zone"][data-ok="true"]').first()).toBeVisible();
  await expect(card(page, ids[1]!)).toHaveCSS("opacity", /0\.4/);
  // Khe của chính nó (đang ở đúng chỗ này) bị chặn, có lý do.
  const own = await center(page, `[data-slot-id="${ids[0]}:"]`);
  await page.mouse.move(own.x, own.y, { steps: 6 });
  await expect(page.getByTestId("drag-reason")).toContainText("đúng chỗ này");
  await shot(page, "keo-khe-bi-chan");
  const to = await center(page, `[data-slot-id="${ids[3]}:"]`);
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await expect(page.locator('[data-testid="drop-zone"][data-over="true"][data-ok="true"]')).toHaveCount(1);
  await shot(page, "keo-khe-sang");
  await page.mouse.up();
  await expect(page.getByTestId("drag-ghost")).toHaveCount(0);
  await expect.poll(() => order(page)).toEqual([ids[0], ids[2], ids[3], ids[1]]);
  await expect(page.getByText(/^Đã chuyển/)).toBeVisible();
  await shot(page, "sau-khi-tha");
  await page.getByRole("button", { name: "Hoàn tác" }).first().click();
  await expect.poll(() => order(page)).toEqual(ids);
});

test("thả ra ngoài khe thì huỷ; Ctrl+Z hoàn tác lần chuyển gần nhất", async () => {
  const page = s.page;
  await carry(page, ids[2]!);
  await page.mouse.move(40, 140, { steps: 6 }); // xa mọi khe
  await page.mouse.up();
  expect(await order(page)).toEqual(ids);
  // Kéo bước 2 lên đầu (khe ngay dưới trigger), rồi Ctrl+Z.
  await carry(page, ids[2]!);
  const to = await center(page, `[data-slot-id="${ids[0]}:"]`);
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => order(page)).toEqual([ids[0], ids[2], ids[1], ids[3]]);
  await page.locator("body").click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => order(page)).toEqual(ids);
});

test("menu Chuyển tới…: bấm vào khe để đặt", async () => {
  const page = s.page;
  await card(page, ids[1]!).getByTestId("node-menu").click();
  await page.getByTestId("node-move").click();
  await expect(page.getByTestId("pick-banner")).toBeVisible();
  await page.locator(`[data-slot-id="${ids[3]}:"]`).click();
  await expect.poll(() => order(page)).toEqual([ids[0], ids[2], ids[3], ids[1]]);
  await page.getByRole("button", { name: "Hoàn tác" }).first().click();
  await expect.poll(() => order(page)).toEqual(ids);
});

test("khay bước: kéo một loại vào khe thì chèn bước mới và mở panel", async () => {
  const page = s.page;
  await page.keyboard.press("Escape");
  await page.getByTestId("tray-toggle").click();
  await expect(page.getByTestId("step-tray")).toBeVisible();
  await shot(page, "khay-mo");
  await page.getByTestId("step-tray").getByTestId("app-notify").click();
  const item = page.getByTestId("step-tray").getByTestId("pick-notify.send");
  await item.scrollIntoViewIfNeeded();
  const ib = (await item.boundingBox())!;
  await page.mouse.move(ib.x + 40, ib.y + 14);
  await page.mouse.down();
  await page.mouse.move(ib.x + 120, ib.y + 60, { steps: 6 });
  await expect(page.getByTestId("drag-ghost")).toBeVisible();
  const to = await center(page, `[data-slot-id="${ids[1]}:"]`);
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await shot(page, "khay-keo");
  await page.mouse.up();
  await expect(page.getByTestId("flow-node")).toHaveCount(5);
  await expect(page.getByTestId("node-panel")).toBeVisible();
  const now = await order(page);
  expect([now[0], now[1], now[3], now[4]]).toEqual([ids[0], ids[1], ids[2], ids[3]]);
});
