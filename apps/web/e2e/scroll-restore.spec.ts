import { expect, test, type Page } from "@playwright/test";
import { API, Session, type ProjectName } from "./helpers";
import { createAdmin } from "./seed";
import path from "node:path";

/** Scroll position: a new page opens at the top (nothing carried from the page left); Back returns to where that page was. Desktop only. */
let p: ProjectName;
let s: Session;
const PASSWORD = () => `Kiem-thu-scroll-${p}-5521`;
const email = () => `${p}.scrollrestore@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
// The left bar of Knowledge and AI Hub: same DOM path on both pages (the router's name for a box); a pseudo-element makes it tall enough on an empty database.
const BOX = "main#noi-dung aside";

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Chỉ chạy ở desktop");
  await createAdmin(API, email(), `Scroll ${p}`, PASSWORD(), ROOT);
  s = await Session.open(browser, p, "a");
  await s.login(email(), PASSWORD());
});
test.afterAll(async () => { await s?.close(); });

const top = (page: Page) => page.evaluate((q) => document.querySelector(q)?.scrollTop ?? -1, BOX);

test("scroll: a page opened from a link starts at the top; Back returns to the saved place", async () => {
  const page = s.page;
  await page.goto("/knowledge");
  await page.addStyleTag({ content: 'main#noi-dung aside::after{content:"";display:block;flex:none;height:3000px}' });
  await expect(page.locator(BOX).first()).toBeVisible();
  await page.evaluate((q) => { document.querySelector(q)!.scrollTop = 400; }, BOX);
  await expect.poll(() => top(page)).toBe(400);
  // (a) AI Hub's bar is at the same path: it must not take Knowledge's position.
  await page.getByRole("link", { name: "AI Hub" }).first().click();
  await expect(page).toHaveURL(/\/ai-hub/);
  await expect(page.locator(BOX).first()).toBeVisible();
  await page.waitForTimeout(300);
  expect(await top(page)).toBe(0);
  // (b) Knowledge, scroll, away, Back.
  await page.getByRole("link", { name: "Knowledge" }).first().click();
  await expect(page).toHaveURL(/\/knowledge/);
  await expect(page.locator(BOX).first()).toBeVisible();
  await page.evaluate((q) => { document.querySelector(q)!.scrollTop = 500; }, BOX);
  await expect.poll(() => top(page)).toBe(500);
  await page.getByRole("link", { name: "Tổng quan" }).first().click();
  await expect(page).toHaveURL(/\/$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/knowledge/);
  await expect.poll(() => top(page)).toBe(500);
});
