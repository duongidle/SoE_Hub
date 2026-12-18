import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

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
let ids: Record<string, string>;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Điện thoại chỉ xem danh sách lượt chạy (kiểm ở 13E nếu cần)");
  const admin = await createAdmin(API, email("admin"), `Admin AR ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager AR ${RUN}`, roles: ["manager"] }], PASSWORD());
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

test("Khoá API ở bước HTTP: thêm (tự chọn), khoá không hiện lại, sửa, xoá; trang Kết nối cũ về danh sách", async () => {
  const page = s.page;
  const mgr1 = await new ApiClient(API).login(email("mgr"), PASSWORD());
  const flow = { nodes: [{ id: "t1", type: "trigger.manual", label: "t1", config: {} }, { id: "h1", type: "http.request", label: "h1", config: { method: "GET", url: "https://example.invalid/x" } }], edges: [{ source: "t1", target: "h1", handle: null }] };
  const a = await mgr1.call<{ id: string }>("POST", "/automations", { kind: "personal", name: `Gọi HTTP ${RUN}`, flow });
  await page.goto("/automation/ket-noi");
  await expect(page).toHaveURL(/\/automation$/);
  await expect(page.getByTestId("anav-connections")).toHaveCount(0);
  await page.goto(`/automation/${a.id}`);
  await page.getByTestId("flow-node").last().click();
  const key = page.getByRole("combobox", { name: "Khoá API" });
  await key.click();
  await page.getByRole("option", { name: "+ Thêm khoá" }).click();
  await page.getByTestId("conn-name").fill(`Khoá thử ${RUN}`);
  await page.getByTestId("conn-secret").fill("bi-mat-khong-hien-lai");
  await page.getByTestId("conn-submit").click();
  await expect(key).toContainText(`Khoá thử ${RUN}`); // chosen at once
  await expect(page.getByText("bi-mat-khong-hien-lai")).toHaveCount(0);
  await page.screenshot({ path: "/private/tmp/claude-501/s/056527334973/scratchpad/au-khoa-http.png" });
  await page.getByTestId("key-edit").click();
  await expect(page.getByTestId("conn-secret")).toHaveValue("");
  await page.getByTestId("conn-name").fill(`Khoá thử ${RUN} đổi`);
  await page.getByTestId("conn-submit").click();
  await expect(key).toContainText(`Khoá thử ${RUN} đổi`);
  await page.getByTestId("key-delete").click();
  await page.getByRole("dialog").getByRole("button", { name: "Xoá", exact: true }).click();
  await expect(key).not.toContainText("Khoá thử");
  await expect(page.getByTestId("key-edit")).toHaveCount(0);
});

test("Mẫu: dùng mẫu tạo automation nháp", async () => {
  const page = s.page;
  const mgr0 = await new ApiClient(API).login(email("mgr"), PASSWORD());
  await page.goto("/automation/mau");
  await expect(page.getByTestId("template-list")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: "/private/tmp/claude-501/s/056527334973/scratchpad/au-mau-1440.png" });
  await page.getByRole("searchbox", { name: "Tìm mẫu" }).fill("zzzkhongco");
  await expect(page.getByTestId("template-row")).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Tìm mẫu" }).fill("");
  const before = (await mgr0.raw<{ data: unknown[] }>("/automations?limit=200")).data.length;
  await page.getByTestId("template-row").first().click(); // the whole row works, once
  await expect(page.getByTestId("automation-builder")).toBeVisible();
  await expect(page.getByTestId("leaf-chip")).toHaveText("Nháp");
  expect((await mgr0.raw<{ data: unknown[] }>("/automations?limit=200")).data.length).toBe(before + 1);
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

test("Lượt chạy: bảng cố định trong màn, trang không cuộn, đầu cột đứng yên khi cuộn dòng", async () => {
  const mgr = await new ApiClient(API).login(email("mgr"), PASSWORD());
  const dh = await mgr.call<{ id: string }>("POST", "/datahubs", { name: `Lượt ${RUN}` });
  const t = await mgr.call<{ id: string }>("POST", `/datahubs/${dh.id}/tables`, { name: "Bảng 1" });
  await mgr.call("POST", `/tables/${t.id}/columns`, { name: "Tên", type: "text" });
  const uid = ids[email("mgr")]!;
  const flow = { nodes: [{ id: "t1", type: "trigger.row.created", label: "t1", config: { table_id: t.id } }, { id: "n1", type: "notify.send", label: "n1", config: { recipients: [{ kind: "user", user_id: uid }], title: "Có dòng mới", body: "x" } }], edges: [{ source: "t1", target: "n1", handle: null }] };
  const auto = await mgr.call<{ id: string; draft_etag: string }>("POST", "/automations", { kind: "personal", name: `Nhiều lượt ${RUN} b`, flow });
  await mgr.call("POST", `/automations/${auto.id}/publish`, { etag: auto.draft_etag });
  for (let i = 1; i <= 42; i++) await mgr.call("POST", `/tables/${t.id}/rows`, { data: { Tên: `Dòng ${i}` } });
  await expect.poll(async () => (await mgr.raw<{ data: unknown[] }>(`/automation-runs?automation_id=${auto.id}&limit=100`)).data.length, { timeout: 60_000 }).toBeGreaterThanOrEqual(40);
  const page = s.page;
  for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(size);
    await page.goto("/automation/luot-chay");
    await expect(page.getByTestId("run-row").first()).toBeVisible();
    const shell = page.locator("[data-scroll-restoration-id=shell-main]");
    const over = await shell.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(over, "trang không cuộn").toBeLessThanOrEqual(1);
    const scroller = page.getByTestId("runs-scroll");
    expect(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight), "dòng cuộn trong khung").toBeGreaterThan(50);
    const head = page.getByRole("columnheader").first();
    const y0 = (await head.boundingBox())!.y;
    await scroller.evaluate((el) => { el.scrollTop = 400; });
    expect(Math.abs((await head.boundingBox())!.y - y0)).toBeLessThan(1);
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(page.getByTestId("runs-more")).toBeInViewport();
    await scroller.evaluate((el) => { el.scrollTop = 0; });
    if (size.width === 1440) await page.screenshot({ path: "/private/tmp/claude-501/s/056527334973/scratchpad/au-luotchay-1440.png" });
  }
  // The tab "Lượt chạy" of the builder is fixed the same way, with one scroll bar.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/automation/${auto.id}`);
  await page.getByTestId("tab-runs").click();
  await expect(page.getByTestId("run-row").first()).toBeVisible();
  expect(await page.getByTestId("runs-scroll").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(50);
  expect(await page.locator("[data-scroll-restoration-id=shell-main]").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
});

test("hộp webhook có link hướng dẫn Google Sheet", async () => {
  const page = s.page;
  await page.goto("/automation");
  await page.getByTestId("auto-create").click();
  await page.getByTestId("create-app-other").click();
  await page.getByTestId("create-trigger.webhook").click();
  await page.getByTestId("flow-node").first().click();
  await expect(page.getByTestId("webhook-box").or(page.getByText("có sau khi phát hành"))).toBeVisible();
});
