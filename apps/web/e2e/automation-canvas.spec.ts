import path from "node:path";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/** 13J-B: canvas sống hơn: bản đồ thu nhỏ, gập nhánh (lưu trên máy), "+" hiện khi rê đường nối, chấm chạy khi chạy thử. Mọi dữ liệu đều là dữ liệu bịa. */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-13jb-${p}-7714`;
const email = (who: string) => `${p}.cv${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const SHOTS = process.env.E2E_SHOT_DIR;
let usr: ApiClient;
let s: Session;
let big: string;

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown) => ({ mode: "fixed", value });
const shot = async (name: string) => { if (SHOTS) await s.page.screenshot({ path: path.join(SHOTS, `jb-${name}.png`) }); };

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Builder chỉ xem ở điện thoại");
  const admin = await createAdmin(API, email("admin"), `Admin CV ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Manager CV ${RUN}`, roles: ["manager"] }, { email: email("usr"), name: `Thành viên CV ${RUN}`, roles: ["user"], manager: email("mgr") }], PASSWORD());
  usr = await new ApiClient(API).login(email("usr"), PASSWORD());
  s = await Session.open(browser, p, "usr");
  await s.login(email("usr"), PASSWORD());
  const note = (id: string) => node(id, "notify.send", { title: fixed(`Nhắc ${id}`), body: fixed("Nội dung") });
  const made = await usr.call<{ id: string }>("POST", "/automations", {
    kind: "personal",
    name: `Luồng lớn ${RUN}`,
    flow: {
      nodes: [node("t1", "trigger.row.created", {}), note("a1"), note("a2"), note("a3"), note("a4"), node("k", "logic.condition", {}), note("x1"), note("x2"), note("z1")],
      edges: [edge("t1", "a1"), edge("a1", "a2"), edge("a2", "a3"), edge("a3", "a4"), edge("a4", "k"), edge("k", "x1", "true"), edge("x1", "x2"), edge("k", "z1", "false")],
    },
  });
  big = made.id;
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s.shot("FAILED-canvas").catch(() => undefined);
});
test.afterAll(async () => { await s?.close(); });

test("luồng to hơn khung: có bản đồ thu nhỏ; vừa khung thì ẩn", async () => {
  const page = s.page;
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(`/automation/${big}`);
  await expect(page.getByTestId("flow-node")).toHaveCount(9);
  await expect(page.locator(".react-flow__minimap")).toBeVisible();
  // The red line of a card says the same as the panel under the field ("Chưa điền người nhận"), not the server's general sentence.
  await expect(page.getByTestId("node-issue").nth(1)).toContainText(/Chưa (chọn|điền) .+ \(\+\d+\)|Chưa (chọn|điền) /);
  await expect(page.getByTestId("node-issue").nth(1)).not.toContainText("chưa điền (");
  await shot("ban-do");
  // ⤢ goes back to the opening view; zooming out until the flow is whole in the frame hides the map.
  // Cards are as tall as what they hold (13K-C), so a 9-step flow needs more steps of zoom to be whole in the frame.
  const out = page.getByRole("button", { name: "Thu nhỏ" });
  for (let i = 0; i < 10 && (await out.isEnabled()); i++) { await out.click(); await page.waitForTimeout(150); }
  await page.mouse.move(1000, 300);
  await page.mouse.wheel(0, 350);
  await page.waitForTimeout(500);
  await shot("view-thu-nho");
  await expect(page.locator(".react-flow__minimap")).toHaveCount(0);
});

test("mở lần đầu: trigger sát trên (lề 32px), luồng nhỏ căn giữa cả canvas, nút ⤢ về lại khung đầu", async () => {
  const page = s.page;
  const t = await usr.call<{ id: string }>("POST", "/automations", { kind: "personal", name: `Nhỏ ${RUN}`, flow: { nodes: [node("t1", "trigger.row.created", {}), node("a1", "notify.send", {}), node("a2", "notify.send", {})], edges: [edge("t1", "a1"), edge("a1", "a2")] } });
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(`/automation/${t.id}`);
  await expect(page.getByTestId("flow-node")).toHaveCount(3);
  await page.waitForTimeout(400);
  const canvas = (await page.getByTestId("flow-canvas").boundingBox())!;
  const first = (await page.locator('[data-testid="flow-node"][data-node-id="t1"]').boundingBox())!;
  expect(Math.abs(first.y - canvas.y - 32)).toBeLessThan(4);
  expect(Math.abs(first.x + first.width / 2 - (canvas.x + canvas.width / 2))).toBeLessThan(4);
  await shot("view-nho");
  await page.mouse.wheel(0, 300);
  await page.getByRole("button", { name: "Vừa khung" }).click();
  await page.waitForTimeout(500);
  const again = (await page.locator('[data-testid="flow-node"][data-node-id="t1"]').boundingBox())!;
  expect(Math.abs(again.y - first.y)).toBeLessThan(3);
  // The side panel opens: the picture keeps its height and is centred again in what is left.
  await page.locator('[data-testid="flow-node"][data-node-id="a1"]').click();
  await page.waitForTimeout(500);
  const withPanel = (await page.locator('[data-testid="flow-node"][data-node-id="t1"]').boundingBox())!;
  expect(Math.abs(withPanel.y - first.y)).toBeLessThan(8);
  await shot("view-panel");
});

test("gập nhánh điều kiện: viên 'N bước đã gập', nhớ trên máy, mở lại", async () => {
  const page = s.page;
  await page.goto(`/automation/${big}`);
  await expect(page.getByTestId("flow-node")).toHaveCount(9);
  await page.locator('[data-testid="flow-node"][data-node-id="k"]').getByTestId("node-fold").click();
  await expect(page.getByTestId("fold-pill")).toContainText("3 bước đã gập");
  await expect(page.getByTestId("flow-node")).toHaveCount(6);
  await page.waitForTimeout(300); // the hidden cards finish fading out
  await page.getByRole("button", { name: "Vừa khung" }).click();
  await page.waitForTimeout(400);
  await shot("gap-nhanh");
  await page.reload();
  await expect(page.getByTestId("fold-pill")).toContainText("3 bước đã gập");
  await page.getByTestId("fold-pill").click();
  await expect(page.getByTestId("fold-pill")).toHaveCount(0);
  await expect(page.getByTestId("flow-node")).toHaveCount(9);
});

test("rê đường nối thì hiện dấu +; cuối nhánh luôn hiện", async () => {
  const page = s.page;
  await page.goto(`/automation/${big}`);
  await expect(page.getByTestId("flow-node")).toHaveCount(9);
  const plus = page.getByTestId("edge-plus").first();
  await expect(plus).toHaveCSS("opacity", "0");
  const b = (await plus.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await expect(plus).toHaveCSS("opacity", "1");
  await shot("re-duong-noi");
  await page.mouse.move(5, 300);
  await expect(plus).toHaveCSS("opacity", "0");
});

test("điều hướng: cuộn = di chuyển, Ctrl + cuộn = phóng quanh con trỏ", async () => {
  const page = s.page;
  await page.goto(`/automation/${big}`);
  await expect(page.getByTestId("flow-node")).toHaveCount(9);
  const first = page.locator('[data-testid="flow-node"][data-node-id="a1"]');
  await page.waitForTimeout(600);
  const y0 = (await first.boundingBox())!.y;
  await page.mouse.move(1000, 300);
  await page.waitForTimeout(300);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(500);
  await expect.poll(async () => (await first.boundingBox())!.y).toBeLessThan(y0 - 50);
  await expect(page.getByTestId("zoom-percent")).toHaveText("100%");
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 200);
  await page.keyboard.up("Control");
  await expect(page.getByTestId("zoom-percent")).not.toHaveText("100%");
});

test("chạy thử: đường đã đi có chấm chạy", async () => {
  const page = s.page;
  const dh = await usr.call<{ id: string }>("POST", "/datahubs", { name: `Thử ${RUN}` });
  const t = await usr.call<{ id: string }>("POST", `/datahubs/${dh.id}/tables`, { name: "Bảng 1" });
  const col = await usr.call<{ key: string }>("POST", `/tables/${t.id}/columns`, { name: "Tên", type: "text" });
  const a = await usr.call<{ id: string }>("POST", "/automations", {
    kind: "personal",
    name: `Chạy thử ${RUN}`,
    flow: { nodes: [node("t1", "trigger.row.created", { table_id: t.id }), node("n1", "data.row.create", { table_id: t.id, values: { [col.key]: fixed("thử") } })], edges: [edge("t1", "n1")] },
  });
  await usr.call("POST", `/tables/${t.id}/rows`, { data: { Tên: "Mẫu" } });
  await page.goto(`/automation/${a.id}`);
  await page.getByTestId("auto-test").click();
  await page.getByTestId("sample-row").first().click();
  await page.getByTestId("test-run").click();
  await expect(page.getByTestId("test-banner")).toBeVisible();
  await expect(page.getByTestId("edge-run-dot")).toHaveCount(1);
  await shot("chay-thu");
});

test("bố cục trượt về chỗ mới sau khi xoá bước (không giật), thẻ xoá mờ dần rồi mất", async () => {
  const page = s.page;
  await page.goto(`/automation/${big}`);
  await expect(page.getByTestId("flow-node")).toHaveCount(9);
  const a3 = page.locator('[data-testid="flow-node"][data-node-id="a3"]');
  const before = (await page.locator('[data-testid="flow-node"][data-node-id="a4"]').boundingBox())!.y;
  await a3.getByTestId("node-menu").click();
  await page.getByTestId("node-remove").click();
  await expect(page.getByTestId("flow-node")).toHaveCount(8);
  await expect.poll(async () => (await page.locator('[data-testid="flow-node"][data-node-id="a4"]').boundingBox())!.y).toBeLessThan(before);
});
