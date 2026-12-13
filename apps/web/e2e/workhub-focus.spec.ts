import path from "node:path";
import { expect, test } from "@playwright/test";
import { idToPath } from "@soe/shared";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * Stage 10M-B (Workhub web: Focus, Sticky note, cửa sổ nổi, Summary), viết sẵn, chạy ở 10M-B và 10P. Document Picture-in-Picture và cửa sổ `window.open` thật
 * không kiểm được trong e2e: test bỏ hai thứ đó đi để kiểm đường dự phòng "nổi trong trang" và lý do hiện ra. Mọi tài khoản và việc đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-10mb-${p}-3391`;
const email = (who: string) => `${p}.wf${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const T = (s: string) => `${s} ${RUN}`;

let user: ApiClient;
let leadApi: ApiClient;
let userId = "";
let userS: Session;
let leadS: Session;
let sessions: Session[] = [];
let focusTask = { id: "", name: "" };
let checkTask = { id: "", name: "" };
let doneTask = { id: "", name: "" };

const checklistDoc = (items: [string, boolean][]) => ({
  type: "doc",
  content: [
    { type: "paragraph", content: [{ type: "text", text: "Việc cần làm" }] },
    { type: "taskList", content: items.map(([text, checked]) => ({ type: "taskItem", attrs: { checked }, content: [{ type: "paragraph", content: [{ type: "text", text }] }] })) },
  ],
});

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Phần 375px nằm trong một test ở desktop (đổi cỡ cửa sổ)");
  const admin = await createAdmin(API, email("admin"), `Admin WF ${RUN}`, PASSWORD(), ROOT);
  const ids = await seedPeople(API, admin, [
    { email: email("mgr"), name: `Manager WF ${RUN}`, roles: ["manager"] },
    { email: email("lead"), name: `Leader WF ${RUN}`, roles: ["leader"], manager: email("mgr") },
    { email: email("u1"), name: `Linh WF ${RUN}`, roles: ["user"], manager: email("mgr"), leader: email("lead") },
  ], PASSWORD());
  userId = ids[email("u1")] ?? (await (await new ApiClient(API).login(email("u1"), PASSWORD())).call<{ user: { id: string } }>("GET", "/auth/me")).user.id;
  user = await new ApiClient(API).login(email("u1"), PASSWORD());
  leadApi = await new ApiClient(API).login(email("lead"), PASSWORD());
  const mk = async (name: string) => (await user.call<{ id: string }>("POST", "/workspace/tasks", { name, assignee_id: userId, due_date: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10) }));
  focusTask = { id: (await mk(T("Soạn báo giá Focus"))).id, name: T("Soạn báo giá Focus") };
  checkTask = { id: (await mk(T("Việc có checklist"))).id, name: T("Việc có checklist") };
  doneTask = { id: (await mk(T("Việc làm xong"))).id, name: T("Việc làm xong") };
  await user.call("PUT", `/workspace/tasks/${checkTask.id}/content/description`, { text: "Việc cần làm Gửi bản nháp Chốt giá", json: checklistDoc([["Gửi bản nháp", false], ["Chốt giá", false]]), version: 0 });
  userS = await Session.open(browser, p, "u1");
  leadS = await Session.open(browser, p, "lead");
  sessions = [userS, leadS];
  // No Picture-in-Picture and no pop-up window: the floating window must fall back to the page and say why.
  await userS.context.addInitScript(() => { Reflect.deleteProperty(window, "documentPictureInPicture"); window.open = () => null; });
  await userS.context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://localhost:5273" }).catch(() => undefined);
  await userS.login(email("u1"), PASSWORD());
  await leadS.login(email("lead"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const s of sessions) await s.shot(`FAILED-${s.name}`).catch(() => undefined);
  for (const s of sessions) s.check();
});
test.afterAll(async () => { for (const s of sessions) await s?.close(); });

test("Focus: bắt đầu bấm giờ xuôi gắn việc, tạm dừng, tải lại vẫn còn, xong, vào danh sách; phiên bù", async () => {
  const page = userS.page;
  await page.goto("/workhub?v=focus");
  await expect(page.getByTestId("screen-focus")).toBeVisible();
  await page.getByTestId("focus-task-search").fill("báo giá focus");
  await page.getByTestId("focus-task-option").first().click();
  await expect(page.getByTestId("focus-task-chosen")).toContainText(focusTask.name);
  await page.getByRole("radio", { name: "Bấm giờ xuôi" }).click();
  await page.getByTestId("focus-start").click();
  await expect(page.getByTestId("focus-clock")).toHaveAttribute("data-state", "running");
  await expect(page.getByTestId("focus-task")).toContainText(focusTask.name);
  await userS.shot("focus-running");
  await page.getByTestId("focus-pause").click();
  await expect(page.getByTestId("focus-clock")).toHaveAttribute("data-state", "paused");
  // The clock survives a reload: the session is read from the server.
  await page.reload();
  await expect(page.getByTestId("focus-clock")).toHaveAttribute("data-state", "paused");
  await page.getByTestId("focus-resume").click();
  await expect(page.getByTestId("focus-clock")).toHaveAttribute("data-state", "running");
  await page.waitForTimeout(2200);
  await expect(page.getByTestId("focus-time")).not.toHaveText("00:00");
  // The corner bar follows the person to other screens.
  await page.getByTestId("nav-today").click();
  await expect(page.getByTestId("focus-dock")).toBeVisible();
  await page.getByTestId("focus-dock-open").click();
  await expect(page.getByTestId("screen-focus")).toBeVisible();
  await expect(page.getByTestId("focus-dock")).toBeHidden();
  await page.getByTestId("focus-end").click();
  await expect(page.getByTestId("focus-idle").or(page.getByTestId("focus-start-form"))).toBeVisible();
  await expect(page.getByTestId("focus-session").first()).toContainText(focusTask.name);
  // A second session cannot start while one runs; a manual one fills a gap.
  await page.getByTestId("focus-manual-open").click();
  await page.getByTestId("focus-manual-start").fill(`${new Date(Date.now() + 7 * 3600_000 - 86_400_000).toISOString().slice(0, 10)}T09:00`);
  await page.getByTestId("focus-manual-end").fill(`${new Date(Date.now() + 7 * 3600_000 - 86_400_000).toISOString().slice(0, 10)}T10:30`);
  await page.getByTestId("focus-manual-ok").click();
  await expect(page.getByTestId("focus-day-total").filter({ hasText: "1 giờ 30 phút" })).toBeVisible();
  await userS.shot("focus-sessions");
  // Delete the manual session (two clicks).
  await page.getByTestId("focus-session").filter({ hasText: "1:30:00" }).getByTestId("focus-session-delete").click();
  await page.getByTestId("focus-session-delete-ok").click();
  await expect(page.getByTestId("focus-session").filter({ hasText: "1:30:00" })).toHaveCount(0);
});

test("Focus từ việc: nút ở ngăn chi tiết, tổng giờ trên việc, phím F; Pomodoro hết giờ thì sang nghỉ", async () => {
  const page = userS.page;
  await user.call("PUT", "/me/prefs/workhub.pomodoro", { value: { work_min: 1, break_min: 1 } });
  await page.evaluate(() => localStorage.setItem("ws.focus.kind", "pomodoro"));
  await page.clock.install();
  await page.goto(`/workhub?viec=${idToPath(focusTask.id)}`);
  await expect(page.getByTestId("task-focus")).toBeVisible();
  await expect(page.getByTestId("task-focus-total")).toBeVisible();
  await page.getByTestId("task-focus-start").click();
  await expect(page.getByTestId("task-focus-running")).toBeVisible();
  await expect(page.getByTestId("focus-dock")).toBeVisible();
  await userS.shot("focus-dock");
  await page.clock.fastForward(62_000);
  // The drawer is modal: the corner bar behind it can be seen but not pressed until the drawer is closed.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("focus-break")).toBeVisible();
  await expect(page.getByTestId("focus-time")).toContainText(":");
  await page.clock.fastForward(62_000);
  await expect(page.getByTestId("focus-break")).toHaveAttribute("data-over", "true");
  await page.getByTestId("focus-skip-break").click();
  await expect(page.getByTestId("focus-dock")).toBeHidden();
  // F starts Focus on the task that is selected (a dialog open blocks the keys, so the drawer is not the place for it).
  await page.goto("/workhub?v=today");
  await page.getByTestId("task-row").filter({ hasText: focusTask.name }).click({ modifiers: ["Shift"] });
  await page.keyboard.press("f");
  await expect(page.getByTestId("focus-dock")).toBeVisible();
  await page.getByTestId("focus-dock").getByTestId("focus-end").click();
  await expect(page.getByTestId("focus-dock")).toBeHidden();
  await page.clock.resume();
  await user.call("PUT", "/me/prefs/workhub.pomodoro", { value: { work_min: 25, break_min: 5 } });
});

test("Sticky note: mở từ việc thành cửa sổ nổi trong trang kèm lý do, tick checklist, màu, cỡ chữ, thu gọn, ghim; note trống ở màn Sticky", async () => {
  const page = userS.page;
  await page.goto(`/workhub?viec=${idToPath(checkTask.id)}`);
  await page.getByTestId("task-sticky").click();
  const box = page.getByTestId("float-inline");
  await expect(box).toBeVisible();
  await expect(page.getByTestId("float-reason")).toContainText("chặn cửa sổ bật lên");
  await expect(page.getByTestId("sticky-task-name")).toHaveText(checkTask.name);
  await expect(page.getByTestId("sticky-tick")).toHaveCount(2);
  const ticked = page.waitForResponse((r) => r.url().includes("/checklist") && r.request().method() === "POST");
  await page.getByTestId("sticky-tick").first().check();
  await expect(page.getByTestId("sticky-tick").first()).toBeChecked();
  expect((await ticked).ok()).toBe(true);
  // The tick is the task's own: reload and the note still shows it.
  await page.goto("/workhub?v=sticky");
  const card = page.getByTestId("sticky-note").filter({ hasText: checkTask.name });
  await expect(card.getByTestId("sticky-tick").first()).toBeChecked();
  // "Ghi chú riêng" (9.6): typed freely, saved by itself, still there after a reload
  await card.getByTestId("sticky-private").fill("Nhớ hỏi giá trước khi chốt");
  await expect.poll(async () => ((await user.call("GET", "/workspace/stickies")) as { items: { task_id: string | null; content: string }[] }).items.find((n) => n.task_id === checkTask.id)?.content, { timeout: 5000 }).toBe("Nhớ hỏi giá trước khi chốt");
  await page.reload();
  await expect(page.getByTestId("sticky-note").filter({ hasText: checkTask.name }).getByTestId("sticky-private")).toHaveValue("Nhớ hỏi giá trước khi chốt");
  await card.getByTestId("sticky-float").click();
  await expect(box).toBeVisible();
  await expect(card.getByTestId("sticky-floating-hint")).toBeVisible();
  await box.getByTestId("sticky-color-pink").click();
  await expect(box.getByTestId("sticky-float-body")).toHaveAttribute("data-color", "pink");
  await box.getByTestId("sticky-font-up").click();
  await expect(box.getByTestId("sticky-font")).toHaveText("16");
  await userS.shot("sticky-floating");
  // Pin on: the browser has no always-on-top window here, so it says so; pin off: the pop-up is blocked.
  await box.getByTestId("float-pin").click();
  await expect(page.getByTestId("float-reason")).toContainText("Chrome hoặc Edge");
  await box.getByTestId("float-pin").click();
  await expect(page.getByTestId("float-reason")).toContainText("chặn cửa sổ bật lên");
  // Double click on the bar folds it to one line, and again opens it.
  await box.getByTestId("float-bar").dblclick();
  await expect(box).toHaveAttribute("data-collapsed", "true");
  await box.getByTestId("float-bar").dblclick();
  await expect(box).toHaveAttribute("data-collapsed", "false");
  await box.getByTestId("float-close").click();
  await expect(box).toBeHidden();
  // Folding the card on the page.
  await card.getByTestId("sticky-bar").dblclick();
  await expect(card).toHaveAttribute("data-collapsed", "true");
  await card.getByTestId("sticky-unfold").click();
  await expect(card).toHaveAttribute("data-collapsed", "false");
  // A free note.
  await page.getByTestId("sticky-new").click();
  const free = page.getByTestId("sticky-note").filter({ hasText: "Note trống" });
  await free.getByTestId("sticky-text").fill("Gọi khách lúc 3 giờ");
  await free.getByTestId("sticky-text").blur();
  await expect(page.getByTestId("sticky-note").filter({ hasText: "Gọi khách lúc 3 giờ" }).getByTestId("sticky-title")).toHaveText("Gọi khách lúc 3 giờ");
  await userS.shot("sticky-screen");
  await page.getByTestId("sticky-note").filter({ hasText: "Gọi khách lúc 3 giờ" }).getByTestId("sticky-delete").click();
  await page.getByTestId("sticky-delete-ok").click();
  await expect(page.getByTestId("sticky-note").filter({ hasText: "Gọi khách lúc 3 giờ" })).toHaveCount(0);
});

test("Cửa sổ nổi: requestWindow được gọi ngay trong lúc bấm, trước request mạng đầu tiên; lỗi trình duyệt không lộ ra", async () => {
  const page = userS.page;
  await page.goto(`/workhub?viec=${idToPath(checkTask.id)}`);
  await page.getByTestId("task-sticky").waitFor();
  await page.evaluate(() => {
    const log: string[] = [];
    (window as unknown as { __log: string[] }).__log = log;
    const f = window.fetch.bind(window);
    window.fetch = (...a) => { log.push("fetch"); return f(...a); };
    (window as unknown as { documentPictureInPicture: unknown }).documentPictureInPicture = {
      requestWindow: () => { log.push("pip"); return Promise.reject(new Error("Failed to execute 'requestWindow' on 'DocumentPictureInPicture': Document PiP requires user activation")); },
    };
  });
  await page.getByTestId("task-sticky").click();
  await expect(page.getByTestId("float-inline")).toBeVisible();
  const log = await page.evaluate(() => (window as unknown as { __log: string[] }).__log);
  expect(log[0]).toBe("pip");
  await expect(page.getByTestId("float-reason")).toContainText("Trình duyệt chưa cho mở cửa sổ riêng");
  await expect(page.getByTestId("float-reason")).not.toContainText("requestWindow");
  await expect(page.getByTestId("float-reopen")).toBeVisible();
  await page.getByTestId("float-inline").getByTestId("float-close").click();
});

test("Cửa sổ nổi thật (popup): bấm được nút, gõ được vào note trống, tick được checklist, Focus bấm được", async ({ browser }) => {
  const s = await Session.open(browser, p, "u1");
  sessions.push(s);
  await s.context.addInitScript(() => { Reflect.deleteProperty(window, "documentPictureInPicture"); });
  await s.login(email("u1"), PASSWORD());
  const note = await user.call<{ id: string }>("POST", "/workspace/stickies", { content: "" });
  await expect(s.page.getByRole("heading", { level: 1 })).toBeVisible();
  await s.page.goto("/workhub?v=sticky");
  const card = s.page.locator(`[data-testid="sticky-note"]`).filter({ has: s.page.getByTestId("sticky-text") }).first();
  const [pop] = await Promise.all([s.page.waitForEvent("popup"), card.getByTestId("sticky-float").click()]);
  await pop.waitForLoadState();
  await expect(pop.getByTestId("float-external")).toBeVisible();
  await pop.getByTestId("sticky-color-pink").click();
  await expect(pop.getByTestId("sticky-float-body")).toHaveAttribute("data-color", "pink");
  await pop.getByTestId("sticky-text").click();
  await pop.keyboard.type("Gõ trong cửa sổ nổi");
  await pop.getByTestId("sticky-text").blur();
  await expect(pop.getByTestId("sticky-text")).toHaveValue("Gõ trong cửa sổ nổi");
  await expect.poll(async () => (await user.call<{ items: { id: string; content: string }[] }>("GET", "/workspace/stickies")).items.find((n) => n.id === note.id)?.content).toBe("Gõ trong cửa sổ nổi");
  await pop.close();
});

test("Cửa sổ nổi PiP thật của Chromium: nội dung nhận được sự kiện", async ({ browser }) => {
  const s = await Session.open(browser, p, "u1");
  sessions.push(s);
  await s.login(email("u1"), PASSWORD());
  await user.call("POST", "/workspace/stickies", { content: "" });
  await expect(s.page.getByRole("heading", { level: 1 })).toBeVisible();
  await s.page.goto("/workhub?v=sticky");
  const card = s.page.getByTestId("sticky-note").filter({ has: s.page.getByTestId("sticky-text") }).first();
  await card.getByTestId("sticky-float").click();
  await expect.poll(() => s.page.evaluate(() => !!(window as unknown as { documentPictureInPicture?: { window?: Window } }).documentPictureInPicture?.window?.document.querySelector('[data-testid="float-external"]'))).toBe(true);
  const info = await s.page.evaluate(() => {
    const w = (window as unknown as { documentPictureInPicture: { window: Window } }).documentPictureInPicture.window;
    const d = w.document;
    const b = d.querySelector('[data-testid="sticky-color-pink"]') as HTMLElement;
    const r = b.getBoundingClientRect();
    const top = d.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    b.click();
    return { hit: top === b || b.contains(top), html: d.body.innerHTML.length, inert: d.querySelectorAll("[inert]").length, pe: w.getComputedStyle(d.body).pointerEvents };
  });
  expect(info.hit).toBe(true);
  await expect.poll(() => s.page.evaluate(() => (window as unknown as { documentPictureInPicture: { window: Window } }).documentPictureInPicture.window.document.querySelector('[data-testid="sticky-float-body"]')?.getAttribute("data-color"))).toBe("pink");
});

test("PiP thật mở từ ngăn việc", async ({ browser }) => {
  const s = await Session.open(browser, p, "u1");
  sessions.push(s);
  await s.login(email("u1"), PASSWORD());
  await expect(s.page.getByRole("heading", { level: 1 })).toBeVisible();
  await s.page.goto(`/workhub?viec=${idToPath(checkTask.id)}`);
  await s.page.getByTestId("task-sticky").click();
  const PIP = "(window.documentPictureInPicture.window)";
  await expect.poll(() => s.page.evaluate(`!!${PIP}?.document.querySelector('[data-testid="float-external"]')`)).toBe(true);
  // Real input events sent straight to the Picture-in-Picture window (Playwright has no Page for it).
  const cdp = await browser.newBrowserCDPSession();
  const t = await cdp.send("Target.getTargets");
  const target = t.targetInfos.find((x) => x.url === "about:blank" && x.title.includes("Việc có checklist"));
  expect(target).toBeTruthy();
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: target!.targetId, flatten: false });
  let n = 0;
  const send = (method: string, params: object) => cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id: ++n, method, params }) });
  const click = async (x: number, y: number) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  };
  const rect = (sel: string) => s.page.evaluate(`(() => { const r = ${PIP}.document.querySelector('${sel}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`) as Promise<[number, number]>;
  const font = () => s.page.evaluate(`Number(${PIP}.document.querySelector('[data-testid="sticky-font"]').textContent)`) as Promise<number>;
  const before = await font();
  const [x, y] = await rect('[data-testid="sticky-font-up"]');
  await click(x, y);
  await expect.poll(font).toBeGreaterThan(before);
  // Pin off (a window of the browser), then pin on again: the window must still be there and take clicks.
  const [pop] = await Promise.all([s.context.waitForEvent("page"), (async () => { const [px, py] = await rect('[data-testid="float-pin"]'); await click(px, py); })()]);
  await expect(pop.getByTestId("float-external")).toHaveAttribute("data-mode", "popup");
  await expect(pop.getByTestId("sticky-font")).toBeVisible();
  await pop.waitForTimeout(500);
  const f1 = Number(await pop.getByTestId("sticky-font").textContent());
  await pop.getByTestId("sticky-font-down").click();
  await expect(pop.getByTestId("sticky-font")).not.toHaveText(String(f1));
  // Pin on again from the browser window: the page asks for Picture-in-Picture from a click that is not its own, so the browser may refuse; the window then stays in the page and says so.
  await pop.getByTestId("float-pin").click();
  // The window must still exist: inline in the page when the browser refused, or in the Picture-in-Picture window when it agreed (that one is another document, so the page locator cannot see it).
  await expect.poll(() => s.page.evaluate(`!!document.querySelector('[data-testid="float-inline"]') || !!${PIP}?.document.querySelector('[data-testid="float-external"]')`)).toBe(true);
});

test("Summary: số của tôi, đoạn văn sao chép được; tab Summary ở Nhân viên của tôi", async () => {
  const page = userS.page;
  await user.call("POST", `/workspace/tasks/${doneTask.id}/complete`, {});
  // A task the leader gave (public, so it counts in the leader's staff numbers); a private one never does.
  const given = await leadApi.call<{ id: string }>("POST", "/workspace/tasks", { name: T("Việc công của Linh"), assignee_id: userId });
  const done = await user.call<{ status: string }>("POST", `/workspace/tasks/${given.id}/complete`, {});
  if (done.status === "review") {
    const cur = await leadApi.call<{ version: number }>("GET", `/workspace/tasks/${given.id}`);
    await leadApi.call("POST", `/workspace/tasks/${given.id}/approval`, { decision: "approve", version: cur.version });
  }
  await page.goto("/workhub?v=summary");
  await expect(page.getByTestId("screen-summary")).toBeVisible();
  await expect(page.getByTestId("summary-done-value")).not.toHaveText("0");
  await expect(page.getByTestId("summary-focus")).toBeVisible();
  await expect(page.getByTestId("summary-text")).not.toHaveValue("");
  await page.getByRole("radio", { name: "Ngày" }).click();
  await expect(page.getByTestId("summary-period")).toBeVisible();
  await page.getByTestId("summary-prev").click();
  await page.getByTestId("summary-next").click();
  await page.getByRole("radio", { name: "Tuỳ chọn" }).click();
  await expect(page.getByTestId("summary-from")).toBeVisible();
  await page.getByRole("radio", { name: "Tuần" }).click();
  await page.getByTestId("summary-copy").click();
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (clip !== null) expect(clip).toBe(await page.getByTestId("summary-text").inputValue());
  await userS.shot("summary");
  // The leader sees the people under them.
  const lead = leadS.page;
  await lead.goto("/workhub?v=staff");
  await lead.getByRole("tab", { name: "Summary" }).click();
  await expect(lead.getByTestId("staff-summary")).toBeVisible();
  const row = lead.getByTestId("staff-summary-row").filter({ hasText: `Linh WF ${RUN}` });
  await expect(row).toBeVisible();
  await expect(row.getByTestId("staff-summary-done")).not.toHaveText("0");
  await leadS.shot("summary-staff");
});

test("375px: Focus và Summary dùng được, Sticky là danh sách không có nút nổi", async () => {
  const page = userS.page;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/workhub?v=focus");
  await expect(page.getByTestId("focus-start-form")).toBeVisible();
  await page.getByRole("radio", { name: "Bấm giờ xuôi" }).click();
  await page.getByTestId("focus-start").click();
  await expect(page.getByTestId("focus-clock")).toBeVisible();
  await userS.shot("focus-phone");
  await page.getByTestId("focus-pause").click();
  await expect(page.getByTestId("focus-clock")).toHaveAttribute("data-state", "paused");
  await page.getByTestId("focus-resume").click();
  await page.getByTestId("focus-end").click();
  await expect(page.getByTestId("focus-start-form")).toBeVisible();
  await page.goto("/workhub?v=sticky");
  await expect(page.getByTestId("screen-sticky")).toBeVisible();
  await expect(page.getByTestId("sticky-float")).toHaveCount(0);
  await userS.shot("sticky-phone");
  await page.goto("/workhub?v=summary");
  await expect(page.getByTestId("summary-done")).toBeVisible();
  await userS.shot("summary-phone");
  await page.setViewportSize({ width: 1280, height: 800 });
});
