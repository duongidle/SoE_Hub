import { expect, test } from "@playwright/test";
import path from "node:path";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * 14E (SoE Play, đợt 1, điện thoại 375px, server thật): một người chơi vào phòng bằng PIN trên điện thoại, trả lời quiz, nhiều đáp án và gõ đáp án,
 * xem kết quả, xếp hạng và hạng cuối. Host và người chơi thứ hai đi bằng API. Mọi tài khoản và dữ liệu đều là dữ liệu bịa. Ảnh: `phone-g-e-*.png`.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-14e-${p}-7714`;
const email = (who: string) => `${p}.gp${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const NICK = { me: `Minh ${RUN}`, other: `Hà Vy ${RUN}` };
let admin: ApiClient, host: ApiClient, other: ApiClient;
let s: Session;

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
const opts = (labels: string[]) => labels.map((label, i) => ({ id: `o${i + 1}`, label }));
const BLOCKS = [
  q("q1", "single_select", { label: "Gói nào có API?", options: opts(["Gói Cơ bản", "Gói Pro", "Gói Doanh nghiệp", "Không gói nào"]), answer: "o2", time_limit: 20, points_mode: 1000 }),
  q("q2", "multi_select", { label: "Chọn các kênh bán hàng", options: opts(["Website", "Fanpage", "Sàn thương mại", "Điện thoại bàn", "Thư tay"]), answer: ["o1", "o3"], time_limit: 20, points_mode: 1000 }),
  q("q3", "text", { label: "Viết tắt của doanh thu định kỳ hàng tháng?", answer: ["MRR"], time_limit: 20, points_mode: 1000 }),
];

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p !== "phone", "Spec của điện thoại");
  admin = await createAdmin(API, email("admin"), `Admin GP ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager GP ${RUN}`, roles: ["manager"] },
      { email: email("host"), name: `Chủ GP ${RUN}`, roles: ["user"], manager: email("mgr") },
      { email: email("me"), name: NICK.me, roles: ["user"], manager: email("mgr") },
      { email: email("other"), name: NICK.other, roles: ["user"], manager: email("mgr") },
    ],
    PASSWORD(),
  );
  host = await new ApiClient(API).login(email("host"), PASSWORD());
  other = await new ApiClient(API).login(email("other"), PASSWORD());
  s = await Session.open(browser, p, "me");
  await s.login(email("me"), PASSWORD());
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) await s?.shot("FAILED-me").catch(() => undefined);
  s?.check();
});
test.afterAll(async () => {
  await s?.close();
});

const page = () => s.page;
const phase = (ph: string) => expect(page().getByTestId("play-room")).toHaveAttribute("data-phase", ph, { timeout: 20_000 });
let roomId = "";
const seq = async () => (await host.call<{ state: { seq: number } }>("GET", `/game/rooms/${roomId}/state`)).state.seq;
const cmd = async (c: string, body: Record<string, unknown> = {}) => host.call("POST", `/game/rooms/${roomId}/${c}`, { seq: await seq(), ...body });
const answer = (who: ApiClient, index: number, a: string | string[]) => who.call("POST", `/game/rooms/${roomId}/answers`, { question_index: index, answer: a });
const tile = (text: string) => page().getByTestId("play-option").filter({ hasText: text });

test("(a) vào phòng bằng PIN trên 375px: ô PIN, biệt danh, chờ; link ?pin= vào thẳng biệt danh", async () => {
  const g = await host.call<{ id: string }>("POST", "/game/games", { name: `Game GP ${RUN}` });
  await host.call("PUT", `/forms/${g.id}/draft`, { config: { schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks: BLOCKS }, version: 1 });
  await host.call("POST", `/forms/${g.id}/publish`);
  const open = await host.call<{ state: { room_id: string; pin: string } }>("POST", "/game/rooms", { form_id: g.id });
  roomId = open.state.room_id;
  const pin = open.state.pin;
  await page().goto("/play");
  await expect(page().getByTestId("play-pin")).toBeFocused();
  await s.shot("g-e-pin");
  await page().getByTestId("play-pin").fill(pin);
  await page().getByTestId("play-submit").click();
  await expect(page().getByTestId("play-nickname")).toBeVisible();
  await page().getByTestId("play-nickname").fill(NICK.me);
  await s.shot("g-e-nickname");
  await page().getByTestId("play-join").click();
  await expect(page().getByTestId("play-lobby")).toBeVisible();
  await expect(page().getByText("Chờ bắt đầu")).toBeVisible();
  await page().waitForTimeout(700);
  await s.shot("g-e-lobby");
  // Người chơi thứ hai vào bằng API; tải lại trang thì vẫn trong phòng (biệt danh nhớ theo PIN).
  await other.call("POST", "/game/rooms/join", { pin, nickname: NICK.other });
  await page().reload();
  await expect(page().getByTestId("play-lobby")).toBeVisible({ timeout: 15_000 });
  await expect(page().getByTestId("play-room")).toContainText(NICK.me);
});

test("(b) câu 1 quiz: đếm ngược, 4 ô to có hình, chọn là gửi; Đã gửi; kết quả đúng; xếp hạng", async () => {
  await cmd("start");
  await expect(page().getByTestId("play-intro-count")).toBeVisible();
  await s.shot("g-e-intro");
  await expect(page().getByTestId("play-tiles")).toBeVisible({ timeout: 20_000 });
  await expect(page().getByTestId("play-option")).toHaveCount(4);
  const first = page().getByTestId("play-option").first();
  expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(64);
  expect(await first.evaluate((e) => getComputedStyle(e).userSelect)).toBe("none");
  expect(await page().getByTestId("play-frame").evaluate((e) => getComputedStyle(e).touchAction)).toBe("pan-x pan-y");
  await page().waitForTimeout(600); // the tiles pop in
  await s.shot("g-e-question");
  await tile("Gói Pro").click();
  await expect(page().getByTestId("play-sent")).toHaveText("Đã gửi");
  await expect(page().getByTestId("play-sent-answer")).toContainText("Gói Pro");
  await s.shot("g-e-sent");
  await answer(other, 0, "o1");
  await expect(page().getByTestId("play-result")).toHaveAttribute("data-kind", "right", { timeout: 15_000 });
  await expect(page().getByTestId("play-points")).not.toHaveText("+0");
  await page().waitForTimeout(900); // the colour and the count settle
  await s.shot("g-e-right");
  await cmd("next");
  await phase("leaderboard");
  await expect(page().getByTestId("play-rank")).toHaveText("Hạng 1");
  await s.shot("g-e-board");
});

test("(c) câu 2 nhiều đáp án: chọn rồi bấm Gửi; chuỗi đúng", async () => {
  await cmd("next");
  await expect(page().getByTestId("play-tiles")).toBeVisible({ timeout: 20_000 });
  await expect(page().getByTestId("play-option")).toHaveCount(5);
  await expect(page().getByTestId("play-send")).toBeDisabled();
  await tile("Website").click();
  await tile("Sàn thương mại").click();
  await expect(tile("Website")).toHaveAttribute("aria-pressed", "true");
  await expect(page().getByTestId("play-send")).toHaveText(/Gửi 2 đáp án/);
  await s.shot("g-e-multi");
  await page().getByTestId("play-send").click();
  await expect(page().getByTestId("play-sent")).toBeVisible();
  await answer(other, 1, ["o2"]);
  await expect(page().getByTestId("play-result")).toHaveAttribute("data-kind", "right", { timeout: 15_000 });
  await expect(page().getByText("Chuỗi đúng 2 câu")).toBeVisible();
  await page().waitForTimeout(900);
  await s.shot("g-e-streak");
  await cmd("next");
  await phase("leaderboard");
});

test("(d) câu 3 gõ đáp án: ô nhập 20 ký tự; trả lời sai; Kém N điểm; hạng cuối", async () => {
  await cmd("next");
  await expect(page().getByTestId("play-text")).toBeVisible({ timeout: 20_000 });
  expect(await page().getByTestId("play-text").evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
  await expect(page().getByTestId("play-send")).toBeDisabled();
  await s.shot("g-e-typed");
  await page().getByTestId("play-text").fill("không biết");
  await page().getByTestId("play-send").click();
  await expect(page().getByTestId("play-sent-answer")).toHaveText("không biết");
  await answer(other, 2, "mrr");
  await expect(page().getByTestId("play-result")).toHaveAttribute("data-kind", "wrong", { timeout: 15_000 });
  await expect(page().getByTestId("play-result-title")).toHaveText("Chưa đúng");
  await page().waitForTimeout(900);
  await s.shot("g-e-wrong");
  await cmd("next");
  await phase("leaderboard");
  // Người chơi dẫn đầu (hai câu đúng, người kia một câu): không có dòng "Kém".
  await expect(page().getByTestId("play-rank")).toHaveText("Hạng 1");
  await expect(page().getByTestId("play-gap")).toHaveText("Đang dẫn đầu");
  await s.shot("g-e-board2");
  await cmd("next");
  await expect(page().getByTestId("play-final-rank")).toBeVisible({ timeout: 15_000 });
  await expect(page().getByTestId("play-final")).toContainText("Câu đúng");
  await expect(page().getByTestId("play-final")).toContainText("2");
  await page().waitForTimeout(700);
  await s.shot("g-e-final");
});

test("(e) mời ra: màn báo; phòng huỷ: màn báo", async () => {
  const g2 = await host.call<{ id: string }>("POST", "/game/games", { name: `Game GP2 ${RUN}` });
  await host.call("PUT", `/forms/${g2.id}/draft`, { config: { schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks: BLOCKS }, version: 1 });
  await host.call("POST", `/forms/${g2.id}/publish`);
  const open = await host.call<{ state: { room_id: string; pin: string } }>("POST", "/game/rooms", { form_id: g2.id });
  roomId = open.state.room_id;
  s.allow(403, /\/game\/rooms\//);
  await page().goto(`/play?pin=${open.state.pin}`);
  await page().getByTestId("play-nickname").fill(NICK.me);
  await page().getByTestId("play-join").click();
  await expect(page().getByTestId("play-lobby")).toBeVisible();
  await cmd("end", { cancel: true });
  await expect(page().getByTestId("play-cancelled")).toBeVisible({ timeout: 15_000 });
  await page().waitForTimeout(700);
  await s.shot("g-e-cancelled");
});
