import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { API, chooseOption, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * 7S-5B: a form is made with a name only; the place for the answers is chosen in the editor (new table, new datahub, existing table with
 * questions that found no column), publishing without a place asks first, the fill page of such a form has no Send button.
 * With SHOT_DIR set the pictures are written there. Every name is made up.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
let rep = 0;
const PASSWORD = () => `Kiem-thu-7s5-${p}-5521`;
const email = (who: string) => `${p}.s7s5r${rep}${who}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let mgr: Session;
let adm: Session;
let mgrApi: ApiClient;
let sessions: Session[] = [];

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, name) });
};
const q = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input: "text", label, ...extra });
const cfg = (name: string, blocks: unknown[], sources: unknown[] = []) => ({ schema: "soe-form/1", title: name, description: "", appearance: {}, blocks, sources });

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  rep = info.repeatEachIndex;
  const admin = await createAdmin(API, email("admin"), `Admin 7S5 ${p}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [{ email: email("mgr"), name: `Quản lý 7S5 ${p}`, roles: ["manager"] }], PASSWORD());
  mgrApi = await new ApiClient(API).login(email("mgr"), PASSWORD());
  mgr = await Session.open(browser, p, "mgr");
  adm = await Session.open(browser, p, "admin");
  sessions = [mgr, adm];
  await mgr.login(email("mgr"), PASSWORD());
  await adm.login(email("admin"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => {
  for (const s of sessions) await s.close();
});

async function bareForm(name: string, blocks: unknown[], sources: unknown[] = []) {
  const f = await mgrApi.call<{ id: string; code: string; table_id: string | null }>("POST", "/forms", { name });
  await mgrApi.call("PUT", `/forms/${f.id}/draft`, { config: cfg(name, blocks, sources) });
  return f;
}

test.describe("7S-5B nơi lưu", () => {
  test("tạo form chỉ cần tên, chưa có nơi lưu thì không báo chưa nối cột, chọn bảng mới trong datahub mới", async () => {
    test.setTimeout(180_000);
    const page = mgr.page;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/form");
    await page.getByTestId("new-form").click();
    await expect(page.getByTestId("form-target-mode")).toHaveCount(0);
    await page.getByTestId("form-name").fill(`Khảo sát ${p} ${rep}`);
    await shot(page, "7s5-create.png");
    await page.getByTestId("form-create-submit").click();
    await expect(page).toHaveURL(/\/form\/[0-9A-Za-z]{22}$/);
    await expect(page.getByTestId("target-choose")).toBeVisible();
    for (const label of ["Họ tên", "Tuổi"]) {
      await page.getByTestId("add-question").click();
      await page.getByTestId("add-text").click();
      await page.getByTestId("q-label").fill(label);
    }
    await expect(page.getByTestId("data-section")).toHaveCount(0);
    await expect(page.getByText("Chưa nối cột")).toHaveCount(0);
    await page.getByTestId("side-toc").click();
    await expect(page.getByTestId("toc-summary")).not.toContainText("chưa nối");
    await page.getByTestId("side-props").click();
    await page.getByTestId("canvas-block").first().getByTestId("block-select").click();
    await shot(page, "7s5-empty.png");

    await page.getByTestId("target-choose").click();
    await expect(page.getByTestId("target-dialog")).toBeVisible();
    // no datahub yet: the box to name a new one is open
    await expect(page.getByTestId("target-new-datahub")).toBeVisible();
    await expect(page.getByTestId("target-table-name")).toHaveValue(`Khảo sát ${p} ${rep}`);
    await page.getByTestId("target-new-datahub").fill(`Phiếu ${p} ${rep}`);
    await shot(page, "7s5-target-new.png");
    await page.getByTestId("target-submit").click();
    await expect(page.getByTestId("source-chip")).toContainText(`Phiếu ${p} ${rep} · Khảo sát`);
    await expect(page.getByTestId("target-dialog")).toHaveCount(0);
    await page.getByTestId("canvas-block").first().getByTestId("block-select").click();
    await expect(page.getByTestId("link-status")).toContainText("Họ tên");
    // "Lưu vào bảng" off: the column part goes and the chip of the outline says so
    await shot(page, "7s5-props.png");
    await page.getByTestId("q-save").click();
    await expect(page.getByTestId("link-section")).toHaveCount(0);
    await page.getByTestId("q-save").click();
    await expect(page.getByTestId("link-section")).toBeVisible();
  });

  test("bảng có sẵn: câu khớp tên được nối, câu còn lại chọn cột, tạo cột hoặc không lưu", async () => {
    test.setTimeout(180_000);
    const page = mgr.page;
    const hub = (await mgrApi.call<{ id: string }>("POST", "/datahubs", { name: `Kho ${p} ${rep}` })).id;
    const t = await mgrApi.call<{ id: string }>("POST", `/datahubs/${hub}/tables`, { name: "Danh bạ" });
    await mgrApi.call("POST", `/tables/${t.id}/columns`, { name: "Họ tên", type: "text" });
    await mgrApi.call("POST", `/tables/${t.id}/columns`, { name: "Ghi chú", type: "text" });
    const f = await bareForm("Danh bạ mới", [q("a", "Họ tên"), q("b", "Điện thoại"), q("c", "Địa chỉ"), q("d", "Ghi chú")]);
    await page.goto(`/form/${f.id}`);
    await page.getByTestId("target-choose").click();
    await page.getByTestId("target-mode-existing").click();
    await chooseOption(page.getByTestId("target-existing"), t.id);
    await page.getByTestId("target-submit").click();
    await expect(page.getByTestId("unmatched-dialog")).toBeVisible();
    await expect(page.getByTestId("unmatched-row")).toHaveCount(2);
    await shot(page, "7s5-target-existing.png");
    await chooseOption(page.getByTestId("unmatched-pick").nth(0), "create");
    await chooseOption(page.getByTestId("unmatched-pick").nth(1), "skip");
    await page.getByTestId("unmatched-apply").click();
    await expect(page.getByTestId("unmatched-dialog")).toHaveCount(0);
    const draft = await mgrApi.call<{ draft: { blocks: { id: string; column_id?: string; param_only?: boolean }[] } }>("GET", `/forms/${f.id}`);
    const by = Object.fromEntries(draft.draft.blocks.map((b) => [b.id, b]));
    expect(by.a!.column_id).toBeTruthy();
    expect(by.b!.column_id).toBeTruthy();
    expect(by.c!.param_only).toBe(true);
    expect(by.d!.column_id).toBeTruthy();
    // change the place, then drop it
    await page.getByTestId("target-menu").click();
    await expect(page.getByTestId("target-open")).toBeVisible();
    await expect(page.getByTestId("target-change")).toBeVisible();
    await page.getByTestId("target-clear").click();
    await page.getByRole("button", { name: "Bỏ nơi lưu" }).click();
    await expect(page.getByTestId("target-choose")).toBeVisible();
  });

  test("xuất bản chưa có nơi lưu: hỏi, vẫn xuất bản được, trang điền không có nút Gửi; chọn nơi lưu rồi xuất bản lại", async () => {
    test.setTimeout(180_000);
    const page = mgr.page;
    mgr.allow(400, /\/forms\/[^/]+\/publish$/); // the question "Câu trả lời sẽ không được lưu" is a 400 by design
    const f = await bareForm("Tra cứu", [q("a", "Tên"), q("b", "Ngành")]);
    await mgrApi.call("PATCH", `/forms/${f.id}`, { access: "all_accounts" });
    await page.goto(`/form/${f.id}`);
    await page.getByTestId("step-settings").click();
    await page.getByTestId("settings-nav-quiz").click();
    await expect(page.getByTestId("no-table-note")).toBeVisible();
    await expect(page.getByTestId("quiz-enabled")).toBeDisabled();
    await page.getByTestId("step-responses").click();
    await expect(page.getByTestId("responses-no-table")).toBeVisible();
    await page.getByTestId("step-design").click();
    await page.getByTestId("publish").click();
    await expect(page.getByTestId("no-table-dialog")).toBeVisible();
    await shot(page, "7s5-publish.png");
    await page.getByTestId("no-table-publish").click();
    await expect(page.getByTestId("publish")).toContainText("Đã xuất bản");
    const fv = await mgrApi.call<{ code: string }>("GET", `/forms/${f.id}`);
    await page.goto(`/f/${fv.code}`);
    await expect(page.getByText("Tên", { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId("form-submit")).toHaveCount(0);
    await expect(page.getByTestId("form-submit-side")).toHaveCount(0);
    await shot(page, "7s5-fill.png");
    // choose a place: the published version stops taking answers until it is published again
    await page.goto(`/form/${f.id}`);
    await page.getByTestId("target-choose").click();
    await chooseOption(page.getByTestId("target-datahub"), "__new__");
    await page.getByTestId("target-new-datahub").fill(`Tra cứu ${p} ${rep}`);
    await page.getByTestId("target-submit").click();
    await expect(page.getByTestId("source-chip")).toBeVisible();
    await expect(page.getByTestId("publish")).toBeEnabled();
  });
});

test.describe("7S-5B sửa 7S-4B", () => {
  test("ô chọn nhiều 40 cột, bảng lọc thẳng hàng, trường kết quả, thẻ Admin", async () => {
    test.setTimeout(240_000);
    const page = mgr.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    const hub = (await mgrApi.call<{ id: string }>("POST", "/datahubs", { name: `Rộng ${p} ${rep}` })).id;
    const t = await mgrApi.call<{ id: string }>("POST", `/datahubs/${hub}/tables`, { name: "Bảng rộng" });
    const keys: string[] = [];
    for (let i = 1; i <= 40; i++) keys.push((await mgrApi.call<{ key: string }>("POST", `/tables/${t.id}/columns`, { name: `Cột số ${i}`, type: "text" })).key);
    const src = { id: "s1", name: "Bảng rộng", kind: "datahub", table_id: t.id, limit: 20, run: "auto", params: [{ question_id: "a", column_id: keys[0], op: "contains" }], fields: keys.slice(0, 4).map((k, i) => ({ key: "f" + i, label: `Cột số ${i + 1}`, column_id: k })) };
    const res = { id: "res", type: "result", source_id: "s1", mode: "repeat", display: "table", fields: [{ key: "f0" }, { key: "f1", hide_empty: true }, { key: "f2" }] };
    const f = await bareForm("Nguồn rộng", [q("a", "Cột số 1"), res], [src]);
    await page.goto(`/form/${f.id}`);
    await page.getByTestId("side-sources").click();
    await page.getByTestId("source-edit").first().click().catch(() => undefined);
    const ed = page.getByTestId("source-editor");
    if (!(await ed.isVisible())) await page.getByText("Bảng rộng").first().click();
    await expect(ed).toBeVisible();
    await ed.getByTestId("source-fields").click();
    const list = page.getByTestId("ms-list");
    await expect(list).toBeVisible();
    await expect(page.getByTestId("ms-search")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("ms-all")).toBeInViewport({ ratio: 1 });
    await shot(page, "7s5-fields-list.png");
    await page.keyboard.press("Escape");
    await ed.getByTestId("param-add").click().catch(() => undefined);
    await ed.getByTestId("source-fixed").scrollIntoViewIfNeeded();
    await shot(page, "7s5-filters.png");
    await page.keyboard.press("Escape");
    // fields of the block of results: "Ẩn khi trống" is in the menu of the field
    await page.getByTestId("canvas-block").nth(1).getByTestId("block-select").click({ force: true }).catch(() => undefined);
    await page.locator('[data-block="res"]').click();
    await page.getByTestId("side-props").click();
    await expect(page.getByTestId("result-field-menu").first()).toBeVisible();
    await page.getByTestId("result-fields").scrollIntoViewIfNeeded();
    await shot(page, "7s5-fields.png");
    await adm.page.setViewportSize({ width: 1280, height: 900 });
    await adm.page.goto("/quan-tri/cai-dat");
    await expect(adm.page.getByTestId("form-external-switch")).toBeVisible();
    await shot(adm.page, "7s5-admin.png");
  });
});
