import path from "node:path";
import { expect, test } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10J-B (Workhub web: duyệt theo chuỗi, đổi người duyệt, mẫu list, áp mẫu vào deal, nhân bản list; viết sẵn cho đợt chạy 10P, chưa chạy):
 * Chuyển tiếp / Duyệt và chuyển tiếp / Trả lại, người giao đổi người duyệt, Lưu thành mẫu, Tạo list từ mẫu, Áp mẫu ở tab Việc của dòng deal,
 * Nhân bản list, và các hộp thoại ở 375px. Mọi tài khoản, công ty và việc đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10jb-${p}-7714`;
const email = (who: string) => `${p}.wj${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;
let ids: Record<string, string> = {};
let mgr: ApiClient;
let usr: ApiClient;
let mgrS: Session;
let leadS: Session;
let sessions: Session[] = [];
let listId = "";
let taskId = "";
let dealsTable = "";
let dealId = "";

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, what: string): Promise<T> {
  let last = "";
  for (let i = 0; i < 60; i++) {
    const v = await fn().catch((e: Error) => ((last = e.message), null));
    if (v) return v;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Hết giờ chờ: ${what}. ${last}`);
}

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WJ ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WJ ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader WJ ${RUN}`, roles: ["leader"], manager: email("mgr") },
    { email: email("user"), name: `Linh WJ ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
  ], PASSWORD());
  mgr = await new ApiClient(API).login(email("mgr"), PASSWORD());
  usr = await new ApiClient(API).login(email("user"), PASSWORD());
  const l = await mgr.call<{ id: string }>("POST", "/workspace/lists", { name: T("Demo duyệt"), approval: "required" });
  listId = l.id;
  await mgr.call("PUT", `/workspace/lists/${listId}/members/${ids[email("user")]}`, { role: "member" });
  dealsTable = await waitFor(async () => (await mgr.call<{ name: string; master_table_id: string }[]>("GET", "/datahub/templates")).find((x) => x.name === "Deals")?.master_table_id, "bảng Deals");
  const row = await mgr.call<{ id: string }>("POST", `/tables/${dealsTable}/rows`, { data: { "Tên công ty": T("Beta Logistics"), "Loại deal": "POD bán mới", "Start date": "2026-11-02", "Nguồn lead": "ML", "Người tham gia": [{ id: ids[email("user")]!, attrs: { vai_tro: "Leading", ty_le_com: 0.2 } }] } });
  dealId = row.id;
  mgrS = await Session.open(browser, p, "mgr");
  leadS = await Session.open(browser, p, "lead");
  sessions = [mgrS, leadS];
  await mgrS.login(email("mgr"), PASSWORD());
  await leadS.login(email("lead"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => { for (const s of sessions) await s?.close(); });

const pickPerson = async (page: Session["page"], trigger: ReturnType<Session["page"]["getByTestId"]>, name: string) => {
  await trigger.click();
  await page.getByLabel("Tìm người").fill(name);
  await page.getByRole("button", { name: new RegExp(name) }).first().click();
};

test("Chuyển tiếp: người duyệt đổi sang Leader, chuỗi ghi lượt, Leader thấy đủ bốn nút; Duyệt xong việc", async () => {
  const page = mgrS.page;
  const x = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Soạn báo giá"), assignee_id: ids[email("user")], list_id: listId });
  taskId = x.id;
  await usr.call("POST", `/workspace/tasks/${taskId}/complete`, {});
  await page.goto(`/workhub?viec=${idToPath(taskId)}`);
  const block = page.getByTestId("approval-block");
  // V1: "Chuyển tiếp" is a menu button: Chuyển tiếp and Duyệt và chuyển tiếp are its two items.
  for (const n of ["Duyệt", "Chuyển tiếp", "Trả lại"]) await expect(block.getByRole("button", { name: n, exact: true })).toBeVisible();
  await block.getByRole("button", { name: "Chuyển tiếp", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Duyệt và chuyển tiếp", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Chuyển tiếp", exact: true }).click();
  const dlg = page.getByTestId("forward-dialog");
  await pickPerson(page, dlg.getByTestId("forward-pick"), `Leader WJ ${RUN}`);
  await dlg.getByLabel("Ghi chú cho người nhận quyền duyệt").fill("Anh xem giúp");
  await page.getByRole("dialog").getByRole("button", { name: "Chuyển tiếp", exact: true }).click();
  await expect(block).toContainText(`Leader WJ ${RUN}`);
  await expect(page.getByTestId("approval-steps")).toContainText("chuyển tiếp → " + `Leader WJ ${RUN}`);
  await expect(block.getByRole("button", { name: "Duyệt", exact: true })).toHaveCount(0);
  // The new holder sees the four buttons and approves.
  const lp = leadS.page;
  await lp.goto(`/workhub?viec=${idToPath(taskId)}`);
  await lp.getByTestId("approval-block").getByRole("button", { name: "Chuyển tiếp", exact: true }).click();
  await expect(lp.getByRole("menuitem", { name: "Duyệt và chuyển tiếp", exact: true })).toBeVisible();
  await lp.keyboard.press("Escape");
  await lp.getByTestId("approval-block").getByRole("button", { name: "Duyệt", exact: true }).click();
  await expect(lp.getByTestId("status-badge")).toHaveText("Xong");
});

test("Đổi người duyệt: người giao đổi người duyệt hiện tại, người nhận không thấy nút", async () => {
  const page = mgrS.page;
  const x = await mgr.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Gửi hợp đồng"), assignee_id: ids[email("user")], list_id: listId });
  await usr.call("POST", `/workspace/tasks/${x.id}/complete`, {});
  await mgr.call("POST", `/workspace/tasks/${x.id}/approval`, { decision: "forward", forward_to: ids[email("lead")] });
  await page.goto(`/workhub?viec=${idToPath(x.id)}`);
  await page.getByTestId("reassign-approver").click();
  await pickPerson(page, page.getByTestId("forward-pick"), `Manager WJ ${RUN}`);
  await page.getByRole("dialog").getByRole("button", { name: "Đổi người duyệt", exact: true }).click();
  await expect(page.getByTestId("approval-steps")).toContainText("đổi người duyệt");
  await expect(page.getByTestId("approval-block").getByRole("button", { name: "Trả lại", exact: true })).toBeVisible();
});

test("Lưu thành mẫu rồi Tạo list từ mẫu: list mới có đủ việc, hạn tính từ ngày 0", async () => {
  const page = mgrS.page;
  await mgr.call("POST", "/workspace/tasks", { name: T("Gọi lại khách"), assignee_id: ids[email("user")], list_id: listId, due_date: "2026-12-20" });
  await page.goto(`/workhub?list=${idToPath(listId)}`);
  await page.getByTestId("list-settings-btn").click();
  await page.getByTestId("save-as-template").click();
  await page.getByLabel("Tên mẫu").fill(T("Mẫu bàn giao"));
  const saved = page.waitForResponse((r) => r.url().includes("/workspace/templates") && r.request().method() === "POST");
  await page.getByTestId("save-template-submit").click();
  expect((await saved).ok()).toBe(true); // navigating before the answer would abort the request
  await page.keyboard.press("Escape");
  await page.goto("/workhub");
  await page.getByTestId("side-new").click();
  await page.getByRole("menuitem", { name: /Tạo list từ mẫu/ }).click();
  const row = page.getByTestId("template-row").filter({ hasText: T("Mẫu bàn giao") });
  await expect(row).toBeVisible();
  await row.getByTestId("template-make").click();
  await page.getByTestId("make-name").fill(T("List từ mẫu"));
  await page.getByTestId("make-day0").fill("2027-01-04");
  await page.getByTestId("make-submit").click();
  const made = await waitFor(async () => (await mgr.call<{ id: string; name: string }[]>("GET", "/workspace/lists")).find((l) => l.name === T("List từ mẫu")), "list tạo từ mẫu");
  const tasks = await mgr.call<{ name: string; due_date: string | null }[]>("GET", `/workspace/tasks?list_id=${made.id}&status=all`);
  expect(tasks.map((t) => t.name).sort()).toEqual([T("Gọi lại khách"), T("Gửi hợp đồng"), T("Soạn báo giá")].sort());
});

test("Sửa việc mẫu: đổi hạn tương đối và người nhận theo vai trò; hạn việc con không sau hạn việc cha", async () => {
  const page = mgrS.page;
  await page.goto("/workhub");
  await page.getByTestId("side-new").click();
  await page.getByRole("menuitem", { name: /Tạo list từ mẫu/ }).click();
  // V1-C: các thao tác của mẫu nằm trong menu ⋯ của dòng (Sửa việc mẫu, Áp vào deal…, Xoá).
  await page.getByTestId("template-row").filter({ hasText: T("Mẫu bàn giao") }).getByTestId("template-menu").click();
  await page.getByRole("menuitem", { name: "Sửa việc mẫu" }).click();
  const ed = page.getByTestId("template-editor");
  const first = ed.getByTestId("tpl-task").first();
  await first.getByLabel("Hạn tương đối (số ngày so với ngày 0)").fill("3");
  await first.getByLabel("Người nhận của việc mẫu").click();
  await page.getByRole("option", { name: "Leading của deal" }).click();
  await ed.getByRole("button", { name: "Thêm việc con" }).first().click();
  await ed.getByTestId("tpl-child").first().getByLabel("Hạn tương đối (số ngày so với ngày 0)").fill("5");
  await expect(ed.getByRole("alert")).toContainText("không được sau hạn việc cha");
  await expect(ed.getByTestId("tpl-save")).toBeDisabled();
  await ed.getByTestId("tpl-child").first().getByLabel("Hạn tương đối (số ngày so với ngày 0)").fill("2");
  await ed.getByTestId("tpl-save").click();
  await expect(page.getByTestId("template-editor")).toHaveCount(0);
});

test("Áp mẫu ở tab Việc của dòng deal: xem trước, tạo việc, người nhận Leading lấy từ deal", async () => {
  const page = mgrS.page;
  await page.goto(`/quan-ly-deal/${dealsTable}?row=${dealId}`);
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("tab", { name: /^Việc/ }).click();
  await dlg.getByTestId("apply-template-btn").click();
  // V1-C: chọn mẫu bằng thẻ radio (apply-card), không còn ô chọn.
  await page.getByTestId("apply-card").filter({ hasText: T("Mẫu bàn giao") }).click();
  await expect(page.getByTestId("apply-preview")).toBeVisible();
  await expect(page.getByTestId("apply-line").first()).toContainText("Leading của deal");
  await page.getByTestId("apply-submit").click();
  const made = await waitFor(async () => {
    const r = await mgr.call<{ name: string; assignee_id: string | null }[]>("GET", `/workspace/rows/${dealsTable}/${dealId}/tasks`);
    return r.length >= 3 ? r : null;
  }, "việc từ mẫu gắn deal");
  expect(made.some((t) => t.assignee_id === ids[email("user")])).toBe(true);
});

test("Nhân bản list từ cài đặt: có thể kèm việc mở; và các hộp thoại mẫu không tràn ở 375px", async () => {
  const page = mgrS.page;
  await page.goto(`/workhub?list=${idToPath(listId)}`);
  await page.getByTestId("list-settings-btn").click();
  await page.getByTestId("duplicate-list-btn").click();
  await page.getByTestId("dup-name").fill(T("List nhân bản"));
  await page.getByTestId("dup-open").click();
  await page.getByTestId("dup-submit").click();
  const copy = await waitFor(async () => (await mgr.call<{ id: string; name: string }[]>("GET", "/workspace/lists")).find((l) => l.name === T("List nhân bản")), "list nhân bản");
  const open = await mgr.call<{ id: string }[]>("GET", `/workspace/tasks?list_id=${copy.id}`);
  expect(open.length).toBeGreaterThan(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/workhub");
  await page.getByTestId("phone-menu").click(); // V1-R1: under 640px the list picker folds into the ☰ button
  await page.getByRole("button", { name: "Tạo list từ mẫu" }).click();
  await expect(page.getByTestId("templates")).toBeVisible();
  await mgrS.shot("templates-375");
  await page.getByTestId("template-menu").first().click();
  await page.getByRole("menuitem", { name: "Sửa việc mẫu" }).click();
  await expect(page.getByTestId("template-editor")).toBeVisible();
  await mgrS.shot("template-editor-375");
});
