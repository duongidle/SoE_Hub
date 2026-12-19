import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * 7S-1: rows of columns in Dynamic Form: drag blocks into rows and columns, the ratio bar, the menu of a block, saving, publishing,
 * filling (conditions inside columns, long text, 375px) and the quiz page. Every account and text is made up. Desktop only.
 * With SHOT_DIR set the pictures of the step are written there.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
let rep = 0; // --repeat-each: every repetition makes its own accounts
const PASSWORD = () => `Kiem-thu-7s1-${p}-5521`;
const email = (who: string) => `${p}.s7s1r${rep}${who}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
let mgr: Session;
let usr: Session;
let mgrApi: ApiClient;
let datahubId = "";
let sessions: Session[] = [];

const shot = async (page: Page, name: string, full = false) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, name), fullPage: full });
};

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  rep = info.repeatEachIndex;
  test.skip(p === "phone", "7S-1 chỉ chạy ở desktop");
  const admin = await createAdmin(API, email("admin"), `Admin 7S ${p}`, PASSWORD(), ROOT);
  await seedPeople(API, admin, [
    { email: email("mgr"), name: `Quản lý 7S ${p}`, roles: ["manager"] },
    { email: email("u1"), name: `Thành viên 7S ${p}`, roles: ["user"], manager: email("mgr") },
  ], PASSWORD());
  mgrApi = await new ApiClient(API).login(email("mgr"), PASSWORD());
  datahubId = (await mgrApi.call<{ id: string }>("POST", "/datahubs", { name: `Hàng cột ${p} ${rep}` })).id;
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
const row = (id: string, cols: unknown[][], extra: Record<string, unknown> = {}) => ({ id, type: "row", columns: cols.map((blocks, i) => ({ id: `${id}c${i + 1}`, blocks })), ...extra });

async function makeForm(name: string, blocks: unknown[], opts: { publish?: boolean; quiz?: Record<string, unknown> } = {}) {
  const f = await mgrApi.call<{ id: string; code: string; table_id: string }>("POST", "/forms", { name, datahub_id: datahubId });
  await mgrApi.call("PUT", `/forms/${f.id}/draft`, { config: { title: name, description: "", appearance: { accent: "green" }, ...(opts.quiz ? { quiz: opts.quiz } : {}), blocks } });
  if (opts.publish) {
    await mgrApi.call("POST", `/forms/${f.id}/create-columns`, {});
    await mgrApi.call("PATCH", `/forms/${f.id}`, { access: "all_accounts" });
    await mgrApi.call("POST", `/forms/${f.id}/publish`, {});
  }
  return f;
}

const card = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
const box = async (l: Locator) => (await l.boundingBox())!;

/** Takes the handle of a block and carries it to (x, y) in steps; leaves the mouse down. */
async function carry(page: Page, id: string, to: (page: Page) => Promise<{ x: number; y: number }>) {
  const c = card(page, id);
  await c.hover();
  const h = await box(c.getByTestId("block-drag").first());
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2 + 12, h.y + h.height / 2 + 12, { steps: 4 });
  const t = await to(page);
  await page.mouse.move(t.x, t.y, { steps: 14 });
  await expect(page.getByTestId("drop-mark")).toBeVisible();
}
const edgeOf = (id: string, side: "left" | "right" | "top" | "bottom") => async (page: Page) => {
  const b = await box(card(page, id));
  return side === "right" ? { x: b.x + b.width - 8, y: b.y + b.height / 2 } : side === "left" ? { x: b.x + 8, y: b.y + b.height / 2 } : side === "top" ? { x: b.x + b.width / 2, y: b.y + 6 } : { x: b.x + b.width / 2, y: b.y + b.height - 6 };
};
const rows = (page: Page) => page.getByTestId("canvas-row");
const saved = (page: Page) => expect(page.getByTestId("save-status")).toHaveText(/^Đã lưu nháp/);
const order = async (page: Page) => page.locator("[data-block]").evaluateAll((els) => els.map((e) => e.getAttribute("data-block")));
const menu = async (page: Page, id: string, name: string) => {
  await card(page, id).getByTestId("block-select").click();
  await page.getByTestId("block-more").focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name });
  await item.focus();
  await page.keyboard.press("Enter");
};

test.describe("7S-1 trình soạn", () => {
  test("kéo thành hàng hai và ba cột, hàng đủ ba không nhận thêm, Esc huỷ, menu bàn phím, tỉ lệ, tải lại còn nguyên", async () => {
    test.setTimeout(240_000);
    const page = mgr.page;
    await page.setViewportSize({ width: 1440, height: 1000 });
    const f = await makeForm("Hàng cột soạn", [q("q1", "Họ tên"), q("q2", "Email"), q("q3", "Điện thoại"), q("q4", "Công ty"), q("q5", "Ghi chú")]);
    await page.goto(`/form/${f.id}`);
    await expect(card(page, "q5")).toBeVisible();

    // to the right edge of another block: a row of two
    await carry(page, "q2", edgeOf("q1", "right"));
    await expect(page.getByTestId("drop-mark")).toHaveAttribute("data-mark", "right:q1");
    await shot(page, "7s1-drag.png");
    await page.mouse.up();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toHaveAttribute("data-columns", "2");
    await expect(page.getByTestId("drop-mark")).toHaveCount(0);
    expect(await order(page)).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    // beside a block of a row of two: three columns
    await carry(page, "q3", edgeOf("q2", "right"));
    await page.mouse.up();
    await expect(rows(page)).toHaveAttribute("data-columns", "3");
    // a row of three takes no more at its edges: the mark falls back to a line between blocks of the column
    await carry(page, "q4", edgeOf("q3", "right"));
    expect(await page.getByTestId("drop-mark").getAttribute("data-mark")).toMatch(/^(before|after):/);
    // Esc puts everything back
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.getByTestId("drop-mark")).toHaveCount(0);
    expect(await order(page)).toEqual(["q1", "q2", "q3", "q4", "q5"]);
    await expect(rows(page)).toHaveAttribute("data-columns", "3");
    // into a column, under another block of it
    await carry(page, "q4", edgeOf("q3", "bottom"));
    await page.mouse.up();
    await expect(page.locator('[data-column] [data-block="q4"]')).toHaveCount(1);
    await expect(rows(page)).toHaveAttribute("data-columns", "3");
    await shot(page, "7s1-editor.png");
    await page.setViewportSize({ width: 1280, height: 800 });
    await shot(page, "7s1-editor-1280.png");
    await page.setViewportSize({ width: 1440, height: 1000 });
    await saved(page);

    // menu with the keyboard: leave the row, then the ratio of a row of two
    await menu(page, "q4", "Tách khỏi hàng");
    await expect(page.locator('[data-column] [data-block="q4"]')).toHaveCount(0);
    await menu(page, "q3", "Tách khỏi hàng");
    await expect(rows(page)).toHaveAttribute("data-columns", "2");
    const bar = page.getByTestId("row-ratio");
    await expect(bar).toHaveAttribute("data-ratio", "1-1");
    await bar.focus();
    await page.keyboard.press("ArrowRight");
    await expect(bar).toHaveAttribute("data-ratio", "2-1");
    const w = async () => [(await box(card(page, "q1"))).width, (await box(card(page, "q2"))).width];
    const [a2, b2] = await w();
    expect(a2!).toBeGreaterThan(b2! * 1.6);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(bar).toHaveAttribute("data-ratio", "1-2");
    // drag the bar to the middle: equal columns again
    const bb = await box(bar);
    const rb = await box(rows(page));
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    await page.mouse.down();
    await page.mouse.move(rb.x + rb.width / 2, bb.y + bb.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(bar).toHaveAttribute("data-ratio", "1-1");
    await bar.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(bar).toHaveAttribute("data-ratio", "1-2");
    await saved(page);

    // reload: the row, its ratio and the order are kept
    await page.reload();
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByTestId("row-ratio")).toHaveAttribute("data-ratio", "1-2");
    expect(await order(page)).toEqual(["q1", "q2", "q3", "q4", "q5"]);

    // the other lines of the menu: to the right column (the left column empties: the row folds), and to the block above
    await menu(page, "q1", "Sang cột phải");
    await expect(rows(page)).toHaveCount(0);
    await menu(page, "q3", "Đưa vào cạnh khối trên");
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByTestId("block-menu-join")).toHaveCount(0);
    // the last block of a column leaves by hand: the column and the row go
    await carry(page, "q3", edgeOf("q5", "bottom"));
    await page.mouse.up();
    await expect(rows(page)).toHaveCount(0);
    await saved(page);
  });

  test("nút + trong cột chèn vào đúng cột; nhân bản khối trong cột; xoá hết khối của cột thì hàng gọn lại; xem trước điện thoại một cột", async () => {
    test.setTimeout(180_000);
    const page = mgr.page;
    const f = await makeForm("Hàng cột chèn", [row("r", [[q("a", "Câu A")], [q("b", "Câu B")]]), q("c", "Câu C")]);
    await page.goto(`/form/${f.id}`);
    await expect(rows(page)).toHaveAttribute("data-columns", "2");
    // "+" of the second column: the picker has no group and no page break
    await page.getByTestId("insert-rc2-1").click();
    await expect(page.getByTestId("add-block-group")).toHaveCount(0);
    await expect(page.getByTestId("add-block-page_break")).toHaveCount(0);
    await page.getByTestId("add-text").click();
    await expect(page.locator('[data-list="rc2"] [data-block]')).toHaveCount(2);
    await expect(page.locator('[data-list="rc1"] [data-block]')).toHaveCount(1);
    // copy a block of a column: it lands under the original, in the same column
    await card(page, "b").getByTestId("block-select").click();
    await card(page, "b").getByTestId("block-clone").click();
    await expect(page.locator('[data-list="rc2"] [data-block]')).toHaveCount(3);
    // the outline lists the blocks of the columns in reading order
    await page.getByRole("tab", { name: /Mục lục/ }).click();
    expect(await page.getByTestId("toc-item").count()).toBe(5);
    // delete the blocks of the left column: one column is left, so the row is gone
    await card(page, "a").getByTestId("block-select").click();
    await card(page, "a").getByTestId("block-delete").click();
    await expect(rows(page)).toHaveCount(0);
    // the preview: two columns on a desktop frame, one on a phone frame
    await mgrApi.call("PUT", `/forms/${f.id}/draft`, { config: { title: "x", description: "", appearance: {}, blocks: [row("r", [[q("a", "Câu A")], [q("b", "Câu B")]])] } });
    await page.reload();
    await page.getByTestId("preview-toggle").click();
    await expect(page.getByTestId("preview-frame").locator("[data-column]")).toHaveCount(2);
    await page.getByTestId("view-phone").click();
    await expect(page.getByTestId("preview-frame").locator("[data-column]")).toHaveCount(0);
    const pa = await box(page.getByTestId("preview-frame").locator('[data-question="a"]'));
    const pb = await box(page.getByTestId("preview-frame").locator('[data-question="b"]'));
    expect(pb.y).toBeGreaterThan(pa.y + pa.height - 1);
  });
});

test.describe("7S-1 cả hàng", () => {
  test("tay nắm của hàng kéo cả hàng, menu của hàng và của khối trong hàng, thanh công cụ không đè tay nắm, chỉ một khối viền chọn", async () => {
    test.setTimeout(180_000);
    const page = mgr.page;
    await page.setViewportSize({ width: 1280, height: 800 });
    const f = await makeForm("Hàng cột cả hàng", [q("top", "Câu đầu"), row("r", [[q("a", "Công ty")], [q("b", "Địa chỉ liên hệ"), q("b2", "Ghi chú")]], { ratio: "1-2" }), q("mid", "Câu giữa"), q("end", "Câu cuối")]);
    await page.goto(`/form/${f.id}`);
    await expect(card(page, "end")).toBeVisible();

    // the toolbar of the chosen block in the narrow column: not over the handle, not over the title
    await card(page, "a").getByTestId("block-select").click();
    const bar = await box(card(page, "a").getByRole("toolbar"));
    const grip = await box(card(page, "a").getByTestId("block-drag"));
    const face = await box(card(page, "a").getByTestId("block-select"));
    const hit = (x: typeof bar, y: typeof bar) => x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
    expect(hit(bar, grip)).toBe(false);
    expect(hit(bar, face)).toBe(false);
    const cardBox = await box(card(page, "a"));
    expect(bar.x + bar.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
    // only the chosen block has the chosen border; the one under the mouse has a paler one
    const color = (id: string) => card(page, id).evaluate((e) => getComputedStyle(e).borderTopColor);
    await card(page, "b").hover();
    await page.waitForTimeout(400);
    const [ca, cb, cm] = [await color("a"), await color("b"), await color("mid")];
    expect(cb).not.toBe(ca);
    expect(cm).not.toBe(ca);
    const same = await page.evaluate(() => { const ref = getComputedStyle(document.querySelector('[data-block="a"]')!).borderTopColor; return [...document.querySelectorAll("[data-block]")].filter((e) => getComputedStyle(e).borderTopColor === ref).map((e) => e.getAttribute("data-block")); });
    expect(same).toEqual(["a"]);
    await shot(page, "7s1-editor.png");

    // the handle of the row, drag the whole row under "Câu giữa" (scrolled to the middle of the screen: away from the edges where the page scrolls by itself)
    await card(page, "mid").evaluate((e) => e.scrollIntoView({ block: "center" }));
    await rows(page).hover();
    const h = await box(page.getByTestId("row-drag"));
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + 10, h.y + h.height / 2 + 14, { steps: 4 });
    const mid = await box(card(page, "mid"));
    await page.mouse.move(mid.x + mid.width / 2, mid.y + mid.height - 6, { steps: 14 });
    await expect(page.getByTestId("drop-mark")).toHaveAttribute("data-mark", "after:mid");
    await shot(page, "7s1-drag.png");
    await page.mouse.up();
    expect(await order(page)).toEqual(["top", "mid", "a", "b", "b2", "end"]);
    await expect(rows(page)).toHaveAttribute("data-ratio", "1-2");

    // over a column of its own row or onto the edge of a block: no place that breaks a rule, the row stays
    // the menu of a block in the row: whole row up, then down
    await menu(page, "b", "Đưa cả hàng lên");
    expect(await order(page)).toEqual(["top", "a", "b", "b2", "mid", "end"]);
    await menu(page, "a", "Đưa cả hàng xuống");
    expect(await order(page)).toEqual(["top", "mid", "a", "b", "b2", "end"]);
    // the menu of the row: up, copy, delete
    await rows(page).hover();
    await page.getByTestId("row-more").click();
    await page.getByTestId("row-menu-up").click();
    expect(await order(page)).toEqual(["top", "a", "b", "b2", "mid", "end"]);
    await expect(page.getByRole("menu")).toHaveCount(0); // the menu is closed before the next one opens (two menus in the page = two "Xoá cả hàng")
    await rows(page).hover();
    await page.getByTestId("row-more").click();
    await page.getByTestId("row-menu-clone").click();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await rows(page).last().hover();
    await page.getByTestId("row-more").last().click();
    await page.getByTestId("row-menu-delete").click();
    await expect(rows(page)).toHaveCount(1);
    expect(await order(page)).toEqual(["top", "a", "b", "b2", "mid", "end"]);
    await saved(page);
  });
});

test.describe("7S-1 kéo gần mép", () => {
  const many = () => [q("top", "Câu đầu"), row("r", [[q("a", "Công ty")], [q("b", "Địa chỉ liên hệ")]]), ...Array.from({ length: 9 }, (_, i) => q(`m${i + 1}`, `Câu ${i + 1}`))];
  /** What the mark says, and what is under the pointer: the mark must be at the block under the pointer and the block must land there. */
  const state = (page: Page, x: number, y: number) => page.evaluate(([px, py]) => {
    const m = document.querySelector('[data-testid="drop-mark"]');
    const under = document.elementsFromPoint(px!, py!).map((e) => e.closest<HTMLElement>("[data-item]")).find((e) => e && e.dataset.kind !== "row") ?? null;
    const r = m?.getBoundingClientRect();
    const u = under?.getBoundingClientRect();
    return { key: m?.getAttribute("data-mark") ?? null, markY: r ? r.top + r.height / 2 : null, under: under?.dataset.item ?? null, top: u?.top ?? null, bottom: u?.bottom ?? null };
  }, [x, y]);
  const keys = async (page: Page, x: number, y: number, n = 8) => { const out: (string | null)[] = []; for (let i = 0; i < n; i++) { out.push((await state(page, x, y)).key); await page.waitForTimeout(60); } return out; };

  for (const what of ["khối", "cả hàng"]) {
    test(`1280x800: kéo ${what} tới gần mép dưới, trang cuộn, thả: dấu chỉ đúng chỗ con trỏ và ${what} nằm đúng chỗ dấu`, async () => {
      test.setTimeout(120_000);
      const page = mgr.page;
      await page.setViewportSize({ width: 1280, height: 800 });
      const f = await makeForm(`Kéo mép ${what}`, many());
      await page.goto(`/form/${f.id}`);
      await expect(card(page, "m9")).toBeAttached();
      const id = what === "khối" ? "top" : "r";
      const handle = what === "khối" ? card(page, "top").getByTestId("block-drag") : page.getByTestId("row-drag");
      await (what === "khối" ? card(page, "top") : rows(page)).hover();
      const h = await box(handle);
      await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      await page.mouse.down();
      // the middle of the screen: the mark does not shake while the pointer is still, nor for a few pixels of movement
      const midY = what === "khối" ? 500 : 340; // a row over its own place has no mark
      await page.mouse.move(640, midY, { steps: 12 });
      await expect(page.getByTestId("drop-mark")).toBeVisible();
      const still = await keys(page, 640, midY);
      expect(new Set(still).size).toBe(1);
      const seen = new Set<string | null>();
      for (let d = 0; d < 6; d++) { await page.mouse.move(640, midY + d); seen.add((await state(page, 640, midY + d)).key); }
      expect(seen.size).toBeLessThanOrEqual(2);
      // near the bottom edge: the page scrolls while the pointer stays; at every moment the mark is at the block under the pointer
      await page.mouse.move(640, 770, { steps: 10 });
      const y0 = await page.evaluate(() => [...document.querySelectorAll("*")].map((e) => e.scrollTop).reduce((a, b) => a + b, 0));
      for (let i = 0; i < 12; i++) {
        await page.waitForTimeout(120);
        const s = await state(page, 640, 770);
        if (s.key && s.under && s.top !== null && s.bottom !== null) {
          expect(s.key, JSON.stringify(s)).toMatch(new RegExp(`^(before|after):`));
          expect(Math.abs(s.markY! - 770) <= (s.bottom - s.top) / 2 + 40, JSON.stringify(s)).toBe(true);
        }
      }
      const y1 = await page.evaluate(() => [...document.querySelectorAll("*")].map((e) => e.scrollTop).reduce((a, b) => a + b, 0));
      expect(y1).toBeGreaterThan(y0);
      // it has scrolled to the end and stays: still pointer, still mark
      await page.waitForTimeout(600);
      const rest = await keys(page, 640, 770);
      expect(new Set(rest).size).toBe(1);
      const s = await state(page, 640, 770);
      expect(s.key).not.toBeNull();
      await shot(page, `7s1-drag-edge-${what === "khối" ? "block" : "row"}.png`);
      const [kind, near] = s.key!.split(":") as ["before" | "after", string];
      await page.mouse.up();
      const o = await order(page);
      const ids = what === "khối" ? [id] : ["a", "b"];
      const at = o.indexOf(ids[0]!);
      const n = o.indexOf(near);
      expect(at, o.join()).toBeGreaterThanOrEqual(0);
      if (kind === "before") expect(o[at + ids.length] ?? "", o.join()).toBe(near);
      else expect(n + 1, o.join()).toBe(at);
    });
  }
});

test.describe("7S-1 trang điền", () => {
  const KINDS = [{ id: "oa", label: "Doanh nghiệp" }, { id: "ob", label: "Cá nhân" }];
  const blocks = () => [
    { id: "h", type: "heading", text: "Thông tin liên hệ" },
    row("r1", [[q("name", "Họ tên", { required: true })], [q("mail", "Email", { input: "email", required: true })]], { ratio: "1-2" }),
    row("r2", [
      [{ id: "kind", type: "question", input: "single_select", label: "Loại khách", options: KINDS }],
      [q("corp", "Tên công ty", { required: true, show_if: { field: "kind", op: "eq", value: "oa" } })],
      [q("note", "Ghi chú", { input: "long_text" })],
    ]),
    q("last", "Câu cuối"),
  ];

  test("hàng xếp theo tỉ lệ, khối ẩn thì cột còn lại giãn ra, Tab theo thứ tự đọc, 375px một cột, chữ dài không tràn, nộp được", async () => {
    test.setTimeout(180_000);
    const page = usr.page;
    const f = await makeForm("Hàng cột điền", blocks(), { publish: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/f/${f.code}`);
    await expect(page.getByTestId("form-renderer")).toBeVisible();
    const r1 = page.locator('[data-row="r1"]');
    await expect(r1.locator("[data-column]")).toHaveCount(2);
    const n = await box(page.locator('[data-question="name"]'));
    const m = await box(page.locator('[data-question="mail"]'));
    expect(Math.abs(n.y - m.y)).toBeLessThan(1.5);
    expect(m.x).toBeGreaterThan(n.x + n.width - 1);
    expect(m.width / n.width).toBeGreaterThan(1.6);
    // r2: "Tên công ty" is hidden, so two columns share the row; choosing the kind brings the third
    const r2 = page.locator('[data-row="r2"]');
    await expect(r2.locator("[data-column]")).toHaveCount(2);
    const k0 = await box(page.locator('[data-question="kind"]'));
    const t0 = await box(page.locator('[data-question="note"]'));
    expect(Math.abs(k0.width - t0.width)).toBeLessThan(2);
    await page.getByRole("radio", { name: "Doanh nghiệp" }).check();
    await expect(r2.locator("[data-column]")).toHaveCount(3);
    const k1 = await box(page.locator('[data-question="kind"]'));
    expect(k1.width).toBeLessThan(k0.width - 40);
    // Tab follows the reading order: the name, then the email
    await page.getByLabel("Họ tên").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Email")).toBeFocused();
    await shot(page, "7s1-fill.png", true);
    // a long title word, a long email and a long choice never push a column out
    await page.getByLabel("Email").fill(`${"khong-co-dau-cach-".repeat(14)}@vi-du.vn`);
    const overflow = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
    expect(overflow.s).toBeLessThanOrEqual(overflow.w);
    const colBox = await box(page.locator('[data-column="r1c2"]'));
    const inBox = await box(page.getByLabel("Email"));
    expect(inBox.x + inBox.width).toBeLessThanOrEqual(colBox.x + colBox.width + 0.5);
    // 375px: one column, left to right as top to bottom
    await page.setViewportSize({ width: 375, height: 812 });
    const n2 = await box(page.locator('[data-question="name"]'));
    const m2 = await box(page.locator('[data-question="mail"]'));
    expect(m2.y).toBeGreaterThan(n2.y + n2.height - 1);
    expect(Math.abs(m2.x - n2.x)).toBeLessThan(1.5);
    expect((await page.evaluate(() => document.documentElement.scrollWidth))).toBeLessThanOrEqual(375);
    await shot(page, "7s1-fill-375.png", true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    // fill and send: a required question hidden by its condition does not block, the answers of the columns are saved
    await page.getByRole("radio", { name: "Cá nhân" }).check();
    await expect(r2.locator("[data-column]")).toHaveCount(2);
    await page.getByLabel("Họ tên").fill("Nguyễn An");
    await page.getByLabel("Email").fill("an@vi-du.vn");
    await page.getByLabel("Ghi chú").fill("Cần báo giá");
    await page.getByLabel("Câu cuối").fill("Xong");
    await page.getByTestId("form-submit").click();
    await expect(page.getByTestId("fill-notice")).toBeVisible();
    await mgr.page.goto(`/form/${f.id}`);
    await mgr.page.getByRole("tab", { name: /Phản hồi/ }).click();
    await expect(mgr.page.getByTestId("response-count")).toContainText("1");
  });

  test("chữ dài nhất trong hàng ba cột; bài kiểm tra có hàng: Xem lại và Tuỳ chọn cùng dòng tiêu đề", async () => {
    test.setTimeout(180_000);
    const page = usr.page;
    const LONG = "Nguyen-Van-Rat-Dai-Khong-Co-Dau-Cach-".repeat(5);
    const opts = [{ id: "a1", label: LONG }, { id: "a2", label: "Lựa chọn thứ hai khá dài, có nhiều từ để xuống dòng trong một cột hẹp" }];
    const f = await makeForm("Hàng cột chữ dài", [
      row("r", [
        [q("t1", LONG, { description: LONG }), q("e1", "Email", { input: "email" })],
        [{ id: "s1", type: "question", input: "single_select", label: "Một lựa chọn rất dài trong cột hẹp", options: opts }],
        [{ id: "m1", type: "question", input: "multi_select", label: "Nhiều lựa chọn", options: opts }, { id: "tx", type: "text", text: LONG }],
      ]),
    ], { publish: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/f/${f.code}`);
    await page.getByLabel("Email").fill(`${"a".repeat(120)}@vi-du.vn`);
    const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, w: window.innerWidth }));
    expect(o.s).toBeLessThanOrEqual(o.w);
    for (const id of ["t1", "s1", "m1"]) {
      const b = await box(page.locator(`[data-question="${id}"]`));
      const col = await box(page.locator(`[data-question="${id}"]`).locator("xpath=ancestor::*[@data-column][1]"));
      expect(b.x + b.width).toBeLessThanOrEqual(col.x + col.width + 0.5);
    }
    await shot(page, "7s1-long.png", true);

    const quiz = await makeForm("Hàng cột kiểm tra", [
      { id: "h", type: "heading", text: "Phần 1" },
      row("r", [
        [{ id: "s1", type: "question", input: "single_select", label: "Thủ đô của Việt Nam", required: true, options: [{ id: "x1", label: "Hà Nội" }, { id: "x2", label: "Huế" }], answer: "x1", points: 5 }],
        [{ id: "s2", type: "question", input: "single_select", label: "Con sông dài nhất", options: [{ id: "y1", label: "Sông Hồng" }, { id: "y2", label: "Sông Mê Kông" }], answer: "y2", points: 5 }],
      ]),
    ], { publish: true, quiz: { enabled: true, scale: "100", max_attempts: 2, show: "score" } });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`/f/${quiz.code}`);
    await expect(page.getByTestId("quiz-side")).toBeVisible();
    await expect(page.locator('[data-row="r"] [data-column]')).toHaveCount(2);
    // "Xem lại" and "Bắt buộc" sit on the line of the title, not on a line of their own
    const title = await box(page.locator('[data-question="s1"] label').first());
    const flag = await box(page.getByTestId("flag-s1"));
    expect(Math.abs(flag.y + flag.height / 2 - (title.y + title.height / 2))).toBeLessThan(title.height);
    expect(flag.x).toBeGreaterThan(title.x + title.width / 2);
    const card1 = await box(page.locator('[data-question="s1"]'));
    expect(title.y - card1.y).toBeLessThan(28);
    await shot(page, "7s1-quiz.png", true);
    await page.getByRole("radio", { name: "Hà Nội" }).check();
    await page.getByRole("radio", { name: "Sông Mê Kông" }).check();
    await page.getByTestId("form-submit-side").click();
    await expect(page.getByTestId("fill-notice")).toBeVisible();
  });
});
