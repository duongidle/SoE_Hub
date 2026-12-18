import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test, type Page, type Route } from "@playwright/test";
import { API, chooseOption, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * 13K-S2: trigger theo ứng dụng, Google Sheet trong builder. Không có Google trong bộ test: các lệnh đọc trang tính (trang, cột) và hộp chọn file Google do trình duyệt trả lời
 * (`page.route`); nguồn Sheet là dòng chèn thẳng vào DB. Mọi dữ liệu đều bịa.
 */
test.describe.configure({ mode: "serial" });
const sh = promisify(execFile);

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-13ks-${p}-5521`;
const email = (who: string) => `${p}.ks${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const SHOTS = process.env.E2E_SHOT_DIR;
let usr: ApiClient;
let s: Session;
let uid = "";
const source = { a: "", b: "" };

const shot = async (name: string) => { if (SHOTS) await s.page.screenshot({ path: path.join(SHOTS, `ks-${name}.png`) }); };
const ok = (r: Route, data: unknown) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data }) });
const G = { configured: true, picker_configured: true, linked: true, email: "ban@congty.vn", calendar_on: true, drive_on: true, calendar_ids: [], status: "ok", last_error: null, last_sync_at: null };
const COLUMNS = ["Họ tên", "Số điện thoại", "Doanh thu (VND)"];

/** Tab and column answers of the sheet, and the Google status of the person. */
async function fakeSheets(page: Page, g: Record<string, unknown>) {
  await page.route(/\/api\/v1\/workspace\/google$/, (r) => (r.request().method() === "GET" ? ok(r, g) : r.continue()));
  await page.route(/\/api\/v1\/automation-sheet-sources\/[^/]+\/tabs/, (r) => ok(r, { name: "Khách hàng 2027", tabs: [{ sheet_id: 7, title: "Tháng 12", rows: 40, columns: 3 }, { sheet_id: 8, title: "Tháng 11", rows: 90, columns: 3 }] }));
  await page.route(/\/api\/v1\/automation-sheet-sources\/[^/]+\/columns/, (r) => ok(r, { sheet_id: 7, title: "Tháng 12", columns: COLUMNS.map((name, i) => ({ name, letter: "ABC"[i], position: i })), duplicates: [] }));
}
/** The script of Google: the box picks one Sheet as soon as it is shown. */
async function fakePicker(page: Page) {
  await page.route("https://apis.google.com/js/api.js", (r) => r.fulfill({
    contentType: "text/javascript",
    body: `window.gapi = { load: (n, cb) => { function B() { this.cb = null; } for (const k of ["addView","enableFeature","setOAuthToken","setDeveloperKey","setAppId","setLocale"]) B.prototype[k] = function () { return this; };
      B.prototype.setCallback = function (cb) { this.cb = cb; return this; }; B.prototype.build = function () { const cb = this.cb; return { setVisible: () => setTimeout(() => cb({ action: "picked", docs: [{ id: "FILEBBBBBBBB", name: "Bảng giá", url: "https://docs.google.com/spreadsheets/d/FILEBBBBBBBB/edit", mimeType: "application/vnd.google-apps.spreadsheet" }] }), 20) }; };
      function V() {} for (const k of ["setIncludeFolders","setSelectFolderEnabled","setMimeTypes"]) V.prototype[k] = function () { return this; };
      window.google = { picker: { PickerBuilder: B, DocsView: V, Feature: { MULTISELECT_ENABLED: "m" }, Action: { PICKED: "picked" } } }; cb(); } };`,
  }));
}
const sql = (q: string) => sh("psql", [process.env.DATABASE_MIGRATE_URL!, "-c", q]);
const insertSource = async (id: string, file: string, name: string) =>
  sql(`INSERT INTO automation_sheet_sources (id, kind, owner_user_id, picked_by, file_id, name, created_by, updated_by) VALUES ('${id}', 'personal', '${uid}', '${uid}', '${file}', '${name}', '${uid}', '${uid}')`);

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Builder chỉ xem ở điện thoại");
  const admin = await createAdmin(API, email("admin"), `Admin KS ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager KS ${RUN}`, roles: ["manager"] }, { email: email("usr"), name: `Thành viên KS ${RUN}`, roles: ["user"], manager: email("mgr") }], PASSWORD());
  usr = await new ApiClient(API).login(email("usr"), PASSWORD());
  uid = (await usr.call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  source.a = crypto.randomUUID();
  source.b = crypto.randomUUID();
  await insertSource(source.a, "FILEAAAAAAAA", "Khách hàng 2027");
  await insertSource(source.b, "FILEBBBBBBBB", "Bảng giá");
  s = await Session.open(browser, p, "usr");
  await s.login(email("usr"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s.shot("FAILED-sheet").catch(() => undefined);
});
test.afterAll(async () => { await s?.close(); });

test("chọn ứng dụng rồi sự kiện; trigger Sheet: chọn file, trang tính; bước Thêm dòng với cột có dấu", async () => {
  const page = s.page;
  await page.setViewportSize({ width: 1440, height: 900 });
  await fakeSheets(page, G);
  await fakePicker(page);
  await page.route(/\/api\/v1\/automation-sheet-sources$/, (r) => (r.request().method() === "POST" ? ok(r, { id: source.b, kind: "personal", name: "Bảng giá", file_id: "FILEBBBBBBBB", url: "x", owner_user_id: uid, tree_manager_id: null, picked_by: uid, picked_by_name: null, picked_by_me: true, version: 1, created_at: new Date().toISOString() }) : r.continue()));
  await page.goto("/automation");
  await page.getByTestId("auto-create").click();
  for (const app of ["datahub", "google_sheet", "deal", "workhub", "form", "other"]) await expect(page.getByTestId(`create-app-${app}`)).toBeVisible();
  await page.waitForTimeout(800);
  await shot("app");
  await page.getByTestId("create-app-google_sheet").click();
  await expect(page.getByTestId("create-app-back")).toContainText("Google Sheet");
  await page.getByTestId("create-trigger.sheet.row_added").click();
  await expect(page.getByTestId("automation-builder")).toBeVisible();
  const panel = page.getByTestId("node-panel");
  await chooseOption(panel.getByLabel("File"), { label: "Khách hàng 2027" });
  await chooseOption(panel.getByLabel("Trang tính"), { label: "Tháng 12" });
  await expect(panel.getByRole("alert")).toHaveCount(0, { timeout: 15000 });
  await page.waitForTimeout(500);
  await shot("trigger");
  // Đổi file: trang tính cũ bị bỏ.
  await chooseOption(panel.getByLabel("File"), { label: "Bảng giá" });
  await expect(panel.getByLabel("Trang tính")).toContainText("Chọn trang tính");
  await chooseOption(panel.getByLabel("File"), { label: "Khách hàng 2027" });
  await chooseOption(panel.getByLabel("Trang tính"), { label: "Tháng 12" });
  // Bước Thêm dòng.
  await page.getByTestId("edge-plus").first().click();
  await page.getByTestId("node-list").getByRole("textbox").fill("sheet");
  await page.getByTestId("pick-sheet.row.create").click();
  await expect(page.getByTestId("flow-node")).toHaveCount(2);
  await chooseOption(panel.getByLabel("File"), { label: "Khách hàng 2027" });
  await chooseOption(panel.getByLabel("Trang tính"), { label: "Tháng 12" });
  await chooseOption(panel.getByLabel("Thêm cột"), { label: "Số điện thoại" });
  await chooseOption(panel.getByLabel("Kiểu ô Số điện thoại"), { label: "Chữ" });
  await panel.getByTestId("var-insert").first().click();
  await page.getByTestId("var-field").filter({ hasText: "Số điện thoại" }).first().click();
  await expect(panel.getByTestId("sheet-values")).toContainText("Số điện thoại");
  await shot("add");
  // Bản nháp giữ tên cột dạng mã hoá; màn hình chỉ thấy tên gốc.
  const mine = (await usr.raw<{ data: { id: string; name: string }[] }>("/automations")).data.find((a) => a.name.includes("Có dòng mới trong Sheet"));
  expect(mine).toBeTruthy();
  await expect.poll(async () => JSON.stringify((await usr.call<{ draft: unknown }>("GET", `/automations/${mine!.id}`)).draft)).toContain("{t1.row.b64-");
  await expect(panel).not.toContainText("b64-");
  // Xuất bản: lỗi của Google (không có Google thật) chỉ vào đúng ô, không phải câu chung.
  await expect(page.getByTestId("auto-publish").or(page.getByTestId("check-button")).first()).toBeVisible();
  if (await page.getByTestId("auto-publish").count()) await page.getByTestId("auto-publish").click();
  await expect(panel.getByTestId("sheet-target").getByRole("alert").first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("b64-")).toHaveCount(0);
});

test("chưa nối Google: nút đưa tới chỗ nối, báo rõ", async () => {
  const page = s.page;
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await fakeSheets(page, { ...G, linked: false, drive_on: false, status: null });
  await sql(`UPDATE automation_sheet_sources SET deleted_at = now() WHERE picked_by = '${uid}'`);
  await page.goto("/automation");
  await page.getByTestId("auto-create").click();
  await page.getByTestId("create-app-google_sheet").click();
  await page.getByTestId("create-trigger.sheet.row_added").click();
  const note = page.getByTestId("node-panel").getByTestId("sheet-notice");
  await expect(note).toContainText("Chưa nối Google");
  await shot("nolink");
  await note.getByTestId("sheet-notice-action").click();
  await expect(page).toHaveURL(/\/tai-khoan/);
});
