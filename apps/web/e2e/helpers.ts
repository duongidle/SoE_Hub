import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { expect, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";

const run = promisify(execFile);

/**
 * The left bar of Datahub and Quản lý Deal (V1-D): a table or a dashboard is a link in it (aria-current for the open one), not a tab.
 * A collapsed strip (a phone, or the person's choice) is opened first. The result is the bar itself.
 */
export async function sideNav(page: Page): Promise<Locator> {
  const bar = page.getByRole("complementary", { name: "Bảng và dashboard" });
  await bar.waitFor();
  const expand = page.getByTestId("side-expand");
  if (await expand.isVisible()) await expand.click();
  return bar;
}
/** A table or dashboard link of the left bar (a name matches as a part of the text, as the old tabs did). */
export async function sideLink(page: Page, name: string | RegExp, opts: { exact?: boolean } = {}): Promise<Locator> {
  // The Deals dashboard tab is also named "Deals" (testid deal-dashboard-tab): a table link is the one that is not that tab.
  return (await sideNav(page)).getByRole("link", { name, exact: opts.exact }).and(page.locator(':not([data-testid="deal-dashboard-tab"])'));
}
/** Same link without waiting or expanding (for a check once the bar is open). */
export function sideLinkNow(page: Page, name: string | RegExp, opts: { exact?: boolean } = {}): Locator {
  return page.getByRole("complementary", { name: "Bảng và dashboard" }).getByRole("link", { name, exact: opts.exact }).and(page.locator(':not([data-testid="deal-dashboard-tab"])'));
}

/**
 * The number of rows the table shows (V1-D: it moved to the foot of the table). While a view, a filter or a search narrows the table the foot says "607 / 5.339 dòng":
 * the first number is what the old line said, so it is matched whatever follows. `n` is written as the page writes it ("10.000").
 */
export function rowCount(page: Page, n: string): Locator {
  const digits = n.replace(/\./g, "\\.");
  return page.getByTestId("row-count").filter({ hasText: new RegExp(`^${digits}( / [\\d.]+)? dòng$`) });
}

/** Opens the "..." menu of the table toolbar (import, export, duplicates, trash, columns) and returns the menu. The "..." of the top bar (page-more) is another button with the same name. */
export async function openMore(page: Page): Promise<Locator> {
  await page.locator('button[aria-label="Thêm thao tác"]:not([data-testid="page-more"])').click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}
/** Runs an action of the "..." menu of the table toolbar. */
export async function moreAction(page: Page, name: string): Promise<void> {
  const menu = await openMore(page);
  await menu.getByRole("menuitem", { name, exact: true }).click();
}
/** Runs an action of the "•••" menu of the dashboard strip (the name may be followed by a count, so it matches the start). */
export async function dashboardMore(page: Page, name: string): Promise<void> {
  await page.locator('button[aria-label="Thêm thao tác của dashboard"]').click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: new RegExp("^" + name) }).click();
}
/** The names of the actions in the "..." menu (the menu is closed again). */
export async function moreActions(page: Page): Promise<string[]> {
  const menu = await openMore(page);
  const names = (await menu.getByRole("menuitem").allInnerTexts()).map((t) => t.trim());
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  return names;
}
/** The action is (or is not) in the "..." menu of the table toolbar. */
export async function expectMore(page: Page, name: string, present: boolean): Promise<void> {
  const menu = await openMore(page);
  await expect(menu.getByRole("menuitem", { name, exact: true })).toHaveCount(present ? 1 : 0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
}

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 375, height: 812 },
} as const;
export type ProjectName = keyof typeof VIEWPORTS;

export const WEB = process.env.E2E_WEB_URL ?? "http://localhost:5273";
export const API = process.env.E2E_API_URL ?? "http://localhost:3100";
const SHOTS = path.join(process.cwd(), "e2e", "screenshots");

/**
 * Picks an option of the system dropdown (`Select`): opens it from its trigger button, clicks the option, waits for the list to close.
 * A plain string is matched as the option's value, then as its label; `{ label }` is the exact label.
 */
export async function chooseOption(trigger: Locator, option: string | { label: string } | { index: number }): Promise<void> {
  const list = await openSelect(trigger);
  const byValue = typeof option === "string" ? list.locator(`[role="option"][data-value="${option.replace(/"/g, '\\"')}"]`) : null;
  if (typeof option === "object" && "index" in option) {
    await list.getByRole("option").nth(option.index).click();
    await expect(list).toBeHidden();
    return;
  }
  const pick = byValue && (await byValue.count()) > 0 ? byValue.first() : list.getByRole("option", { name: typeof option === "string" ? option : (option as { label: string }).label, exact: true }).first();
  await pick.click();
  await expect(list).toBeHidden();
}

/**
 * Opens a `Select` and returns its list (role listbox). Close it with `closeSelect(list)`. While the list is open the page behind
 * it is aria-hidden (the dropdown is modal), so role-based locators of the trigger stop matching: the trigger is held by handle.
 */
/** The "Lọc" panel of a dashboard in the tab row (12H-52): opens it when it is closed. Close it with Escape. */
export async function openFilters(page: Page): Promise<void> {
  const btn = page.getByTestId("filter-open");
  if ((await btn.getAttribute("aria-expanded")) !== "true") await btn.click();
  await expect(page.getByTestId("filter-field")).toBeVisible();
}

export async function openSelect(trigger: Locator): Promise<Locator> {
  // The trigger can be replaced by a re-render (data arrived) between finding it and the click: the handle is then detached, so find it again.
  let handle = await trigger.elementHandle();
  for (let attempt = 1; ; attempt++) {
    if (!handle) throw new Error("openSelect: trigger not found");
    try {
      await handle.click();
      break;
    } catch (e) {
      if (attempt >= 3 || !/not attached to the DOM/.test(String(e))) throw e;
      handle = await trigger.elementHandle();
    }
  }
  await expect.poll(() => handle!.getAttribute("aria-expanded")).toBe("true");
  const id = await handle!.getAttribute("aria-controls");
  const list = trigger.page().locator(`[id="${id}"]`);
  await expect(list).toBeVisible();
  return list;
}

export async function closeSelect(list: Locator): Promise<void> {
  await list.page().keyboard.press("Escape");
  await expect(list).toBeHidden();
}

/** The value of a `Select` (what a select's toHaveValue read). */
export async function expectSelectValue(trigger: Locator, value: string | RegExp): Promise<void> {
  await expect(trigger).toHaveAttribute("data-value", value);
}

/** One signed-in (or anonymous) browser of one person. Collects console errors and failed network requests. */
export class Session {
  problems: string[] = [];
  private allowed: { status: number; url: RegExp }[] = [{ status: 401, url: /\/api\/v1\/auth\/me$/ }];

  private constructor(
    readonly context: BrowserContext,
    readonly page: Page,
    readonly project: ProjectName,
    readonly name: string,
  ) {
    page.on("dialog", (d) => void d.accept());
    page.on("pageerror", (e) => this.problems.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      // HTTP failures are judged through the response listener below (so expected 401/403 can be allowed).
      if (m.type() === "error" && !/Failed to load resource/.test(m.text())) this.problems.push(`console.error: ${m.text()}`);
    });
    page.on("requestfailed", (r) => {
      // The live-update stream, and any GET still running when the page navigates, are cancelled by the browser itself.
      if (/\/api\/v1\/events/.test(r.url()) || (r.method() === "GET" && /ERR_ABORTED/.test(r.failure()?.errorText ?? ""))) return;
      this.problems.push(`request failed: ${r.method()} ${r.url()} ${r.failure()?.errorText ?? ""}`);
    });
    page.on("response", (r) => {
      if (r.status() < 400) return;
      if (this.allowed.some((a) => a.status === r.status() && a.url.test(r.url()))) return;
      this.problems.push(`HTTP ${r.status()}: ${r.request().method()} ${r.url()} (trang: ${page.url().replace(WEB, "")})`);
    });
  }

  static async open(browser: Browser, project: ProjectName, name: string): Promise<Session> {
    const context = await browser.newContext({
      baseURL: WEB,
      viewport: VIEWPORTS[project],
      isMobile: project === "phone",
      hasTouch: project === "phone",
      deviceScaleFactor: project === "phone" ? 2 : 1,
    });
    return new Session(context, await context.newPage(), project, name);
  }

  /** Allow an expected HTTP error (for example a 401 for a wrong password) in this session. */
  allow(status: number, url: RegExp): this {
    this.allowed.push({ status, url });
    return this;
  }

  /** Fails when the session saw an unexpected console error or a failed/4xx/5xx request since the last check. */
  check(): void {
    const found = this.problems;
    this.problems = [];
    expect(found, `Lỗi console/network ở phiên "${this.name}"`).toEqual([]);
  }

  /** The page itself must never scroll sideways (wide tables scroll inside their own box). */
  async expectNoHorizontalOverflow(): Promise<void> {
    const o = await this.page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
    expect(o.scroll, `Trang tràn ngang: scrollWidth ${o.scroll} > ${o.width} (${this.page.url()})`).toBeLessThanOrEqual(o.width);
  }

  async shot(label: string): Promise<void> {
    if (!label.startsWith("FAILED")) await this.expectNoHorizontalOverflow();
    await this.page.screenshot({ path: path.join(SHOTS, `${this.project}-${label}.png`), fullPage: true });
  }

  async close(): Promise<void> {
    await this.context.close();
  }

  private get burger() {
    return this.page.getByRole("button", { name: "Mở menu" });
  }

  private async menuNav() {
    // An open phone menu is a modal: it hides the rest of the page from the role tree, so the burger button is not "visible" while the menu stays open (hasMenu only looks).
    const phone = this.page.getByRole("navigation", { name: "Menu điện thoại" });
    if (await phone.isVisible()) return phone;
    if (await this.burger.isVisible()) {
      if ((await this.burger.getAttribute("aria-expanded")) !== "true") await this.burger.click();
      return this.page.getByRole("navigation", { name: "Menu điện thoại" });
    }
    return this.page.getByRole("navigation", { name: "Menu chính" });
  }

  /** Admin pages left the sidebar (12A-1): they are links on the "Cài đặt" page, reached from the sidebar's "Cài đặt". */
  private static SETTINGS_ONLY = ["Sơ đồ tổ chức", "Cấp dữ liệu Guest", "Duyệt kết nối AI", "Tài khoản hệ thống", "Nhật ký", "Chuyển giao", "Giới hạn Datahub", "Cài đặt hệ thống", "Mẫu Quản lý Deal"];

  async menuLink(label: string) {
    if (Session.SETTINGS_ONLY.includes(label)) {
      await (await this.menuNav()).getByRole("link", { name: "Cài đặt", exact: true }).click();
      const side = this.page.getByRole("navigation", { name: "Menu cài đặt" });
      await expect(side).toBeVisible();
      return side.getByRole("link", { name: label, exact: true });
    }
    return (await this.menuNav()).getByRole("link", { name: label, exact: true });
  }

  async clickMenu(label: string): Promise<void> {
    await (await this.menuLink(label)).click();
  }

  async hasMenu(label: string): Promise<boolean> {
    return (await (await this.menuLink(label)).count()) > 0;
  }

  async bellCount(): Promise<number> {
    const l = this.page.getByTestId("bell-count");
    return (await l.count()) ? Number(await l.textContent()) : 0;
  }

  async login(email: string, password: string, next?: string): Promise<void> {
    await this.page.goto(next ? `/dang-nhap?next=${encodeURIComponent(next)}` : "/dang-nhap");
    await this.page.getByLabel("Email").fill(email);
    await this.page.getByLabel("Mật khẩu").fill(password);
    await this.page.getByRole("button", { name: "Đăng nhập" }).click();
    // Leave the login page (or show its error) before the next step: a goto right after the click aborts the POST and the session is never made.
    await Promise.race([
      this.page.waitForURL((u) => !u.pathname.startsWith("/dang-nhap"), { timeout: 15_000 }),
      this.page.getByRole("alert").first().waitFor({ timeout: 15_000 }),
    ]).catch(() => undefined);
  }

  async logout(): Promise<void> {
    await this.page.getByRole("button", { name: "Đăng xuất" }).click();
    await expect(this.page).toHaveURL(/\/dang-nhap/);
  }

  /** Step 1 of registration or password reset: ask for a code. */
  async requestCode(purpose: "activate" | "reset", email: string): Promise<void> {
    await this.page.goto(purpose === "activate" ? "/dang-ky" : "/quen-mat-khau");
    await this.page.getByLabel("Email công ty").fill(email);
    await this.page.getByRole("button", { name: "Xin mã" }).click();
    await expect(this.page.getByText("Đã gửi yêu cầu.")).toBeVisible();
  }

  /** Step 2: enter the code and the new password (the page is already on the code step after requestCode). */
  async submitCode(purpose: "activate" | "reset", code: string, password: string): Promise<void> {
    await this.page.getByLabel("Mã 6 số").fill(code);
    await this.page.getByLabel(purpose === "activate" ? "Đặt mật khẩu" : "Mật khẩu mới").fill(password);
    await this.page.getByLabel("Nhập lại mật khẩu").fill(password);
    await this.page.getByRole("button", { name: purpose === "activate" ? "Kích hoạt và đăng nhập" : "Đặt lại mật khẩu" }).click();
    await expect(this.page.getByRole("button", { name: "Đăng xuất" })).toBeVisible();
  }

  private seenCodes = new Set<string>();

  /**
   * Opens the inbox and returns the newest code in a notification that mentions `email`, never one this session
   * already returned (a new request may take a moment to arrive; the page is reloaded until it does).
   */
  async readCode(email: string): Promise<string> {
    let found = "";
    await expect
      .poll(
        async () => {
          await this.page.goto("/thong-bao");
          await this.page.getByTestId("tab-all").click(); // V1-E: the page opens on "Cần xử lý"; a code is information, it sits under "Tất cả"
          const card = this.page.getByTestId("notification-item").filter({ hasText: email }).filter({ has: this.page.locator(".font-mono") }).first();
          // The list loads after the page does: wait for the card instead of looking once.
          await card.waitFor({ timeout: 4000 }).catch(() => undefined);
          if (!(await card.isVisible())) return "";
          found = ((await card.locator(".font-mono").first().textContent()) ?? "").trim();
          return this.seenCodes.has(found) ? "" : found;
        },
        { message: `Mã của ${email} chưa về hộp thông báo`, timeout: 20_000, intervals: [500, 1000, 2000] },
      )
      .toMatch(/^\d{6}$/);
    this.seenCodes.add(found);
    return found;
  }

  /** A button the page puts in the top bar: under 640px it sits behind the "•••" button ("Thao tác của trang"). */
  async pageAction(name: string) {
    const btn = this.page.getByRole("button", { name, exact: true });
    const more = this.page.getByRole("button", { name: "Thao tác của trang" });
    await expect(btn.or(more)).toBeVisible();
    if (!(await btn.isVisible())) await more.click();
    return btn;
  }

  /** Org chart form: adds one person (Sơ đồ tổ chức). */
  async addMember(m: { email: string; name: string; role: "Manager" | "Leader" | "User"; manager?: string; leader?: string }): Promise<void> {
    await this.page.goto("/to-chuc");
    // The page opens on the tree (V1-G); the new person is checked in the list.
    await this.page.getByRole("tab", { name: "Danh sách" }).click();
    // Under 640px the page actions fold into the "•••" button of the top bar.
    await (await this.pageAction("Thêm người")).click();
    const d = this.page.getByRole("dialog", { name: "Thêm người vào sơ đồ tổ chức" });
    const USER_LABEL = "Nhân viên"; // ROLE_LABELS.user (V1-A)
    await d.getByLabel("Email").fill(m.email);
    await d.getByLabel("Họ tên").fill(m.name);
    if (m.role !== "User") {
      await d.getByRole("checkbox", { name: m.role, exact: true }).check();
      await d.getByRole("checkbox", { name: USER_LABEL, exact: true }).uncheck();
    }
    if (m.manager) await chooseOption(d.getByLabel("Thuộc cây của Manager"), { label: m.manager });
    if (m.leader) await chooseOption(d.getByLabel("Cấp trên trực tiếp"), { label: m.leader });
    await d.getByRole("button", { name: "Lưu" }).click();
    await expect(d).toBeHidden();
    await expect(this.page.getByRole("row", { name: new RegExp(m.email) })).toBeVisible();
  }
}

/** The CLI command of the design (module1 6.6), run against the e2e database. Returns the activation code. */
export async function cliAdminCreate(email: string, name: string): Promise<string> {
  const { stdout } = await run("pnpm", ["cli", "admin:create", "--email", email, "--name", name], { cwd: path.join(process.cwd(), "../.."), env: process.env });
  const m = /Mã kích hoạt: (\d{6})/.exec(stdout);
  if (!m) throw new Error(`Không đọc được mã từ lệnh admin:create:\n${stdout}`);
  return m[1]!;
}
