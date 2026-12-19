import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { API, chooseOption, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * 7S-3: Nguồn dữ liệu of Dynamic Form: set up a source, drag a field to the form, look up on the fill page, choose a result (autofill, submit),
 * choice from a source, the confirm box of a public form, a co-organiser, 375px. Every name and number is made up. With SHOT_DIR set the pictures are written there.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
let rep = 0;
const PASSWORD = () => `Kiem-thu-7s3-${p}-5521`;
const email = (who: string) => `${p}.s7s3r${rep}${who}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let mgr: Session;
let usr: Session;
let mgrApi: ApiClient;
let datahubId = "";
let usrId = "";
let tableId = "";
const K: Record<string, string> = {};
let sessions: Session[] = [];

const shot = async (page: Page, name: string, full = false) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, name), fullPage: full });
};

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  rep = info.repeatEachIndex;
  const admin = await createAdmin(API, email("admin"), `Admin 7S3 ${p}`, PASSWORD(), ROOT);
  const ids = await seedPeople(API, admin, [
    { email: email("mgr"), name: `Quản lý 7S3 ${p}`, roles: ["manager"] },
    { email: email("u1"), name: `Thành viên 7S3 ${p}`, roles: ["user"], manager: email("mgr") },
  ], PASSWORD());
  usrId = ids[email("u1")]!;
  mgrApi = await new ApiClient(API).login(email("mgr"), PASSWORD());
  datahubId = (await mgrApi.call<{ id: string }>("POST", "/datahubs", { name: `Khách ${p} ${rep}`})).id;
  const t = await mgrApi.call<{ id: string }>("POST", `/datahubs/${datahubId}/tables`, { name: "Khách hàng" });
  tableId = t.id;
  const defs: [string, string, object?][] = [["Tên khách", "text"], ["Ngành", "text"], ["Doanh thu", "number", { precision: 0 }], ["Hạng", "single_select", { options: [{ name: "Vàng", color: "orange" }, { name: "Bạc", color: "blue" }] }], ["Ghi chú", "long_text"]];
  for (const [name, type, config] of defs) K[name] = (await mgrApi.call<{ key: string }>("POST", `/tables/${tableId}/columns`, { name, type, ...(config ? { config } : {}) })).key;
  const rows: [string, string, number, string, string][] = [
    ["Lana Vận Tải", "Vận tải", 1200, "Vàng", "Khách lâu năm, hay đặt hàng vào cuối tháng và thanh toán đúng hạn, cần theo dõi thêm về chính sách giá mới của quý sau. ".repeat(3)],
    ["Mira Logistics", "Vận tải", 800, "Bạc", ""],
    ["Nova Bán Lẻ", "Bán lẻ", 300, "Bạc", ""],
  ];
  for (const r of rows) await mgrApi.call("POST", `/tables/${tableId}/rows`, { data: { "Tên khách": r[0], Ngành: r[1], "Doanh thu": r[2], Hạng: r[3], ...(r[4] ? { "Ghi chú": r[4] } : {}) } });
  mgr = await Session.open(browser, p, "mgr");
  usr = await Session.open(browser, p, "u1");
  sessions = [mgr, usr];
  await mgr.login(email("mgr"), PASSWORD());
  await usr.login(email("u1"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => {
  for (const s of sessions) await s.close();
});

const q = (id: string, label: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input: "text", label, ...extra });
const source = (extra: Record<string, unknown> = {}) => ({
  id: "s1", name: "Khách hàng", kind: "datahub", table_id: tableId, limit: 20, run: "auto",
  params: [{ question_id: "nganh", column_id: K["Ngành"], op: "contains" }],
  fields: [{ key: "ten", label: "Tên khách", column_id: K["Tên khách"] }, { key: "nganh", label: "Ngành", column_id: K["Ngành"] }, { key: "dt", label: "Doanh thu", column_id: K["Doanh thu"] }, { key: "hang", label: "Hạng", column_id: K["Hạng"] }, { key: "ghichu", label: "Ghi chú", column_id: K["Ghi chú"] }],
  ...extra,
});
const result = (extra: Record<string, unknown> = {}) => ({ id: "res", type: "result", source_id: "s1", mode: "repeat", display: "table", fields: [{ key: "ten" }, { key: "dt" }, { key: "hang" }], ...extra });

async function makeForm(name: string, blocks: unknown[], sources: unknown[], opts: { publish?: boolean; access?: string } = {}) {
  const f = await mgrApi.call<{ id: string; code: string; table_id: string }>("POST", "/forms", { name, datahub_id: datahubId });
  await mgrApi.call("PUT", `/forms/${f.id}/draft`, { config: { schema: "soe-form/1", title: name, description: "", appearance: { accent: "green" }, blocks, sources } });
  if (opts.publish !== false) {
    await mgrApi.call("POST", `/forms/${f.id}/create-columns`, {});
    await mgrApi.call("PATCH", `/forms/${f.id}`, { access: opts.access ?? "all_accounts" });
    await mgrApi.call("POST", `/forms/${f.id}/publish`, {});
  }
  return f;
}
const card = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
const rowsOf = async (formTable: string) => await mgrApi.call<{ id: string; data: Record<string, unknown> }[]>("GET", `/tables/${formTable}/rows?limit=500`);

test.describe("7S-3 nguồn dữ liệu", () => {
  test("tạo nguồn trong trình soạn, kéo trường vào form, thêm trường vào khối, Enter thêm khối", async () => {
    test.setTimeout(240_000);
    const page = mgr.page;
    await page.setViewportSize({ width: 1440, height: 1000 });
    const f = await makeForm("Soạn nguồn", [q("nganh", "Ngành"), q("ghi", "Ghi chú")], [], { publish: false });
    await page.goto(`/form/${f.id}`);
    await page.getByTestId("side-sources").click();
    await expect(page.getByTestId("sources-empty")).toBeVisible();
    await shot(page, "7s3-panel.png");
    await page.getByTestId("source-add").click();
    const ed = page.getByTestId("source-editor");
    await expect(ed).toBeVisible();
    await ed.getByTestId("source-name").fill("Khách hàng");
    await chooseOption(ed.getByTestId("source-table"), { label: "Khách hàng" });
    await expect(ed.getByTestId("source-fields")).toBeVisible();
    // the first columns are ticked; pick one more from the list
    await expect(ed.getByTestId("ms-tag")).toHaveCount(4);
    await ed.getByTestId("source-fields").click();
    await page.getByTestId("ms-search").fill("hang");
    await page.getByTestId("ms-option").first().click();
    await page.keyboard.press("Escape");
    await expect(ed.getByTestId("ms-tag")).toHaveCount(5);
    await ed.getByTestId("param-add").click();
    await chooseOption(ed.getByTestId("param-question"), { label: "Ngành" });
    await chooseOption(ed.getByTestId("param-column"), { label: "Ngành" });
    await ed.getByTestId("source-preview-run").click();
    await expect(ed.getByTestId("preview-table")).toBeVisible();
    await shot(page, "7s3-source.png");
    await page.getByTestId("source-save").click();
    await expect(ed).toBeHidden();
    await expect(page.getByTestId("source-item")).toHaveCount(1);
    await expect(page.getByTestId("source-field").first()).toBeVisible();
    await shot(page, "7s3-panel-1440.png");
    await page.setViewportSize({ width: 1280, height: 800 });
    await shot(page, "7s3-panel-1280.png");
    const sheet = await page.locator("[data-testid=canvas-block]").first().boundingBox();
    expect(sheet!.width).toBeGreaterThan(560);

    // drag a field above the question "ghi": a block of results is made
    const fieldBox = (await page.getByTestId("source-field").first().boundingBox())!;
    await page.mouse.move(fieldBox.x + fieldBox.width / 2, fieldBox.y + fieldBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(fieldBox.x - 20, fieldBox.y + 10, { steps: 4 });
    const t = (await card(page, "ghi").boundingBox())!;
    await page.mouse.move(t.x + t.width / 2, t.y + 6, { steps: 14 });
    await expect(page.getByTestId("drop-mark")).toBeVisible();
    await shot(page, "7s3-drop.png");
    await page.mouse.up();
    await expect(page.locator('[data-kind="result"]')).toHaveCount(1);
    await expect(page.getByTestId("save-status")).toHaveText(/^Đã lưu nháp/);
    // another field onto the same block: added
    await expect(page.getByTestId("props-result")).toBeVisible();
    await page.getByTestId("side-sources").click();
    const second = page.getByTestId("source-field").nth(1);
    await second.dblclick();
    await expect(page.getByTestId("result-face-field")).toHaveCount(2);
    await expect(page.getByTestId("save-status")).toHaveText(/^Đã lưu nháp/);
    // the block sits in the type picker as well
    expect((await mgrApi.call<{ draft: { blocks: { type: string }[] } }>("GET", `/forms/${f.id}`)).draft.blocks.map((b) => b.type)).toContain("result");
  });

  test("trang điền: lọc theo câu hỏi, chọn kết quả tự điền, gửi, dòng ghi vào bảng", async () => {
    test.setTimeout(180_000);
    const page = usr.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    const f = await makeForm("Điền nguồn", [
      q("nganh", "Ngành", { required: false }),
      result(),
      q("khach", "Tên khách", { autofill: { source_id: "s1", key: "ten", locked: true } }),
      q("doanh", "Doanh thu", { input: "number", autofill: { source_id: "s1", key: "dt", locked: false } }),
      q("ghi", "Ghi chú", { required: true }),
    ], [source()]);
    await page.goto(`/f/${f.code}`);
    await expect(page.getByTestId("result-block")).toBeVisible();
    await expect(page.getByTestId("result-item")).toHaveCount(3);
    await page.getByLabel("Ngành").fill("Vận");
    await expect(page.getByTestId("result-item")).toHaveCount(2);
    await shot(page, "7s3-fill-table.png");
    await page.getByTestId("result-item").first().getByTestId("result-choose").click();
    await expect(page.getByTestId("locked-khach")).toHaveValue("Lana Vận Tải");
    await expect(page.getByLabel("Doanh thu")).toHaveValue("1200");
    await page.getByLabel("Doanh thu").fill("1500");
    // another result: the locked one follows, the typed one stays
    await page.getByTestId("result-item").nth(1).getByTestId("result-choose").click();
    await expect(page.getByTestId("locked-khach")).toHaveValue("Mira Logistics");
    await expect(page.getByLabel("Doanh thu")).toHaveValue("1500");
    // the choice goes when the result is no longer in the list
    await page.getByLabel("Ngành").fill("Bán");
    await expect(page.getByTestId("locked-khach")).toHaveValue("");
    await page.getByLabel("Ngành").fill("Vận");
    await page.getByTestId("result-item").first().getByTestId("result-choose").click();
    await page.getByLabel("Ghi chú").fill("Gọi lại thứ Hai");
    const sub = page.waitForResponse((r) => /submit$/.test(r.url()));
    await page.getByTestId("form-submit").click();
    const sr = await sub;
    expect(sr.status(), (await sr.text()) + " <= " + sr.request().postData()).toBeLessThan(400);
    await expect(page.getByText(/Đã gửi|cảm ơn/i).first()).toBeVisible();
    await expect.poll(async () => (await rowsOf(f.table_id)).length).toBe(1);
    const data = (await rowsOf(f.table_id))[0]!.data;
    expect(Object.values(data)).toEqual(expect.arrayContaining(["Lana Vận Tải", "Gọi lại thứ Hai"]));
  });

  test("câu hỏi chọn từ nguồn, thẻ, một kết quả, chi tiết, chữ dài", async () => {
    test.setTimeout(180_000);
    const page = usr.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    const f = await makeForm("Chọn từ nguồn", [
      q("nganh", "Ngành", { param_only: true }),
      q("khach", "Khách", { input: "single_select", options_from: { source_id: "s1", key: "ten" } }),
      result({ id: "cards", display: "cards", per_row: 2, title_key: "ten", fields: [{ key: "ten" }, { key: "hang" }, { key: "ghichu" }], variants: { key: "hang", items: [{ value: "Vàng", bg: "warn", border: "warn", color: "warn" }] }, detail_keys: ["ten", "dt", "ghichu"] }),
      result({ id: "one", mode: "single", display: "cards", fields: [{ key: "ten" }, { key: "dt" }] }),
    ], [source()]);
    await page.goto(`/f/${f.code}`);
    await page.getByTestId("source-choice").click();
    await page.getByTestId("source-choice-search").fill("mira");
    await expect(page.getByTestId("source-choice-option")).toHaveCount(1);
    await page.getByTestId("source-choice-option").click();
    await expect(page.getByTestId("source-choice")).toContainText("Mira Logistics");
    await expect(page.getByTestId("result-chooser")).toBeVisible();
    await shot(page, "7s3-fill-cards.png", true);
    await page.getByTestId("result-block").first().getByTestId("result-item").first().click();
    await expect(page.getByTestId("result-detail")).toBeVisible();
    await shot(page, "7s3-detail.png");
    await page.keyboard.press("Escape");
    await shot(page, "7s3-single.png", true);
  });

  test("form công khai: hộp xác nhận, người chưa đăng nhập tra cứu", async ({ browser }) => {
    test.setTimeout(180_000);
    const page = mgr.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    const f = await makeForm("Công khai nguồn", [q("nganh", "Ngành"), result()], [source()], { access: "all_accounts" });
    await page.goto(`/form/${f.id}`);
    await page.getByRole("tab", { name: "Chia sẻ" }).click();
    await page.emulateMedia({ reducedMotion: "reduce" });
    mgr.allow(400, /\/forms\/[^/]+$/); // the first answer is the box: "confirm what will be shown"
    await page.getByTestId("access-public").click();
    const dlg = page.getByTestId("exposure-dialog");
    await expect(dlg).toBeVisible();
    await expect(dlg.getByTestId("exposure-item")).toHaveCount(1);
    await expect(dlg.getByTestId("exposure-unfiltered")).toBeVisible();
    await shot(page, "7s3-confirm.png");
    await page.getByTestId("exposure-confirm").click();
    await expect(dlg).toBeHidden();
    await expect(page.getByTestId("access-public")).toHaveAttribute("aria-checked", "true");
    const anon = await Session.open(browser, p, "anon");
    anon.allow(401, /auth\/me/);
    sessions.push(anon);
    await anon.page.goto(`/f/${f.code}`);
    await expect(anon.page.getByTestId("result-item")).toHaveCount(3);
    await anon.page.getByLabel("Ngành").fill("Bán");
    await expect(anon.page.getByTestId("result-item")).toHaveCount(1);
    // the unfiltered source of a public form: nothing leaks that the box did not say (no column ids in the page config)
    const cfg = await anon.page.evaluate(async (code) => (await fetch(`/api/v1/public/forms/${code}`)).text(), f.code);
    expect(cfg).not.toContain(tableId);
  });

  test("người đồng tổ chức thấy và kéo trường nhưng không sửa nguồn", async () => {
    test.setTimeout(120_000);
    const page = usr.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    const f = await makeForm("Đồng tổ chức", [q("nganh", "Ngành")], [source()], { publish: false });
    await mgrApi.call("POST", `/forms/${f.id}/editors`, { user_id: usrId });
    await page.goto(`/form/${f.id}`);
    await page.getByTestId("side-sources").click();
    await expect(page.getByTestId("source-item")).toHaveCount(1);
    await expect(page.getByTestId("source-field").first()).toBeVisible();
    await expect(page.getByTestId("source-add")).toHaveCount(0);
    await expect(page.getByTestId("source-edit")).toHaveCount(0);
    await expect(page.getByTestId("source-delete")).toHaveCount(0);
    await page.getByTestId("source-field").first().dblclick();
    await expect(page.locator('[data-kind="result"]')).toHaveCount(1);
  });

  test("50 kết quả chữ dài, chế độ tối", async () => {
    test.setTimeout(240_000);
    const page = usr.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    const t = await mgrApi.call<{ id: string }>("POST", `/datahubs/${datahubId}/tables`, { name: "Nhiều khách" });
    const kName = (await mgrApi.call<{ key: string }>("POST", `/tables/${t.id}/columns`, { name: "Tên", type: "text" })).key;
    const kNote = (await mgrApi.call<{ key: string }>("POST", `/tables/${t.id}/columns`, { name: "Mô tả", type: "long_text" })).key;
    const kTier = (await mgrApi.call<{ key: string }>("POST", `/tables/${t.id}/columns`, { name: "Mức", type: "single_select", config: { options: [{ name: "Cao", color: "red" }, { name: "Thấp", color: "green" }] } })).key;
    const ops = Array.from({ length: 50 }, (_, i) => ({ op: "create", data: { Tên: ("Khách số " + (i + 1) + " ").padEnd(70, "x"), "Mô tả": "Ghi chú rất dài về khách này. ".repeat(12), Mức: i % 2 ? "Cao" : "Thấp" } }));
    await mgrApi.call("POST", `/tables/${t.id}/rows/batch`, { ops });
    const longSource = { id: "s2", name: "Danh sách dài", kind: "datahub", table_id: t.id, limit: 20, run: "auto", params: [], fields: [{ key: "ten", label: "Tên", column_id: kName }, { key: "mota", label: "Mô tả", column_id: kNote }, { key: "muc", label: "Mức", column_id: kTier }] };
    const f = await makeForm("Danh sách dài", [{ id: "res2", type: "result", source_id: "s2", mode: "repeat", display: "table", fields: [{ key: "ten" }, { key: "mota" }, { key: "muc" }], variants: { key: "muc", items: [{ value: "Cao", bg: "bad", border: "bad", color: "bad" }] } }], [longSource]);
    await page.goto(`/f/${f.code}`);
    await expect(page.getByTestId("result-item")).toHaveCount(20);
    await expect(page.getByTestId("result-more")).toBeVisible();
    await page.getByTestId("result-more").click();
    await expect(page.getByTestId("result-item")).toHaveCount(40);
    await shot(page, "7s3-long.png");
    // the fill page is always light; the result block of the editor follows the theme
    const m = mgr.page;
    await m.setViewportSize({ width: 1280, height: 800 });
    await m.goto("/tai-khoan/giao-dien");
    await Promise.all([m.waitForResponse((r) => r.url().includes("/me/prefs/theme")), m.getByTestId("mode-dark").click()]);
    await expect(m.locator("html")).toHaveAttribute("data-theme", "dark");
    await m.goto(`/form/${f.id}`);
    await expect(m.getByTestId("result-face")).toBeVisible();
    await shot(m, "7s3-dark.png");
    await m.goto("/tai-khoan/giao-dien");
    await Promise.all([m.waitForResponse((r) => r.url().includes("/me/prefs/theme")), m.getByTestId("mode-light").click()]);
    await expect(m.locator("html")).not.toHaveAttribute("data-theme", "dark");
  });

  test("375px: trang điền có bảng thành thẻ, hộp chi tiết dưới màn hình", async ({ browser }) => {
    test.setTimeout(120_000);
    const f = await makeForm("Điện thoại nguồn", [q("nganh", "Ngành"), result({ detail_keys: ["ten", "dt", "ghichu"] })], [source()]);
    const ph = await Session.open(browser, "phone", "phone");
    sessions.push(ph);
    await ph.login(email("u1"), PASSWORD());
    await ph.page.goto(`/f/${f.code}`);
    await expect(ph.page.getByTestId("result-item")).toHaveCount(3);
    await expect(ph.page.getByTestId("result-table")).toHaveCount(0);
    await ph.expectNoHorizontalOverflow();
    await shot(ph.page, "7s3-375.png", true);
    await ph.page.getByTestId("result-item").first().click();
    await expect(ph.page.getByTestId("result-detail")).toBeVisible();
  });
});

test.describe("7S-4B kéo trường", () => {
  /** Drag the first field of the source panel to (x, y) in steps; returns what the screen shows: the ghost, the mark, the pointer. */
  async function dragTo(page: Page, x: number, y: number, hold = true) {
    const fb = (await page.getByTestId("source-field").first().boundingBox())!;
    await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
    await page.mouse.down();
    await page.mouse.move(fb.x - 20, fb.y + 10, { steps: 4 });
    await page.mouse.move(x, y, { steps: 20 });
    if (!hold) return null;
    await expect(page.getByTestId("drop-mark")).toBeVisible();
    const ghost = (await page.getByTestId("drag-ghost").boundingBox())!;
    const mark = (await page.getByTestId("drop-mark").boundingBox())!;
    return { ghost, mark, key: await page.getByTestId("drop-mark").getAttribute("data-mark") };
  }
  const five = ["a", "b", "c", "d", "e"].map((id, i) => q(id, "Câu " + (i + 1)));
  for (const where of ["giữa", "dưới"] as const) {
    test("thả trường: ghost sát con trỏ, vạch đúng khối dưới con trỏ (" + where + ")", async () => {
      test.setTimeout(120_000);
      const page = mgr.page;
      await page.setViewportSize({ width: 1280, height: 800 });
      const f = await makeForm("Kéo " + where, five, [source()], { publish: false });
      await page.goto("/form/" + f.id);
      await page.getByTestId("side-sources").click();
      await expect(page.getByTestId("source-field").first()).toBeVisible();
      const c = (await card(page, "c").boundingBox())!;
      const e = (await card(page, "e").boundingBox())!;
      const target = where === "giữa" ? { x: c.x + c.width / 2, y: c.y + c.height - 8 } : { x: e.x + e.width / 2, y: Math.min(e.y + e.height - 6, 780) };
      const r = (await dragTo(page, target.x, target.y))!;
      await shot(page, where === "giữa" ? "7s4-drop.png" : "7s4-drop-bottom.png");
      // the ghost hangs on the pointer
      expect(target.x).toBeGreaterThanOrEqual(r.ghost.x - 2);
      expect(target.x).toBeLessThanOrEqual(r.ghost.x + r.ghost.width + 2);
      expect(Math.abs(target.y - (r.ghost.y + r.ghost.height / 2))).toBeLessThan(40);
      // the mark sits at the edge of the block under the pointer
      // the mark belongs to the block under the pointer (the page may have scrolled by itself near the edge)
      const under = await page.evaluate(([px, py]) => document.elementsFromPoint(px!, py!).map((el) => el.closest("[data-block]")?.getAttribute("data-block")).find(Boolean) ?? null, [target.x, target.y]);
      expect(under).not.toBeNull();
      expect(r.key!.split(":")[1]).toBe(under);
      if (where === "giữa") {
        expect(r.key).toBe("after:c");
        await page.mouse.up();
        await expect(page.locator('[data-kind="result"]')).toHaveCount(1);
        const order = await page.locator("[data-block]").evaluateAll((els) => els.map((el) => el.getAttribute("data-block")));
        expect(order.join(",")).toBe("a,b,c," + order[3] + ",d,e");
      } else {
        // the middle of a question: the field asks what it is for
        expect(r.key!.startsWith("onto:") || r.key!.startsWith("after:") || r.key!.startsWith("before:")).toBe(true);
        await page.mouse.up();
        if (r.key!.startsWith("onto:")) await expect(page.getByTestId("field-ask")).toBeVisible();
        else await expect(page.locator('[data-kind="result"]')).toHaveCount(1);
      }
    });
  }
});
