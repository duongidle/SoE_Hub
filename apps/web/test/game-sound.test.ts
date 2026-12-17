import { describe, expect, it } from "vitest";
import { levelOf, slotOf, sourceOf } from "../src/pages/game/host-audio";
import { audioProblem, audioTypeOf, musicLabel, parseMusicLink, parseYoutube, trackKey, youtubeProblem } from "../src/pages/game/music";
import { SFX_PLANS } from "../src/pages/game/sfx";
import { contrast, THEME_IDS, THEMES, themeOf, themeVars } from "../src/pages/game/theme";

const ID = "dQw4w9WgXcQ";

describe("music links", () => {
  it("reads the video id of every YouTube form", () => {
    for (const u of [`https://www.youtube.com/watch?v=${ID}`, `https://youtu.be/${ID}?si=x`, `https://www.youtube.com/shorts/${ID}`, `https://music.youtube.com/watch?v=${ID}&list=a`, `https://m.youtube.com/embed/${ID}`]) {
      expect(parseYoutube(u)?.video_id, u).toBe(ID);
    }
    expect(parseYoutube("https://vimeo.com/123")).toBeNull();
    expect(parseYoutube("https://youtu.be/short")).toBeNull();
    expect(parseYoutube(`https://youtu.be/${ID}?t=1m5s`)).toEqual({ video_id: ID, start: 65 });
  });
  it("tells a YouTube link, a file link and a bad link apart", () => {
    expect(parseMusicLink(`https://youtu.be/${ID}`)).toEqual({ ok: true, music: { kind: "youtube", video_id: ID } });
    expect(parseMusicLink("https://cdn.example.com/a/song.mp3?x=1")).toMatchObject({ ok: true, music: { kind: "url" } });
    expect(parseMusicLink("http://cdn.example.com/song.mp3")).toMatchObject({ ok: false });
    expect(parseMusicLink("https://example.com/page")).toMatchObject({ ok: false });
    expect(parseMusicLink("abc")).toMatchObject({ ok: false });
    expect(parseMusicLink("  ")).toMatchObject({ ok: false });
  });
  it("accepts MP3, M4A and OGG files up to 10 MB", () => {
    expect(audioTypeOf({ name: "a.MP3" })).toBe("audio/mpeg");
    expect(audioTypeOf({ name: "a.m4a" })).toBe("audio/mp4");
    expect(audioProblem({ name: "a.mp3", size: 10 * 1024 * 1024 })).toBeNull();
    expect(audioProblem({ name: "a.mp3", size: 10 * 1024 * 1024 + 1 })).toContain("10 MB");
    expect(audioProblem({ name: "a.wav", size: 5 })).toContain("MP3");
  });
  it("names a track and a YouTube error", () => {
    expect(trackKey({ kind: "youtube", video_id: ID })).toBe(`y:${ID}:0`);
    expect(musicLabel({ kind: "url", url: "https://cdn.example.com/x/Bai%20hat.mp3" })).toBe("Bai hat.mp3");
    expect(youtubeProblem(101)).toContain("nhúng");
    expect(youtubeProblem(150)).toContain("nhúng");
    expect(youtubeProblem(100)).toContain("Không tìm thấy");
  });
});

describe("the music of a phase", () => {
  it("picks the slot and the level", () => {
    expect(slotOf("lobby")).toBe("lobby");
    for (const p of ["intro", "question", "reveal", "leaderboard"] as const) expect(slotOf(p)).toBe("question");
    expect(slotOf("ended")).toBe("podium");
    expect(slotOf("cancelled")).toBeNull();
    expect(levelOf("question")).toBe(1);
    expect(levelOf("reveal")).toBeLessThan(0.5);
    expect(levelOf("leaderboard")).toBeLessThan(0.5);
  });
  it("turns a slot into a source; an empty slot is silence", () => {
    expect(sourceOf(null)).toBeNull();
    expect(sourceOf({ kind: "youtube", video_id: ID })).toMatchObject({ kind: "youtube", video_id: ID });
    expect(sourceOf({ kind: "file", file_id: "f1", url: "https://s/x.mp3" })).toMatchObject({ kind: "audio", url: "https://s/x.mp3", key: "f:f1" });
    expect(sourceOf({ kind: "file", file_id: "f1" })).toBeNull();
  });
});

describe("themes", () => {
  it("has the seven looks, the first is the default; only Tết has drawings and the old red is its own look", () => {
    expect(THEME_IDS).toHaveLength(7);
    expect(THEME_IDS.filter((id) => THEMES[id].decor)).toEqual(["tet"]);
    expect(THEMES.red.label).toBe("Đỏ");
    expect(THEMES.red.stops).toEqual(["#7f1d1d", "#991b1b", "#b91c1c"]);
    expect(themeOf("nope").id).toBe("soe");
    expect(themeOf(undefined).id).toBe("soe");
    expect(themeVars("soe")).toMatchObject({ "--gt-1": "#3b1a8c", "--gt-2": "#5b21b6", "--gt-3": "#6d28d9", "--gt-bg": "#1b0b4a" });
  });
  it("keeps white text readable on every stop and the ink readable on white", () => {
    for (const id of THEME_IDS) {
      const t = THEMES[id];
      for (const stop of t.stops) expect(contrast("#ffffff", stop), `${id} ${stop}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast("#ffffff", t.bg), `${id} bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.ink, "#ffffff"), `${id} ink`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.ink2, "#ffffff"), `${id} ink2`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.ink, t.wash), `${id} ink on wash`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("sound effects", () => {
  it("has a short plan for each effect, none longer than two seconds", () => {
    for (const [name, notes] of Object.entries(SFX_PLANS)) {
      expect(notes.length, name).toBeGreaterThan(0);
      expect(Math.max(...notes.map((n) => n.at + n.dur)), name).toBeLessThan(2);
      for (const n of notes) expect(n.gain, name).toBeLessThanOrEqual(1);
    }
  });
});
