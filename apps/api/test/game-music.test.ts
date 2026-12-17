import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { FormConfigSchema, checkGame, gameSettingsOf, normalizeMusic, parseYoutubeId } from "../src/modules/form/config";

let t: TestApp;
let org: Org;
let host: ReturnType<typeof as>;
let p1: ReturnType<typeof as>;
let coorg: ReturnType<typeof as>;

beforeAll(async () => {
  t = await makeApp({}, { sse: true });
  org = await seedOrg(t);
  host = as(t, org.userA1.id, "web");
  p1 = as(t, org.userA2.id, "web");
  coorg = as(t, org.leaderA.id, "web");
});
afterAll(async () => {
  await t.close();
});

const QUESTIONS = [{ id: "q1", type: "question", input: "single_select", label: "Câu 1", options: [{ id: "o1", label: "A" }, { id: "o2", label: "B" }], answer: "o1" }];
const raw = (game?: unknown) => ({ schema: "soe-form/1", title: "Game", description: "", appearance: {}, blocks: QUESTIONS, ...(game ? { game } : {}) });
const run = (s: ReturnType<typeof sql>) => t.c.db.db.execute(s);
async function fileRow(owner: string, type: string, size: number, status = "ready") {
  const id = randomUUID();
  await run(sql`/*scope:system*/ INSERT INTO files (id, owner_id, storage_key, filename, content_type, size_bytes, status) VALUES (${id}::uuid, ${owner}::uuid, ${"game/" + id}, 'nhac.mp3', ${type}, ${size}, ${status})`);
  return id;
}
async function publish(game: unknown) {
  const g = await host("game.game.create", { name: `Game ${randomUUID().slice(0, 6)}` });
  await host("form.form.save_draft", { form_id: g.id, config: raw(game), version: 1 });
  await host("form.form.publish", { form_id: g.id });
  return g.id as string;
}

describe("YouTube links", () => {
  const ID = "dQw4w9WgXcQ";
  it("takes the 11-character id out of every common form", () => {
    for (const u of [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}&list=PL1`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://youtu.be/${ID}?si=abc`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://music.youtube.com/watch?v=${ID}&si=x`,
      `https://www.youtube.com/embed/${ID}`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
    ]) expect(parseYoutubeId(u)?.video_id, u).toBe(ID);
  });
  it("refuses other hosts, short ids and non-links", () => {
    for (const u of ["https://vimeo.com/123456789ab", "https://youtu.be/short", "https://www.youtube.com/watch?v=", "https://evil.com/watch?v=dQw4w9WgXcQ", "khong phai link", "javascript:alert(1)"]) expect(parseYoutubeId(u), u).toBeNull();
  });
  it("reads the start time", () => {
    expect(parseYoutubeId(`https://youtu.be/${ID}?t=90`)).toEqual({ video_id: ID, start: 90 });
    expect(parseYoutubeId(`https://youtu.be/${ID}?t=1m30s`)).toEqual({ video_id: ID, start: 90 });
  });
});

describe("points of a question", () => {
  const parse = (points: unknown) => FormConfigSchema.safeParse({ ...raw(), blocks: [{ ...QUESTIONS[0], points_mode: points }] }).success;
  it("takes any whole number from 0 to 2000 and nothing else", () => {
    for (const p of [0, 1, 500, 750, 1000, 2000]) expect(parse(p), String(p)).toBe(true);
    for (const p of [-1, 2001, 1.5, "1000", null]) expect(parse(p), String(p)).toBe(false);
  });
});

describe("music slots and themes in checkGame", () => {
  const issues = (game: unknown) => checkGame(FormConfigSchema.parse(raw(game))).map((i) => i.code);
  it("accepts no settings, a theme, and every kind of slot", () => {
    expect(issues(undefined)).toEqual([]);
    expect(issues({ theme: "tet", music: { lobby: { kind: "url", url: "https://cdn.example.com/a/b.MP3?x=1" }, question: { kind: "youtube", video_id: "dQw4w9WgXcQ", start: 5 }, podium: { kind: "file", file_id: randomUUID() } } })).toEqual([]);
  });
  it("rejects an unknown theme and bad slots", () => {
    expect(issues({ theme: "pink" })).toContain("game_theme");
    for (const lobby of [{ kind: "url", url: "http://cdn.example.com/a.mp3" }, { kind: "url", url: "https://cdn.example.com/page" }, { kind: "youtube", video_id: "short" }, { kind: "file", file_id: "x" }, { kind: "radio" }]) {
      expect(issues({ music: { lobby } }), JSON.stringify(lobby)).toContain("game_music");
    }
  });
  it("turns a YouTube link pasted as a url into a youtube slot", () => {
    expect(normalizeMusic({ kind: "url", url: "https://youtu.be/dQw4w9WgXcQ?t=7" })).toEqual({ ok: true, music: { kind: "youtube", video_id: "dQw4w9WgXcQ", start: 7 } });
    expect(gameSettingsOf(FormConfigSchema.parse(raw({ theme: "nope" }))).theme).toBe("soe");
  });
});

describe("files of a co-organiser (14I)", () => {
  it("a co-organiser attaches a picture and music; either of them publishes; the host and the editors get links, a stranger does not", async () => {
    const g = await host("game.game.create", { name: `Game chung ${randomUUID().slice(0, 6)}` });
    await host("form.editor.add", { form_id: g.id, user_id: org.leaderA.id });
    const pic = await fileRow(org.leaderA.id, "image/png", 1000);
    const song = await fileRow(org.leaderA.id, "audio/mpeg", 1000);
    const stray = await fileRow(org.leaderA.id, "audio/mpeg", 1000);
    const cfg = { ...raw({ music: { lobby: { kind: "file", file_id: song } } }), blocks: [{ ...QUESTIONS[0], image: pic }] };
    const ver = async () => (await coorg("form.form.get", { form_id: g.id })).version;
    await coorg("form.form.save_draft", { form_id: g.id, config: cfg, version: await ver() });
    await coorg("form.form.publish", { form_id: g.id });
    await host("form.form.publish", { form_id: g.id });
    // the owner and the other editor both get a link for a file the other one uploaded
    for (const who of [host, coorg]) {
      expect(typeof (await who("game.game.file_url", { form_id: g.id, file_id: pic })).url).toBe("string");
      expect(typeof (await who("game.game.file_url", { form_id: g.id, file_id: song })).url).toBe("string");
    }
    expect((await fails(p1("game.game.file_url", { form_id: g.id, file_id: pic }))).code).toBe("not_found");
    expect((await fails(host("game.game.file_url", { form_id: g.id, file_id: stray }))).code).toBe("not_found");
    // the owner opens a room: the music and the picture reach the host screen
    const r = await host("game.room.open", { form_id: g.id });
    expect(typeof (await host("game.room.audio", { room_id: r.state.room_id })).slots.lobby.url).toBe("string");
    expect(typeof (await host("game.room.media", { room_id: r.state.room_id, question_index: 0 })).url).toBe("string");
    // the editor opens a room of her own: the owner's files work for her, a stranger cannot read the audio
    const r2 = await coorg("game.room.open", { form_id: g.id });
    expect(typeof (await coorg("game.room.audio", { room_id: r2.state.room_id })).slots.lobby.url).toBe("string");
    expect((await fails(p1("game.room.audio", { room_id: r2.state.room_id }))).code).toBe("not_found");
    // a file of a stranger is still refused
    const alien = await fileRow(org.userA2.id, "audio/mpeg", 10);
    await coorg("form.form.save_draft", { form_id: g.id, config: raw({ music: { podium: { kind: "file", file_id: alien } } }), version: await ver() });
    expect((await fails(coorg("form.form.publish", { form_id: g.id }))).message).toContain("không còn");
  });
});

describe("publish, room snapshot and game.room.audio", () => {
  it("publishes with an uploaded file of the owner; a file of another type, size or owner is refused", async () => {
    const ok = await fileRow(org.userA1.id, "audio/mpeg", 3_000_000);
    await publish({ music: { lobby: { kind: "file", file_id: ok } } });
    const g = await host("game.game.create", { name: "Nhạc xấu" });
    const tryPublish = async (id: string) => {
      await host("form.form.save_draft", { form_id: g.id, config: raw({ music: { podium: { kind: "file", file_id: id } } }), version: (await host("form.form.get", { form_id: g.id })).version });
      return fails(host("form.form.publish", { form_id: g.id }));
    };
    expect((await tryPublish(await fileRow(org.userA1.id, "application/pdf", 10))).message).toContain("MP3");
    expect((await tryPublish(await fileRow(org.userA1.id, "audio/mpeg", 11 * 1024 * 1024))).message).toContain("10 MB");
    expect((await tryPublish(await fileRow(org.userA2.id, "audio/mpeg", 10))).message).toContain("không còn");
    expect((await tryPublish(await fileRow(org.userA1.id, "audio/mpeg", 10, "pending"))).message).toContain("không còn");
  });

  it("the room keeps a copy of the theme and the music; the state carries the theme; only the host reads the audio", async () => {
    const ok = await fileRow(org.userA1.id, "audio/ogg", 1000);
    const formId = await publish({ theme: "ocean", music: { lobby: { kind: "file", file_id: ok }, question: { kind: "url", url: "https://youtu.be/dQw4w9WgXcQ" } } });
    const r = await host("game.room.open", { form_id: formId });
    expect(r.state.theme).toBe("ocean");
    const id = r.state.room_id as string;
    // editing and re-publishing the game later changes nothing of the open room
    const cur = await host("form.form.get", { form_id: formId });
    await host("form.form.save_draft", { form_id: formId, config: raw({ theme: "tet" }), version: cur.version });
    await host("form.form.publish", { form_id: formId });
    const a = await host("game.room.audio", { room_id: id });
    expect(a.theme).toBe("ocean");
    expect(a.slots.lobby.kind).toBe("file");
    expect(typeof a.slots.lobby.url).toBe("string");
    expect(a.slots.lobby.file_id).toBe(ok);
    expect(a.slots.question).toEqual({ kind: "youtube", video_id: "dQw4w9WgXcQ" });
    expect(a.slots.podium).toBeNull();
    expect((await fails(p1("game.room.audio", { room_id: id }))).code).toBe("not_found");
    const joined = await p1("game.room.join", { pin: r.state.pin, nickname: "An" });
    expect(joined.state.theme).toBe("ocean");
    expect((await fails(p1("game.room.audio", { room_id: id }))).code).toBe("not_found");
  });

  it("a game without settings opens with the default look and no music; the list shows the theme", async () => {
    const formId = await publish(undefined);
    const r = await host("game.room.open", { form_id: formId, trial: true });
    expect(r.state.theme).toBe("soe");
    const a = await host("game.room.audio", { room_id: r.state.room_id });
    expect(a.slots).toEqual({ lobby: null, question: null, podium: null });
    const list = await host("game.game.list", {});
    expect(list.items.find((x: { id: string }) => x.id === formId).theme).toBe("soe");
  });
});
