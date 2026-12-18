import { expect, test, type Locator } from "@playwright/test";
import path from "node:path";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * 14E (SoE Play, đợt 1, desktop, server thật): một chủ tạo game 3 câu (quiz, đúng/sai, gõ đáp án), mở phòng ở màn host; ba người chơi vào bằng PIN trên màn
 * điện thoại, trả lời, host công bố, xếp hạng, bục. Điểm và hạng đúng, gồm ca hai người bằng điểm chung hạng. Tải lại trang giữa câu vẫn chơi tiếp.
 * Lỗi vào phòng, mời ra, phòng khoá, chơi thử chặn người ngoài; trình soạn (Thời gian trả lời) và đồng tổ chức ở form. Mọi tài khoản và dữ liệu đều là dữ liệu bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-14e-${p}-7714`;
const email = (who: string) => `${p}.gm${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const NICK = { p1: `Vy ${RUN}`, p2: `Tuấn ${RUN}`, p3: `Linh ${RUN}`, p4: `Phúc ${RUN}` };
let admin: ApiClient, host: ApiClient;
let ids: Record<string, string>;
let sHost: Session, s1: Session, s2: Session, s3: Session, s4: Session, sOut: Session, sCo: Session;

const q = (id: string, input: string, extra: Record<string, unknown> = {}) => ({ id, type: "question", input, label: `Câu ${id}`, ...extra });
const BLOCKS = [
  q("q1", "single_select", { label: "Thủ đô nào?", options: [1, 2, 3].map((i) => ({ id: `o${i}`, label: `Đáp án ${i}` })), answer: "o2", time_limit: 20, points_mode: 1000 }),
  q("q2", "single_select", { label: "Trái đất tròn", options: [{ id: "t", label: "Đúng" }, { id: "f", label: "Sai" }], answer: "t", time_limit: 20, points_mode: 2000 }),
  q("q3", "text", { label: "Thủ đô của Việt Nam?", answer: ["Hà Nội", "ha noi"], time_limit: 20, points_mode: 1000 }),
];
const cfg = (blocks: unknown[]) => ({ schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks });

async function makeGame(who: ApiClient, name: string): Promise<string> {
  const g = await who.call<{ id: string }>("POST", "/game/games", { name });
  await who.call("PUT", `/forms/${g.id}/draft`, { config: cfg(BLOCKS), version: 1 });
  await who.call("POST", `/forms/${g.id}/publish`);
  return g.id;
}
/** The number a count-up shows once it stopped climbing. */
async function settled(l: Locator): Promise<number> {
  let last = -1;
  await expect
    .poll(async () => {
      const n = Number(((await l.textContent()) ?? "").replace(/\D/g, ""));
      const same = n === last;
      last = n;
      return same;
    }, { intervals: [400, 400, 400], timeout: 10_000 })
    .toBe(true);
  return last;
}
async function enter(s: Session, pin: string, nick: string): Promise<void> {
  await s.page.goto("/play");
  await s.page.getByTestId("play-pin").fill(pin);
  await s.page.getByTestId("play-submit").click();
  await s.page.getByTestId("play-nickname").fill(nick);
  await s.page.getByTestId("play-join").click();
}
const tile = (s: Session, text: string) => s.page.getByTestId("play-option").filter({ hasText: text });

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Màn host làm cho máy tính; luồng điện thoại ở game-phone.spec.ts");
  admin = await createAdmin(API, email("admin"), `Admin GM ${RUN}`, PASSWORD(), ROOT);
  ids = await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager GM ${RUN}`, roles: ["manager"] },
      { email: email("host"), name: `Chủ GM ${RUN}`, roles: ["user"], manager: email("mgr") },
      { email: email("p1"), name: NICK.p1, roles: ["user"], manager: email("mgr") },
      { email: email("p2"), name: NICK.p2, roles: ["user"], manager: email("mgr") },
      { email: email("p3"), name: NICK.p3, roles: ["user"], manager: email("mgr") },
      { email: email("p4"), name: NICK.p4, roles: ["user"], manager: email("mgr") },
      { email: email("out"), name: `Người ngoài GM ${RUN}`, roles: ["user"], manager: email("mgr") },
    ],
    PASSWORD(),
  );
  host = await new ApiClient(API).login(email("host"), PASSWORD());
  const open = async (who: string, phone: boolean) => {
    const s = await Session.open(browser, p, who);
    if (phone) await s.page.setViewportSize({ width: 375, height: 812 });
    await s.login(email(who), PASSWORD());
    return s;
  };
  sHost = await open("host", false);
  s1 = await open("p1", true);
  s2 = await open("p2", true);
  s3 = await open("p3", true);
  s4 = await open("p4", true);
  sOut = await open("out", true);
  sCo = await open("p1", false);
  for (const s of [s1, s2, s3, s4, sOut]) {
    s.allow(403, /\/game\/rooms\//).allow(404, /\/game\/rooms\/join/).allow(409, /\/game\/rooms\/join/);
  }
  sCo.allow(404, /./);
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) {
    for (const [n, s] of Object.entries({ host: sHost, p1: s1, p2: s2, p3: s3, p4: s4, out: sOut })) await s?.shot(`FAILED-${n}`).catch(() => undefined);
  }
  for (const s of [sHost, s1, s2, s3, s4, sOut, sCo]) s?.check();
});
test.afterAll(async () => {
  for (const s of [sHost, s1, s2, s3, s4, sOut, sCo]) await s?.close();
});

const S: { gameId?: string; name?: string; roomId?: string; pin?: string; pts?: number[] } = {};

test("(a) chủ mở phòng từ danh sách game; người chơi vào bằng PIN, lỗi vào phòng gọn, mời ra, phòng khoá", async () => {
  S.name = `Game GM ${RUN}`;
  S.gameId = await makeGame(host, S.name);
  const h = sHost.page;
  await h.goto("/gamification");
  await h.getByTestId("game-row").filter({ hasText: S.name }).getByTestId("game-open").click();
  await expect(h.getByTestId("host-pin")).toBeVisible();
  // The address holds a short code of the id; the API wants the full one.
  S.roomId = (await host.raw<{ data: { id: string; live_room_id: string | null }[] }>("/game/games")).data.find((g) => g.id === S.gameId)?.live_room_id ?? undefined;
  expect(S.roomId).toBeTruthy();
  S.pin = ((await h.getByTestId("host-pin").textContent()) ?? "").replace(/\D/g, "");
  expect(S.pin).toMatch(/^\d{6}$/);
  await expect(h.getByTestId("host-qr")).toHaveAttribute("data-link", `${new URL(h.url()).origin}/play?pin=${S.pin}`);

  // Sai PIN, PIN rồi biệt danh, ?pin= vào thẳng bước biệt danh.
  await sOut.page.goto("/play");
  await sOut.page.getByTestId("play-pin").fill("12a3");
  await expect(sOut.page.getByTestId("play-pin")).toHaveValue("123");
  await expect(sOut.page.getByTestId("play-submit")).toBeDisabled();
  await sOut.page.goto("/play?pin=000000");
  await sOut.page.getByTestId("play-nickname").fill("Ai đó");
  await sOut.page.getByTestId("play-join").click();
  await expect(sOut.page.getByTestId("play-error")).toHaveText("Không có phòng với mã PIN này.");

  await enter(s1, S.pin, NICK.p1);
  await expect(s1.page.getByTestId("play-lobby")).toBeVisible();
  await expect(s1.page.getByText("Chờ bắt đầu")).toBeVisible();
  await expect(s1.page.getByTestId("play-room")).toContainText(NICK.p1);
  await s2.page.goto(`/play?pin=${S.pin}`);
  await s2.page.getByTestId("play-nickname").fill(NICK.p2);
  await s2.page.getByTestId("play-join").click();
  await expect(s2.page.getByTestId("play-lobby")).toBeVisible();
  await enter(s3, S.pin, NICK.p3);
  await expect(s3.page.getByTestId("play-lobby")).toBeVisible();
  await expect(h.getByTestId("host-chips")).toContainText(NICK.p3);

  // Biệt danh trùng: người khác không lấy được.
  await sOut.page.goto(`/play?pin=${S.pin}`);
  await sOut.page.getByTestId("play-nickname").fill(NICK.p1);
  await sOut.page.getByTestId("play-join").click();
  await expect(sOut.page.getByTestId("play-error")).toHaveText("Biệt danh đã có người dùng.");
  // Phòng khoá.
  await host.call("POST", `/game/rooms/${S.roomId}/lock`, { locked: true });
  await sOut.page.getByTestId("play-nickname").fill("Muộn");
  await sOut.page.getByTestId("play-join").click();
  await expect(sOut.page.getByTestId("play-error")).toHaveText("Phòng đã khoá.");
  await host.call("POST", `/game/rooms/${S.roomId}/lock`, { locked: false });

  // Mời ra: màn báo, vào lại thì bị từ chối.
  await enter(s4, S.pin, NICK.p4);
  await expect(s4.page.getByTestId("play-lobby")).toBeVisible();
  await host.call("POST", `/game/rooms/${S.roomId}/kick`, { user_id: ids[email("p4")] });
  await expect(s4.page.getByTestId("play-kicked")).toBeVisible();
  await s4.page.getByRole("button", { name: "Vào phòng khác" }).click();
  await s4.page.getByTestId("play-pin").fill(S.pin);
  await s4.page.getByTestId("play-submit").click();
  await s4.page.getByTestId("play-nickname").fill(NICK.p4);
  await s4.page.getByTestId("play-join").click();
  await expect(s4.page.getByTestId("play-error")).toHaveText("Đã bị mời ra khỏi phòng.");
});

test("(b) câu 1 quiz: trả lời, tự công bố khi đủ người, đúng sai, điểm, hạng chung, Kém N điểm; câu 2 đúng/sai: tải lại giữa câu, chuỗi", async () => {
  const h = sHost.page;
  await h.getByTestId("host-start").click();
  for (const s of [s1, s2, s3]) await expect(s.page.getByTestId("play-tiles")).toBeVisible({ timeout: 20_000 });
  await expect(s1.page.getByTestId("play-option")).toHaveCount(3);
  // Không nói đúng sai trước khi công bố.
  await tile(s1, "Đáp án 2").click();
  await expect(s1.page.getByTestId("play-sent")).toHaveText("Đã gửi");
  await expect(s1.page.getByTestId("play-result")).toHaveCount(0);
  await tile(s2, "Đáp án 1").click();
  await tile(s3, "Đáp án 3").click();
  await expect(s1.page.getByTestId("play-result")).toHaveAttribute("data-kind", "right", { timeout: 15_000 });
  await expect(s2.page.getByTestId("play-result")).toHaveAttribute("data-kind", "wrong");
  await expect(s3.page.getByTestId("play-result")).toHaveAttribute("data-kind", "wrong");
  const pts1 = await settled(s1.page.getByTestId("play-points"));
  expect(pts1).toBeGreaterThanOrEqual(500);
  expect(pts1).toBeLessThanOrEqual(1000);
  await expect(s2.page.getByTestId("play-points")).toHaveText("+0");
  await expect(s1.page.getByTestId("play-stat")).toContainText("Hạng 1");
  // Bằng điểm thì chung hạng: hai người 0 điểm cùng hạng 2.
  await expect(s2.page.getByTestId("play-stat")).toContainText("Hạng 2");
  await expect(s3.page.getByTestId("play-stat")).toContainText("Hạng 2");
  await expect(s2.page.getByTestId("play-gap")).toHaveText(`Kém ${NICK.p1} ${pts1.toLocaleString("vi-VN")} điểm`);
  await expect(h.getByTestId("host-next")).toBeVisible();
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-board")).toBeVisible();
  await expect(h.getByTestId("host-row").first()).toContainText(NICK.p1);
  await expect(s1.page.getByTestId("play-rank")).toHaveText("Hạng 1");
  await expect(s1.page.getByTestId("play-score")).toHaveText(`${pts1.toLocaleString("vi-VN")} điểm`);
  await expect(s2.page.getByTestId("play-rank")).toHaveText("Hạng 2");
  await expect(s1.page.getByTestId("play-gap")).toHaveText("Đang dẫn đầu");

  // Câu 2.
  await h.getByTestId("host-next").click();
  for (const s of [s1, s2, s3]) await expect(s.page.getByTestId("play-tiles")).toBeVisible({ timeout: 20_000 });
  await expect(s1.page.getByTestId("play-option")).toHaveCount(2);
  await tile(s1, "Đúng").click();
  await expect(s1.page.getByTestId("play-sent")).toBeVisible();
  // Tải lại trang giữa câu: câu đã trả lời vẫn giữ; người chưa trả lời chơi tiếp.
  await s1.page.reload();
  await expect(s1.page.getByTestId("play-sent")).toBeVisible({ timeout: 15_000 });
  await s2.page.reload();
  await expect(s2.page.getByTestId("play-tiles")).toBeVisible({ timeout: 15_000 });
  await tile(s2, "Sai").click();
  await tile(s3, "Sai").click();
  await expect(s1.page.getByTestId("play-result")).toHaveAttribute("data-kind", "right", { timeout: 15_000 });
  const pts2 = await settled(s1.page.getByTestId("play-points"));
  expect(pts2).toBeGreaterThanOrEqual(1000);
  expect(pts2).toBeLessThanOrEqual(2000);
  await expect(s1.page.getByText("Chuỗi đúng 2 câu")).toBeVisible();
  await expect(s2.page.getByTestId("play-result")).toHaveAttribute("data-kind", "wrong");
  await expect(s1.page.getByTestId("play-stat")).toContainText((pts1 + pts2).toLocaleString("vi-VN"));
  S.pts = [pts1, pts2];
});

test("(c) câu 3 gõ đáp án: người không trả lời bị hết giờ, công bố ngay, bục vinh danh, hạng cuối", async () => {
  const h = sHost.page;
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-board")).toBeVisible();
  await h.getByTestId("host-next").click();
  for (const s of [s1, s2, s3]) await expect(s.page.getByTestId("play-text")).toBeVisible({ timeout: 20_000 });
  await expect(s1.page.getByTestId("play-text")).toHaveAttribute("maxlength", "20");
  await s1.page.getByTestId("play-text").fill("  HA noi ");
  await s1.page.getByTestId("play-send").click();
  await expect(s1.page.getByTestId("play-sent-answer")).toHaveText("HA noi");
  await s2.page.getByTestId("play-text").fill("x".repeat(30));
  await expect(s2.page.getByTestId("play-text")).toHaveValue("x".repeat(20));
  await s2.page.getByTestId("play-send").click();
  await expect(h.getByTestId("host-answered")).toHaveText("2");
  await h.getByTestId("host-reveal").click();
  await expect(s1.page.getByTestId("play-result")).toHaveAttribute("data-kind", "right", { timeout: 15_000 });
  await expect(s2.page.getByTestId("play-result")).toHaveAttribute("data-kind", "wrong");
  await expect(s3.page.getByTestId("play-result")).toHaveAttribute("data-kind", "timeout");
  await expect(s3.page.getByTestId("play-result-title")).toHaveText("Hết giờ");
  const pts3 = await settled(s1.page.getByTestId("play-points"));
  expect(pts3).toBeGreaterThanOrEqual(500);
  expect(pts3).toBeLessThanOrEqual(1000);
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-board")).toBeVisible();
  await expect(h.getByTestId("host-next")).toHaveText(/Xem bục vinh danh/);
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-podium")).toBeVisible();
  await expect(h.getByTestId("host-podium")).toContainText(NICK.p1);
  await expect(h.getByTestId("host-podium")).toContainText(NICK.p2);
  await expect(h.getByTestId("host-podium")).toContainText(NICK.p3);

  const total = S.pts![0]! + S.pts![1]! + pts3;
  await expect(s1.page.getByTestId("play-final-rank")).toHaveText("1", { timeout: 15_000 });
  await expect(s1.page.getByTestId("play-final")).toContainText(total.toLocaleString("vi-VN"));
  await expect(s1.page.getByTestId("play-final")).toContainText("3");
  await expect(s1.page.getByText("trên 3 người chơi")).toBeVisible();
  await expect(s2.page.getByTestId("play-final-rank")).toHaveText("2");
  await expect(s3.page.getByTestId("play-final-rank")).toHaveText("2");
  // Server là nơi tính: số trên điện thoại bằng số của game.player.me.
  const me = await new ApiClient(API).login(email("p1"), PASSWORD());
  const mine = await me.call<{ score: number; rank: number }>("GET", `/game/rooms/${S.roomId}/me`);
  expect(mine).toMatchObject({ score: total, rank: 1 });
});

test("(d) chơi thử: chủ bấm Chơi thử, người khác nhập PIN vào chơi tới hạng cuối; Guest không vào, PIN sai báo không có phòng", async () => {
  const h = sHost.page;
  await h.goto("/gamification");
  await h.getByTestId("game-row").filter({ hasText: S.name! }).getByTestId("game-trial").click();
  await expect(h.getByTestId("host-trial").first()).toBeVisible();
  const pin = ((await h.getByTestId("host-pin").textContent()) ?? "").replace(/\D/g, "");
  expect(pin).toMatch(/^\d{6}$/);
  await s4.page.goto("/play?pin=000000");
  await s4.page.getByTestId("play-nickname").fill("Thử 4");
  await s4.page.getByTestId("play-join").click();
  await expect(s4.page.getByTestId("play-error")).toHaveText("Không có phòng với mã PIN này.");
  await s4.page.goto(`/play?pin=${pin}`);
  await s4.page.getByTestId("play-nickname").fill("Thử 4");
  await s4.page.getByTestId("play-join").click();
  await expect(s4.page.getByTestId("play-lobby")).toBeVisible();
  await h.getByTestId("host-start").click();
  await expect(s4.page.getByTestId("play-tiles")).toBeVisible({ timeout: 20_000 });
  await tile(s4, "Đáp án 2").click();
  await expect(s4.page.getByTestId("play-result")).toHaveAttribute("data-kind", "right", { timeout: 15_000 });
  const skip = async () => {
    await h.getByTestId("host-skip").click();
    if (await h.getByTestId("host-confirm-yes").isVisible().catch(() => false)) await h.getByTestId("host-confirm-yes").click();
    await expect(h.getByTestId("host-board")).toBeVisible();
  };
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-board")).toBeVisible();
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-skip")).toBeVisible();
  await skip();
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-skip")).toBeVisible();
  await skip();
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-podium")).toBeVisible();
  // Phòng chơi thử xoá sau vài phút: người chơi vẫn thấy màn hạng cuối, không rơi vào "Phòng không còn".
  await expect(s4.page.getByTestId("play-final-rank")).toHaveText("1", { timeout: 15_000 });
  await expect(s4.page.getByTestId("play-gone")).toHaveCount(0);
});

test("(e) trình soạn: thời gian và mức điểm là hai ô số trên một hàng, gõ số tự do hoặc chọn nhanh", async () => {
  const h = sHost.page;
  await h.goto(`/gamification/${S.gameId}`);
  const time = h.getByTestId("question-time-input");
  await expect(time).toBeVisible();
  await h.getByTestId("question-time-toggle").click();
  await h.getByTestId("question-time-30").click();
  await expect(time).toHaveValue("30");
  await time.fill("45");
  await time.press("Enter");
  await expect(time).toHaveValue("45");
  await time.fill("999");
  await time.blur();
  await expect(time).toHaveValue("240");
  const pts = h.getByTestId("question-points-input");
  await pts.fill("750");
  await pts.blur();
  await expect(pts).toHaveValue("750");
  await pts.fill("5000");
  await pts.press("Enter");
  await expect(pts).toHaveValue("2000");
  const a = await time.boundingBox();
  const b = await pts.boundingBox();
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(4);
  await h.screenshot({ path: path.join(process.cwd(), "e2e", "screenshots", "desktop-g-e-editor.png") });
});

test("(f) đồng tổ chức mở trình soạn form: ẩn Thiết lập, Phản hồi, Ai điền được; chủ thấy đủ", async () => {
  const dh = await host.call<{ id: string }>("POST", "/datahubs", { name: `Kho GM ${RUN}` });
  const f = await host.call<{ id: string }>("POST", "/forms", { name: `Form GM ${RUN}`, datahub_id: dh.id });
  await host.call("POST", `/forms/${f.id}/editors`, { user_id: ids[email("p1")] });
  await sCo.page.goto(`/form/${f.id}`);
  await expect(sCo.page.getByTestId("step-design")).toBeVisible();
  await expect(sCo.page.getByTestId("step-share")).toBeVisible();
  await expect(sCo.page.getByTestId("step-settings")).toHaveCount(0);
  await expect(sCo.page.getByTestId("step-responses")).toHaveCount(0);
  await expect(sCo.page.getByTestId("form-state")).toHaveCount(0);
  await sCo.page.getByTestId("step-share").click();
  await expect(sCo.page.getByTestId("editors-card")).toBeVisible();
  await expect(sCo.page.getByTestId("access")).toHaveCount(0);
  await expect(sCo.page.getByTestId("link-card")).toHaveCount(0);
  await sHost.page.goto(`/form/${f.id}`);
  await expect(sHost.page.getByTestId("step-settings")).toBeVisible();
  await expect(sHost.page.getByTestId("step-responses")).toBeVisible();
  await expect(sHost.page.getByTestId("form-state")).toBeVisible();
});

test("(g) trình soạn kiểu Kahoot: thêm câu bằng thẻ loại, gõ và tick ngay trên ô đáp án, nhân bản, kéo đổi thứ tự bằng bàn phím", async () => {
  const h = sHost.page;
  await h.goto(`/gamification/${S.gameId}`);
  const items = h.getByTestId("question-item");
  await expect(items.first()).toBeVisible();
  const n = await items.count();
  await h.getByTestId("add-question").click();
  await h.getByTestId("add-quiz").click();
  await expect(items).toHaveCount(n + 1);
  await h.getByTestId("question-label").fill("Câu mới G");
  await h.getByTestId("option-input").first().fill("Đáp án một");
  await h.getByTestId("option-right").first().click();
  await expect(h.getByTestId("option-right").first()).toHaveAttribute("aria-checked", "true");
  await h.getByTestId("question-duplicate").click();
  await expect(items).toHaveCount(n + 2);
  await expect(h.getByTestId("question-label")).toHaveValue("Câu mới G");
  await expect(h.getByTestId("option-right").first()).toHaveAttribute("aria-checked", "true");
  const first = (await items.first().getAttribute("aria-label"))!.replace(/^Câu 1: /, "");
  await h.getByTestId("question-grip").first().focus();
  await h.keyboard.press("Space");
  await h.waitForTimeout(200);
  await h.keyboard.press("ArrowDown");
  await h.waitForTimeout(200);
  await h.keyboard.press("Space");
  await expect(items.nth(1)).toHaveAttribute("aria-label", `Câu 2: ${first}`);
  await expect(h.getByTestId("save-status")).toContainText("Đã lưu", { timeout: 15_000 });
  await h.reload();
  await expect(items).toHaveCount(n + 2);
  await expect(items.nth(1)).toHaveAttribute("aria-label", `Câu 2: ${first}`);
});

test("(h) nhạc và giao diện: chọn theme, gắn link YouTube và link tệp, lưu được; phát hành rồi phòng mang theme và nhạc", async () => {
  const gid = await makeGame(host, `Game nhạc ${RUN}`);
  const h = sHost.page;
  await h.goto(`/gamification/${gid}`);
  // the name shows once, in the top bar (a click on it renames), not again in the page
  await expect(h.getByTestId("game-title")).toHaveCount(0);
  await expect(h.getByTestId("crumb-rename")).toHaveText(`Game nhạc ${RUN}`);
  await h.getByTestId("game-music").click();
  await expect(h.getByTestId("theme-soe")).toHaveAttribute("aria-checked", "true");
  await h.getByTestId("theme-tet").click();
  await expect(h.getByTestId("theme-tet")).toHaveAttribute("aria-checked", "true");
  await h.getByTestId("music-link-lobby").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=12");
  await h.getByTestId("music-link-lobby").press("Enter");
  await expect(h.getByTestId("music-value-lobby")).toContainText("dQw4w9WgXcQ");
  await h.getByTestId("music-link-question").fill("http://example.com/a.mp3");
  await h.getByTestId("music-link-question").blur();
  await expect(h.getByTestId("music-problem-question")).toContainText("https");
  await expect(h.getByTestId("music-link-question")).toHaveValue("http://example.com/a.mp3");
  await h.getByTestId("music-link-question").fill("https://cdn.example.com/nhac/bai-hat.mp3");
  await h.getByTestId("music-link-question").blur();
  await expect(h.getByTestId("music-value-question")).toContainText("bai-hat.mp3");
  await h.getByTestId("music-link-podium").fill("khong phai link");
  await h.getByTestId("music-link-podium").press("Enter");
  await expect(h.getByTestId("music-problem-podium")).toBeVisible();
  await h.keyboard.press("Escape");
  await expect(h.getByTestId("save-status")).toContainText("Đã lưu", { timeout: 15_000 });
  await h.reload();
  await h.getByTestId("game-music").click();
  await expect(h.getByTestId("theme-tet")).toHaveAttribute("aria-checked", "true");
  await expect(h.getByTestId("music-value-lobby")).toContainText("dQw4w9WgXcQ");
  await h.getByTestId("music-clear-question").click();
  await expect(h.getByTestId("music-link-question")).toBeVisible();
  await h.keyboard.press("Escape");
  await expect(h.getByTestId("save-status")).toContainText("Đã lưu", { timeout: 15_000 });
  await h.getByTestId("game-publish").click();
  await expect(h.getByTestId("game-publish")).toHaveText(/Đã phát hành/, { timeout: 15_000 });
  const r = await host.call<{ state: { room_id: string; theme: string } }>("POST", "/game/rooms", { form_id: gid, trial: true });
  expect(r.state.theme).toBe("tet");
  const a = await host.call<{ theme: string; slots: Record<string, { kind?: string; video_id?: string; start?: number } | null> }>("GET", `/game/rooms/${r.state.room_id}/audio`);
  expect(a.slots.lobby).toMatchObject({ kind: "youtube", video_id: "dQw4w9WgXcQ", start: 12 });
  expect(a.slots.question).toBeNull();
  await h.route("https://www.youtube.com/**", (route) => route.fulfill({ status: 200, contentType: "text/javascript", body: "" }));
  await h.goto(`/gamification/rooms/${r.state.room_id}/host`);
  await expect(h.getByTestId("host-frame")).toHaveAttribute("data-theme-id", "tet");
  await expect(h.getByTestId("host-sound")).toBeVisible();
  await h.getByTestId("host-sound").click();
  await expect(h.getByTestId("host-sound")).toHaveAttribute("aria-pressed", "true");
  await h.reload();
  await expect(h.getByTestId("host-sound")).toHaveAttribute("aria-pressed", "true");
  await host.call("POST", `/game/rooms/${r.state.room_id}/end`, { cancel: true }).catch(() => undefined);
});
