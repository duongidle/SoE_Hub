import { expect, test } from "@playwright/test";
import path from "node:path";
import { API, Session, type ProjectName } from "./helpers";
import { ApiClient, createAdmin, seedPeople } from "./seed";

/**
 * 14J-B (SoE Play, game công khai và nội bộ, desktop cho host, điện thoại 375px cho người chơi, server thật): (a) người ẩn danh (phiên không đăng nhập)
 * vào phòng công khai, điền các ô, lỗi từng ô, chơi trọn, tải lại giữa chừng, bị mời ra, thấy hạng, host thấy thông tin; (b) phòng nội bộ khi chưa đăng
 * nhập: báo cần đăng nhập, đăng nhập xong về đúng PIN; (c) Guest chơi phòng nội bộ; (d) trình soạn: Ai được chơi và các ô. Mọi tên, email, số điện thoại là bịa.
 */
test.describe.configure({ mode: "serial" });

let p: ProjectName;
const RUN = Date.now().toString(36);
const PASSWORD = () => `Kiem-thu-14j-${p}-7714`;
const email = (who: string) => `${p}.gj${who}.${RUN}@base.vn`;
const ROOT = path.join(process.cwd(), "../..");
const SHOTS = process.env.GJ_SHOTS ?? "";
const shot = async (s: Session, name: string) => { if (SHOTS) await s.page.screenshot({ path: path.join(SHOTS, name) }); };
let admin: ApiClient, host: ApiClient;
let sHost: Session, sAnon: Session, sAnon2: Session, sIn: Session, sMember: Session, sGuest: Session;

const BLOCKS = [{ id: "q1", type: "question", input: "single_select", label: "Thủ đô nào?", options: [1, 2, 3].map((i) => ({ id: `o${i}`, label: `Đáp án ${i}` })), answer: "o2", time_limit: 20, points_mode: 1000 }];
const cfg = (game?: unknown) => ({ schema: "soe-form/1", title: "Game", description: "", appearance: {}, ...(game ? { game } : {}), blocks: BLOCKS });
const PUBLIC = { access: "public", fields: [{ key: "full_name", required: true }, { key: "email", required: false }, { key: "phone", required: false }, { key: "extra1", label: "Lớp", required: true }] };

async function makeGame(who: ApiClient, name: string, game?: unknown): Promise<string> {
  const g = await who.call<{ id: string }>("POST", "/game/games", { name });
  await who.call("PUT", `/forms/${g.id}/draft`, { config: cfg(game), version: 1 });
  await who.call("POST", `/forms/${g.id}/publish`);
  return g.id;
}
const openRoom = async (who: ApiClient, formId: string) => {
  const r = await who.call<{ state: { room_id: string; pin: string } }>("POST", "/game/rooms", { form_id: formId });
  return { roomId: r.state.room_id, pin: r.state.pin };
};

test.beforeAll(async ({ browser }, info) => {
  p = info.project.name as ProjectName;
  test.skip(p === "phone", "Người chơi đã chạy ở 375px trong spec này; host chạy ở máy tính");
  admin = await createAdmin(API, email("admin"), `Admin GJ ${RUN}`, PASSWORD(), ROOT);
  await seedPeople(
    API,
    admin,
    [
      { email: email("mgr"), name: `Manager GJ ${RUN}`, roles: ["manager"] },
      { email: email("host"), name: `Chủ GJ ${RUN}`, roles: ["user"], manager: email("mgr") },
      { email: email("member"), name: `Thành viên GJ ${RUN}`, roles: ["user"], manager: email("mgr") },
      { email: email("guest"), name: `Khách GJ ${RUN}`, roles: ["guest"], guestPreset: "sale" },
    ],
    PASSWORD(),
  );
  host = await new ApiClient(API).login(email("host"), PASSWORD());
  sHost = await Session.open(browser, p, "host");
  await sHost.login(email("host"), PASSWORD());
  const phone = async (name: string) => {
    const s = await Session.open(browser, p, name);
    await s.page.setViewportSize({ width: 375, height: 812 });
    return s;
  };
  sAnon = await phone("anon");
  sAnon2 = await phone("anon2");
  sIn = await phone("in");
  sMember = await phone("member");
  sGuest = await phone("guest");
  sHost.allow(400, /\/forms\/[^/]+\/publish/);
  sAnon2.allow(403, /\/game\/rooms\//);
  sGuest.allow(403, /\/game\/rooms\//);
  // The player who is not signed in must not make a call that needs a login: the only 401 allowed is the question "who am I" of the app.
});
test.afterEach(async ({ browserName: _b }, info) => {
  if (info.status !== info.expectedStatus) for (const [n, s] of Object.entries({ host: sHost, anon: sAnon, anon2: sAnon2, in: sIn, member: sMember, guest: sGuest })) await s?.shot(`FAILED-${n}`).catch(() => undefined);
  for (const s of [sHost, sAnon, sAnon2, sIn, sMember, sGuest]) s?.check();
});
test.afterAll(async () => {
  for (const s of [sHost, sAnon, sAnon2, sIn, sMember, sGuest]) await s?.close();
});

const S: { roomId?: string; pin?: string; name?: string } = {};
const tile = (s: Session, text: string) => s.page.getByTestId("play-option").filter({ hasText: text });

test("(a) người ẩn danh vào phòng công khai: ô đúng loại, lỗi từng ô giữ dữ liệu, không lưu thông tin vào trình duyệt, chơi trọn, tải lại giữa câu, mời ra, hạng cuối, host thấy thông tin", async () => {
  S.name = `Game GJ ${RUN}`;
  const formId = await makeGame(host, S.name, PUBLIC);
  const h = sHost.page;
  await h.goto("/gamification");
  await h.getByTestId("game-row").filter({ hasText: S.name }).getByTestId("game-open").click();
  await expect(h.getByTestId("host-pin")).toBeVisible();
  await expect(h.getByTestId("host-access")).toHaveText("Công khai");
  S.pin = ((await h.getByTestId("host-pin").textContent()) ?? "").replace(/\D/g, "");
  S.roomId = (await host.raw<{ data: { id: string; live_room_id: string | null }[] }>("/game/games")).data.find((g) => g.id === formId)?.live_room_id ?? undefined;
  expect(S.roomId).toBeTruthy();

  const a = sAnon.page;
  await a.goto(`/play?pin=${S.pin}`);
  await expect(a.getByTestId("play-door")).toBeVisible();
  // Standing alone: no frame of the app, no sign-in page.
  await expect(a).toHaveURL(/\/play\?pin=/);
  await expect(a.getByRole("navigation", { name: "Menu chính" })).toHaveCount(0);
  await expect(a.getByTestId("play-field-full_name")).toHaveAttribute("autocomplete", "name");
  await expect(a.getByTestId("play-field-email")).toHaveAttribute("type", "email");
  await expect(a.getByTestId("play-field-email")).toHaveAttribute("autocomplete", "email");
  await expect(a.getByTestId("play-field-phone")).toHaveAttribute("type", "tel");
  await expect(a.getByTestId("play-field-phone")).toHaveAttribute("autocomplete", "tel");
  await expect(a.getByTestId("play-field-extra1")).toHaveAttribute("autocomplete", "off");
  await expect(a.getByTestId("play-note")).toHaveText("Người dẫn phòng xem được thông tin này.");
  await a.setViewportSize({ width: 375, height: 1000 });
  await shot(sAnon, "gj-join-375.png");
  await a.setViewportSize({ width: 375, height: 812 });

  // Wrong boxes: each says its own error, what was typed stays, the first wrong box has the focus.
  await a.getByTestId("play-nickname").fill(`Minh ${RUN}`);
  await a.getByTestId("play-field-email").fill("khong-phai-email");
  await a.getByTestId("play-field-phone").fill("12");
  await a.getByTestId("play-join").click();
  await expect(a.getByTestId("play-field-full_name-error")).toHaveText("Điền Họ tên.");
  await expect(a.getByTestId("play-field-email-error")).toHaveText("Email chưa đúng dạng.");
  await expect(a.getByTestId("play-field-phone-error")).toHaveText("Số điện thoại chưa đúng.");
  await expect(a.getByTestId("play-field-extra1-error")).toHaveText("Điền Lớp.");
  await expect(a.getByTestId("play-field-full_name")).toBeFocused();
  await expect(a.getByTestId("play-nickname")).toHaveValue(`Minh ${RUN}`);
  await expect(a.getByTestId("play-field-email")).toHaveValue("khong-phai-email");
  await a.setViewportSize({ width: 375, height: 1000 });
  await shot(sAnon, "gj-join-err-375.png");
  await a.setViewportSize({ width: 375, height: 812 });
  await a.getByTestId("play-field-full_name").fill("Nguyễn Văn Minh");
  await a.getByTestId("play-field-email").fill("minh.bia@example.com");
  await a.getByTestId("play-field-phone").fill("0900 000 123");
  await a.getByTestId("play-field-extra1").fill("10A1");
  await a.getByTestId("play-join").click();
  await expect(a.getByTestId("play-lobby")).toBeVisible();
  // Nothing the person typed is kept in the browser.
  const stored = await a.evaluate(() => ({ local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }) }));
  for (const v of ["Nguyễn Văn Minh", "minh.bia@example.com", "0900 000 123", "10A1"]) expect(stored.local + stored.session).not.toContain(v);

  // A second person is sent out: the right screen, and the same browser cannot come back.
  const b = sAnon2.page;
  await b.goto(`/play?pin=${S.pin}`);
  await b.getByTestId("play-nickname").fill(`Bị mời ${RUN}`);
  await b.getByTestId("play-field-full_name").fill("Trần Thị Khách");
  await b.getByTestId("play-field-extra1").fill("11B");
  await b.getByTestId("play-join").click();
  await expect(b.getByTestId("play-lobby")).toBeVisible();
  const view = await host.call<{ host: { players: { player_id: string; nickname: string }[] } }>("GET", `/game/rooms/${S.roomId}/state`);
  await host.call("POST", `/game/rooms/${S.roomId}/kick`, { player_id: view.host.players.find((x) => x.nickname === `Bị mời ${RUN}`)!.player_id });
  await expect(b.getByTestId("play-kicked")).toBeVisible();
  await b.reload();
  await expect(b.getByTestId("play-kicked")).toBeVisible();
  await expect(h.getByTestId("host-chips")).toContainText(`Minh ${RUN}`);
  await shot(sHost, "gj-lobby.png");

  // The whole game: answer (the token of the player goes with it), reload in the middle, the rank at the end.
  await h.getByTestId("host-start").click();
  await expect(a.getByTestId("play-tiles")).toBeVisible({ timeout: 20_000 });
  await a.reload();
  await expect(a.getByTestId("play-tiles")).toBeVisible({ timeout: 15_000 });
  await tile(sAnon, "Đáp án 2").click();
  // The only player answered, so the room reveals at once: the answer got through with the token of the player.
  await expect(a.getByTestId("play-result")).toHaveAttribute("data-kind", "right", { timeout: 15_000 });
  await a.reload();
  await expect(a.getByTestId("play-result")).toHaveAttribute("data-kind", "right", { timeout: 15_000 });
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-board")).toBeVisible();
  await h.getByTestId("host-next").click();
  await expect(h.getByTestId("host-podium")).toBeVisible();
  await expect(a.getByTestId("play-final-rank")).toHaveText("1", { timeout: 15_000 });

  // The host reads what was typed; the one who was sent out is not in the list.
  await h.getByTestId("host-results").click();
  await expect(h.getByTestId("host-results-table")).toContainText("Nguyễn Văn Minh");
  await expect(h.getByTestId("host-info-email")).toHaveText("minh.bia@example.com");
  await expect(h.getByTestId("host-info-extra1")).toHaveText("10A1");
  await expect(h.getByTestId("host-results-table")).not.toContainText("Trần Thị Khách");
  await shot(sHost, "gj-result.png");
  await h.getByTestId("host-results-close").click();
});

test("(b) phòng nội bộ khi chưa đăng nhập: báo cần đăng nhập, đăng nhập xong về đúng PIN, vào phòng; phòng chọn Nội bộ nói rõ ở host", async () => {
  const formId = await makeGame(host, `Game nội bộ GJ ${RUN}`);
  const room = await openRoom(host, formId);
  const i = sIn.page;
  await i.goto(`/play?pin=${room.pin}`);
  await expect(i.getByTestId("play-login")).toHaveText("Game này cần đăng nhập SoE Hub");
  await expect(i.getByTestId("play-door")).toHaveCount(0);
  await shot(sIn, "gj-login-375.png");
  await i.getByTestId("play-login-go").click();
  await expect(i).toHaveURL(/\/dang-nhap\?next=/);
  await i.getByLabel("Email").fill(email("member"));
  await i.getByLabel("Mật khẩu").fill(PASSWORD());
  await i.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(i).toHaveURL(new RegExp(`/play\\?pin=${room.pin}`));
  await expect(i.getByTestId("play-door")).toBeVisible();
  await expect(i.getByTestId("play-note")).toHaveCount(0);
  await i.getByTestId("play-nickname").fill(`Nội bộ ${RUN}`);
  await i.getByTestId("play-join").click();
  await expect(i.getByTestId("play-lobby")).toBeVisible();
  // A reload is still in the room (no PIN asked again).
  await i.reload();
  await expect(i.getByTestId("play-lobby")).toBeVisible({ timeout: 15_000 });
  const h = sHost.page;
  await h.goto(`/gamification/rooms/${room.roomId}/host`);
  await expect(h.getByTestId("host-access")).toHaveText("Nội bộ");
});

test("(c) Guest đã đăng nhập chơi được phòng nội bộ", async () => {
  const formId = await makeGame(host, `Game cho Guest GJ ${RUN}`);
  const room = await openRoom(host, formId);
  await sGuest.login(email("guest"), PASSWORD(), `/play?pin=${room.pin}`);
  const g = sGuest.page;
  await expect(g).toHaveURL(/\/play\?pin=/);
  await expect(g.getByTestId("play-door")).toBeVisible();
  await expect(g.getByRole("navigation", { name: "Menu chính" })).toHaveCount(0);
  await g.getByTestId("play-nickname").fill(`Guest ${RUN}`);
  await g.getByTestId("play-join").click();
  await expect(g.getByTestId("play-lobby")).toBeVisible();
  void sMember;
});

test("(d) trình soạn: Ai được chơi, các ô đổi thứ tự bằng bàn phím, về Nội bộ rồi Công khai không mất ô, lỗi phát hành trỏ đúng ô", async () => {
  const formId = await makeGame(host, `Game soạn GJ ${RUN}`);
  const h = sHost.page;
  await h.goto(`/gamification/${formId}`);
  await expect(h.getByTestId("game-players")).toHaveText(/Nội bộ/);
  await h.getByTestId("game-players").click();
  await expect(h.getByTestId("players-dialog")).toBeVisible();
  await expect(h.getByTestId("players-fields")).toHaveCount(0);
  await h.getByTestId("access-public").click();
  await expect(h.getByTestId("players-fields")).toBeVisible();
  await expect(h.getByTestId("box-nickname")).toContainText("Luôn có");
  await h.getByTestId("box-on-email").check({ force: true });
  await h.getByTestId("box-required-email").check();
  await h.getByTestId("box-on-extra1").check({ force: true });
  await h.getByTestId("box-name-extra1").fill("Lớp");
  await h.getByTestId("box-on-extra2").check({ force: true });
  await h.getByTestId("box-name-extra2").fill("điểm");
  await h.waitForTimeout(400);
  await shot(sHost, "gj-setting.png");
  // The keyboard moves a box: grip, space to lift, arrow down, space to drop.
  const order = async () => (await h.getByTestId("players-fields").locator("li[data-testid^='box-']").evaluateAll((l) => l.map((x) => x.getAttribute("data-testid")))).filter(Boolean);
  const before = await order();
  expect(before.slice(0, 2)).toEqual(["box-full_name", "box-email"]);
  await h.getByTestId("box-grip-full_name").focus();
  await h.keyboard.press("Space");
  await h.waitForTimeout(200);
  await h.keyboard.press("ArrowDown");
  await h.waitForTimeout(200);
  await h.keyboard.press("Space");
  await expect.poll(async () => (await order()).slice(0, 2)).toEqual(["box-email", "box-full_name"]);
  // Nội bộ and back: the boxes are still chosen.
  await h.getByTestId("access-internal").click();
  await expect(h.getByTestId("players-fields")).toHaveCount(0);
  await h.getByTestId("access-public").click();
  await expect(h.getByTestId("box-on-email")).toBeChecked();
  await expect(h.getByTestId("box-required-email")).toBeChecked();
  await expect(h.getByTestId("box-name-extra1")).toHaveValue("Lớp");
  expect((await order()).slice(0, 2)).toEqual(["box-email", "box-full_name"]);
  // A name that is a column of the result table: said at the box, and the publish error points at it.
  await expect(h.getByTestId("box-problem-extra2")).toHaveText("Tên này đã dùng cho một cột khác.");
  await h.getByTestId("players-dialog").press("Escape");
  await expect(h.getByTestId("players-dialog")).toHaveCount(0);
  await h.getByTestId("game-publish").click();
  await expect(h.getByTestId("players-dialog")).toBeVisible();
  await expect(h.getByTestId("box-problem-extra2")).toBeVisible();
  await expect(h.getByTestId("box-problem-extra1")).toHaveCount(0);
  await h.getByTestId("box-name-extra2").fill("Khối");
  await expect(h.getByTestId("box-problem-extra2")).toHaveCount(0);
  await h.getByTestId("players-dialog").press("Escape");
  await expect(h.getByTestId("game-publish")).toBeEnabled();
  await h.getByTestId("game-publish").click();
  await expect(h.getByTestId("game-publish")).toHaveText(/Đã phát hành/, { timeout: 15_000 });
  const saved = await host.call<{ published: { game?: { access?: string; fields?: { key: string; label?: string; required: boolean }[] } } }>("GET", `/forms/${formId}`);
  expect(saved.published.game).toMatchObject({ access: "public", fields: [{ key: "email", required: true }, { key: "extra1", label: "Lớp" }, { key: "extra2", label: "Khối" }] });
});
