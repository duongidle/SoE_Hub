import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

const sh = promisify(execFile);

/**
 * 13E (Automation, luồng thật theo vai trò, server thật): người dùng thường tạo, phát hành, thấy lượt chạy và thông báo; chạy thử không để lại dữ liệu;
 * lượt lỗi, Cần xử lý, Chạy lại; Manager chủ cây và người không phải chủ cây; webhook vào; Kết nối; xoá; các điểm 13D chưa kiểm với server.
 * Mọi tài khoản và dữ liệu đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-13e-${p}-7714`;
const email = (who: string) => `${p}.fl${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let admin: ApiClient, mgr: ApiClient, mgr2: ApiClient, usr: ApiClient;
let ids: Record<string, string>;
let sUsr: Session;
let sMgr: Session | undefined;

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, label: id, config });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
const fixed = (value: unknown) => ({ mode: "fixed", value });

/** A table with the given text columns, made by the person; returns the id and the column keys by name. */
async function makeTable(who: ApiClient, name: string, cols: string[]) {
  const dh = await who.call<{ id: string }>("POST", "/datahubs", { name: `${name} ${RUN}` });
  const t = await who.call<{ id: string }>("POST", `/datahubs/${dh.id}/tables`, { name: "Bảng 1" });
  const keys: Record<string, string> = {};
  for (const c of cols) keys[c] = (await who.call<{ key: string }>("POST", `/tables/${t.id}/columns`, { name: c, type: "text" })).key;
  return { id: t.id, keys };
}
const rowsOf = async (who: ApiClient, tableId: string) => (await who.raw<{ data: { id: string; data: Record<string, unknown> }[] }>(`/tables/${tableId}/rows?limit=200`)).data;
interface AutoOut { id: string; version: number; draft_etag: string; status: string }
async function createAuto(who: ApiClient, name: string, flow: unknown): Promise<AutoOut> {
  return who.call<AutoOut>("POST", "/automations", { kind: "personal", name, flow });
}
const runsOf = async (who: ApiClient, automationId: string) =>
  (await who.raw<{ data: { id: string; status: string; reason: string | null }[]; next_cursor: string | null }>(`/automation-runs?automation_id=${automationId}&limit=100`)).data;

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Automation không làm cho điện thoại (Dương chốt 13/12/2026)");
  admin = await createAdmin(API, email("admin"), `Admin FL ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager FL ${RUN}`, roles: ["manager"] },
      { email: email("mgr2"), name: `Manager Hai FL ${RUN}`, roles: ["manager"] },
      { email: email("usr"), name: `Thành viên FL ${RUN}`, roles: ["user"], manager: email("mgr") },
    ],
    PASSWORD(),
  );
  mgr = await new ApiClient(API).login(email("mgr"), PASSWORD());
  mgr2 = await new ApiClient(API).login(email("mgr2"), PASSWORD());
  usr = await new ApiClient(API).login(email("usr"), PASSWORD());
  sUsr = await Session.open(browser, p, "usr");
  await sUsr.login(email("usr"), PASSWORD());
  sMgr = await Session.open(browser, p, "mgr");
  await sMgr.login(email("mgr"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) {
    await sUsr.shot("FAILED-usr").catch(() => undefined);
    await sMgr?.shot("FAILED-mgr").catch(() => undefined);
  }
  sUsr.check();
  sMgr?.check();
});
test.afterAll(async () => {
  await sUsr?.close();
  await sMgr?.close();
});

/** Ids shared by the tests below (the tests run one after another). */
const S: { autoA?: string; tableA?: string; outA?: string; autoFail?: string; failRun?: string } = {};

test("(a) người dùng thường: dòng mới ở bảng, thông báo; phát hành, thêm dòng, lượt chạy và thông báo tới", async () => {
  const tin = await makeTable(usr, "Vào", ["Tên"]);
  S.tableA = tin.id;
  const page = sUsr.page;
  await page.goto("/automation");
  await page.getByTestId("auto-create").click();
  await page.getByTestId("create-app-datahub").click();
  await page.getByTestId("create-trigger.row.created").click();
  await expect(page.getByTestId("automation-builder")).toBeVisible();
  await page.getByTestId("crumb-rename").click();
  await page.getByTestId("crumb-rename-input").fill(`Dòng mới thì báo ${RUN}`);
  await page.getByTestId("crumb-rename-input").press("Enter");
  await expect(page.getByTestId("crumb-rename")).toHaveText(`Dòng mới thì báo ${RUN}`);
  // The address holds a short code of the id; the API wants the full one.
  const found = (await usr.raw<{ data: { id: string; name: string }[] }>("/automations?limit=100")).data.find((x) => x.name === `Dòng mới thì báo ${RUN}`);
  const id = found?.id ?? "";
  expect(id, "automation vừa tạo").not.toBe("");
  S.autoA = id;
  // The flow is filled in through the API (the pickers have their own spec); the page reloads it, then the person publishes by the button.
  const cur = await usr.call<AutoOut>("GET", `/automations/${id}`);
  await usr.call("PUT", `/automations/${id}/draft`, {
    etag: cur.draft_etag,
    flow: { nodes: [node("t1", "trigger.row.created", { table_id: tin.id }), node("n1", "notify.send", { recipients: [{ kind: "user", user_id: ids[email("usr")] }], title: `Có dòng mới ${RUN}`, body: "Dòng {t1.row_id}" })], edges: [edge("t1", "n1")] },
  });
  await page.reload();
  await expect(page.getByTestId("flow-node")).toHaveCount(2);
  await page.getByTestId("auto-publish").click();
  await expect(page.getByTestId("auto-switch")).toBeChecked();
  // Four rows: four runs (also used by the paging check below).
  for (let i = 1; i <= 4; i++) await usr.call("POST", `/tables/${tin.id}/rows`, { data: { Tên: `Dòng ${i}` } });
  await expect.poll(async () => (await runsOf(usr, id)).filter((r) => r.status === "succeeded").length, { timeout: 30_000 }).toBe(4);
  await page.goto("/automation/luot-chay");
  await expect(page.getByTestId("run-row").first()).toBeVisible();
  const mine = page.getByTestId("run-row").filter({ hasText: `Dòng mới thì báo ${RUN}` });
  await expect(mine).toHaveCount(4);
  await mine.first().click();
  await expect(page.getByTestId("run-detail")).toHaveAttribute("data-status", "succeeded");
  await expect(page.getByTestId("run-canvas")).toBeVisible();
  await page.getByTestId("flow-node").last().click();
  await page.getByTestId("step-panel").getByRole("tab", { name: "Đầu vào" }).click();
  await expect(page.getByTestId("step-panel")).toContainText("Có dòng mới");
  // The notifications arrived (one for each row).
  await expect
    .poll(async () => JSON.stringify(await usr.call("GET", "/notifications?limit=100")).split(`Có dòng mới ${RUN}`).length - 1, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(4);
  // A change of the draft after publishing shows the dot "Có thay đổi chưa phát hành" on the publish button (it reads the published version through the version list).
  const cur2 = await usr.call<AutoOut>("GET", `/automations/${id}`);
  await usr.call("PUT", `/automations/${id}/draft`, { etag: cur2.draft_etag, flow: { nodes: [node("t1", "trigger.row.created", { table_id: tin.id }), node("n1", "notify.send", { recipients: [{ kind: "user", user_id: ids[email("usr")] }], title: `Có dòng mới ${RUN}`, body: "Đổi sau phát hành" })], edges: [edge("t1", "n1")] } });
  await page.goto(`/automation/${id}`);
  await expect(page.getByTestId("auto-unpublished")).toBeVisible(); // a dot on the "Phát hành" button
  await expect(page.getByTestId("draft-band")).toContainText("vẫn đang chạy"); // the band over the canvas
  await expect(page.getByTestId("auto-version-note")).not.toContainText("chưa phát hành");
  await page.getByTestId("draft-band-discard").click();
  await page.getByRole("dialog").getByRole("button", { name: "Bỏ thay đổi" }).click();
  await expect(page.getByTestId("draft-band")).toHaveCount(0);
  const back = await usr.call<AutoOut & { draft: { nodes: { config: { body?: string } }[] } }>("GET", `/automations/${id}`);
  expect(JSON.stringify(back)).not.toContain("Đổi sau phát hành");
  // The list shows the last run time and the number: no failure.
  await page.goto("/automation");
  const row = page.getByTestId("automation-row").filter({ hasText: `Dòng mới thì báo ${RUN}` });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("Chưa chạy");
});

test("run.list có next_cursor và trang sau không trùng; attention.list?limit=200", async () => {
  const first = await usr.raw<{ data: { id: string }[]; next_cursor: string | null }>(`/automation-runs?automation_id=${S.autoA}&limit=2`);
  expect(first.data).toHaveLength(2);
  expect(first.next_cursor).toBeTruthy();
  const second = await usr.raw<{ data: { id: string }[]; next_cursor: string | null }>(`/automation-runs?automation_id=${S.autoA}&limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`);
  expect(second.data).toHaveLength(2);
  expect(new Set([...first.data, ...second.data].map((r) => r.id)).size).toBe(4);
  expect(second.next_cursor).toBeNull();
  const att = await usr.raw<{ data: unknown }>("/automation-attention?limit=200");
  expect(att.data).toBeTruthy();
});

test("(b) chạy thử: thấy kết quả từng node, không để lại dòng, không có lượt chạy", async () => {
  const tin = await makeTable(usr, "Thử vào", ["Tên"]);
  const tout = await makeTable(usr, "Thử ra", ["Ghi"]);
  S.outA = tout.id;
  const a = await createAuto(usr, `Chạy thử ${RUN}`, {
    nodes: [node("t1", "trigger.row.created", { table_id: tin.id }), node("n1", "data.row.create", { table_id: tout.id, values: { [tout.keys["Ghi"]!]: fixed("thử {t1.row_id}") } })],
    edges: [edge("t1", "n1")],
  });
  await usr.call("POST", `/tables/${tin.id}/rows`, { data: { Tên: "Mẫu" } });
  const page = sUsr.page;
  await page.goto(`/automation/${a.id}`);
  await expect(page.getByTestId("flow-node")).toHaveCount(2);
  // The card "Luồng này làm gì" reads the flow as one short paragraph with the real table names.
  await page.getByTestId("flow-story-open").click();
  await expect(page.getByTestId("flow-story")).toBeVisible();
  await expect(page.getByTestId("flow-story-text")).toContainText("Khi có dòng mới");
  await page.getByTestId("auto-test").click();
  await page.getByTestId("sample-row").first().click();
  await page.getByTestId("test-run").click();
  await expect(page.getByTestId("test-banner")).toBeVisible();
  await expect(page.getByTestId("test-rerun")).toBeVisible();
  // Nothing was left behind: no row in the output table, no run in the history.
  expect(await rowsOf(usr, tout.id)).toHaveLength(0);
  expect(await runsOf(usr, a.id)).toHaveLength(0);
});

test("(c) lượt lỗi: Cần xử lý, Chạy lại tạo lượt mới, Đã xử lý", async () => {
  // The target table belongs to someone else: a personal automation may not write it, so the run fails.
  const theirs = await makeTable(mgr2, "Của người khác", ["Ghi"]);
  const mine = await makeTable(usr, "Nguồn lỗi", ["Tên"]);
  const a = await createAuto(usr, `Gây lỗi ${RUN}`, {
    nodes: [node("t1", "trigger.row.created", { table_id: mine.id }), node("n1", "data.row.create", { table_id: theirs.id, values: { [theirs.keys["Ghi"]!]: fixed("lén") } })],
    edges: [edge("t1", "n1")],
  });
  await usr.call("POST", `/automations/${a.id}/publish`, { etag: a.draft_etag });
  S.autoFail = a.id;
  await usr.call("POST", `/tables/${mine.id}/rows`, { data: { Tên: "Một" } });
  await expect.poll(async () => (await runsOf(usr, a.id)).filter((r) => r.status === "failed").length, { timeout: 30_000 }).toBe(1);
  const failed = (await runsOf(usr, a.id))[0]!;
  S.failRun = failed.id;
  const page = sUsr.page;
  // The list: the row says the latest run failed, its strip has one red bar; "Cần bạn xử lý" on top carries the run with how to fix it.
  await page.goto("/automation");
  const row = page.getByTestId("automation-row").filter({ hasText: `Gây lỗi ${RUN}` });
  // The row draws the state twice (one copy per breakpoint); the visible one is the one a person reads.
  const health = row.getByTestId("row-health").locator("visible=true");
  await expect(health).toHaveAttribute("data-tone", "bad");
  await expect(health).toContainText("Lượt gần nhất bị lỗi");
  await expect(row.getByTestId("run-strip")).toHaveAttribute("aria-label", /1 lỗi/);
  // The detail of the failed run: the step error, the button "Chạy lại", a new run opens.
  const item = page.getByTestId("list-attention").getByTestId("attention-run").filter({ hasText: `Gây lỗi ${RUN}` });
  await expect(item).toBeVisible();
  await expect(item.getByTestId("attention-hint")).toContainText("Không tìm thấy dữ liệu");
  await item.getByTestId("attention-open").click();
  await expect(page.getByTestId("run-detail")).toHaveAttribute("data-status", "failed");
  await page.getByTestId("flow-node").last().click();
  await expect(page.getByTestId("step-error")).toBeVisible();
  const before = page.url();
  await page.getByTestId("run-retry").click();
  await expect.poll(() => page.url(), { timeout: 15_000 }).not.toBe(before);
  await expect.poll(async () => (await runsOf(usr, a.id)).length, { timeout: 30_000 }).toBe(2);
  // The retry through the API answers { id } of the new run.
  const again = await usr.call<{ id: string }>("POST", `/automation-runs/${failed.id}/retry`, {});
  expect(again.id).toBeTruthy();
  expect(again.id).not.toBe(failed.id);
  // Mark them handled from "Cần bạn xử lý" on the list: the failed ones go away.
  await expect.poll(async () => (await runsOf(usr, a.id)).filter((r) => r.status === "failed").length, { timeout: 30_000 }).toBe(3);
  await page.goto("/automation");
  const items = page.getByTestId("list-attention").getByTestId("attention-run").filter({ hasText: `Gây lỗi ${RUN}` });
  await expect(items.first()).toBeVisible();
  const n = await items.count();
  for (let i = 0; i < n; i++) await items.first().getByTestId("attention-dismiss").click();
  await expect(items).toHaveCount(0);
});

test("chi tiết lượt khi phiên bản không còn (flow null)", async () => {
  // The version row is gone (the nightly clean-up): the detail opens with the steps and without the canvas, no crash.
  await sh("psql", [process.env.DATABASE_MIGRATE_URL!, "-c", `UPDATE automation_runs SET version_id = NULL WHERE id = '${S.failRun}'`]);
  const d = await usr.call<{ flow: unknown; steps: unknown[] }>("GET", `/automation-runs/${S.failRun}`);
  expect(d.flow).toBeNull();
  expect(d.steps.length).toBeGreaterThan(0);
  const page = sUsr.page;
  await page.goto(`/automation/luot-chay/${S.failRun}`);
  await expect(page.getByTestId("run-detail")).toBeVisible();
  await expect(page.getByTestId("run-reason")).toBeVisible();
});

test("(d) Manager chủ cây: automation mẫu của cây, tắt rồi bật 'Nhắc ngày dự kiến chốt'; người khác không sửa được", async () => {
  test.setTimeout(120_000); // the worker makes the samples on its next beat after the Manager's tables exist
  const tree = async () => (await mgr.raw<{ data: { id: string; name: string; version: number; status: string; kind: string }[] }>("/automations?scope=tree&limit=100")).data;
  await expect.poll(async () => (await tree()).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(8);
  const sample = (await tree()).find((x) => x.name === "Nhắc ngày dự kiến chốt")!;
  expect(sample.kind).toBe("tree");
  const page = sMgr!.page;
  await page.goto("/automation?scope=tree");
  const row = page.getByTestId("automation-row").filter({ hasText: "Nhắc ngày dự kiến chốt" });
  await expect(row).toBeVisible();
  await row.getByLabel("Mở Nhắc ngày dự kiến chốt").click();
  await expect(page.getByTestId("automation-builder")).toBeVisible();
  const sw = page.getByTestId("auto-switch");
  if (sample.status === "active") {
    await sw.click();
    await page.getByRole("button", { name: "Tắt automation" }).click();
    await expect.poll(async () => (await mgr.call<{ status: string }>("GET", `/automations/${sample.id}`)).status).toBe("paused");
  }
  await sw.click();
  await expect(sw).toBeChecked();
  expect((await mgr.call<{ status: string }>("GET", `/automations/${sample.id}`)).status).toBe("active");
  // Someone who does not own the tree: can neither read nor change it (another Manager, and a member of the tree).
  const cur = await mgr.call<{ version: number }>("GET", `/automations/${sample.id}`);
  for (const who of [mgr2, usr]) {
    await expect(who.call("PATCH", `/automations/${sample.id}`, { version: cur.version, name: "Đổi lén" })).rejects.toThrow(/-> (403|404)/);
    await expect(who.call("POST", `/automations/${sample.id}/status`, { status: "paused" })).rejects.toThrow(/-> (403|404)/);
    await expect(who.call("DELETE", `/automations/${sample.id}?version=${cur.version}`)).rejects.toThrow(/-> (403|404)/);
  }
  expect((await mgr.call<{ name: string }>("GET", `/automations/${sample.id}`)).name).toBe("Nhắc ngày dự kiến chốt");
});

test("(e) webhook vào: gọi /hooks/<mã> thì có lượt chạy và thêm dòng", async () => {
  const t = await makeTable(usr, "Webhook", ["Tên"]);
  const a = await createAuto(usr, `Webhook vào ${RUN}`, {
    nodes: [node("t1", "trigger.webhook"), node("n1", "data.row.create", { table_id: t.id, values: { [t.keys["Tên"]!]: fixed("{t1.body.ten}") } })],
    edges: [edge("t1", "n1")],
  });
  const pub = await usr.call<{ webhooks: { path: string; secret: string }[] }>("POST", `/automations/${a.id}/publish`, { etag: a.draft_etag });
  const hook = pub.webhooks[0]!;
  const post = (body: unknown, headers: Record<string, string>) => fetch(`${API}${hook.path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  expect((await post({ ten: "x" }, {})).status).toBe(401);
  const ok = await post({ ten: `Từ hệ thống ngoài ${RUN}` }, { "x-soe-secret": hook.secret, "idempotency-key": `k-${RUN}` });
  expect(ok.status).toBe(202);
  const { run_id } = (await ok.json()) as { run_id: string };
  // The same Idempotency-Key does not run it twice.
  const dup = await post({ ten: "khác" }, { "x-soe-secret": hook.secret, "idempotency-key": `k-${RUN}` });
  expect(dup.status).toBeLessThan(300);
  await expect.poll(async () => (await runsOf(usr, a.id)).map((r) => r.status), { timeout: 30_000 }).toEqual(["succeeded"]);
  expect((await runsOf(usr, a.id))[0]!.id).toBe(run_id);
  expect((await rowsOf(usr, t.id)).map((r) => r.data[t.keys["Tên"]!])).toEqual([`Từ hệ thống ngoài ${RUN}`]);
  const page = sUsr.page;
  await page.goto(`/automation/luot-chay/${run_id}`);
  await expect(page.getByTestId("run-detail")).toHaveAttribute("data-status", "succeeded");
  // The box of the trigger shows the address; the secret is not shown again (it was shown once, at publish).
  await page.goto(`/automation/${a.id}`);
  await page.getByTestId("flow-node").first().click();
  await expect(page.getByTestId("webhook-box")).toBeVisible();
  await expect(page.getByText(hook.secret)).toHaveCount(0);
  await expect(page.getByLabel("Địa chỉ webhook")).toHaveValue(new RegExp(`${hook.path}$`));
});

test("(f) Kết nối: tạo, khoá không hiện lại, xoá kèm version; mẫu dùng không gửi tên; xoá automation", async () => {
  const secret = `khoa-bi-mat-${RUN}`;
  const c = await usr.call<{ id: string; version: number }>("POST", "/automation-connections", { kind: "personal", name: `Kết nối thử ${RUN}`, auth_kind: "bearer", secret });
  const list = await usr.raw<{ data: { id: string }[] }>("/automation-connections");
  expect(list.data.some((x) => x.id === c.id)).toBe(true);
  expect(JSON.stringify(list)).not.toContain(secret);
  expect(JSON.stringify(c)).not.toContain(secret);
  await usr.call("DELETE", `/automation-connections/${c.id}?version=${c.version}`);
  expect((await usr.raw<{ data: { id: string }[] }>("/automation-connections")).data.some((x) => x.id === c.id)).toBe(false);
  // A template used with no body at all: a draft with the template's own name.
  const t1 = await usr.call<AutoOut & { name: string; status: string }>("POST", "/automation-templates/row_created_notify/use");
  expect(t1.status).toBe("draft");
  expect(t1.name.length).toBeGreaterThan(0);
  // Deleting an automation through the page: the button sends the version.
  const page = sUsr.page;
  await page.goto(`/automation/${t1.id}`);
  await page.getByTestId("auto-more").click();
  await page.getByRole("menuitem", { name: "Xoá automation" }).click();
  await page.getByRole("button", { name: "Xoá", exact: true }).click();
  await expect(page).toHaveURL(/\/automation$/);
  await expect(usr.call("GET", `/automations/${t1.id}`)).rejects.toThrow(/-> 404/);
  // Its old runs stay readable by the owner of the automation that ran them.
  const runs = await runsOf(usr, S.autoA!);
  expect(runs.length).toBeGreaterThanOrEqual(4);
});
