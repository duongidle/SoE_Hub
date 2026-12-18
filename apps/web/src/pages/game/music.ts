// Background music of a game (design module14, "nhạc và theme"): three slots, each an uploaded file, a link to an audio file or a YouTube video.
// The server keeps the rules (`normalizeMusic` in apps/api/src/modules/form/config.ts); this file only reads what a person pastes, so the editor can show it and play it.

export const MUSIC_SLOTS = ["lobby", "question", "podium"] as const;
export type MusicSlot = (typeof MUSIC_SLOTS)[number];
export const SLOT_LABEL: Record<MusicSlot, string> = { lobby: "Sảnh chờ", question: "Lúc trả lời câu hỏi", podium: "Bục vinh danh" };

export type Music = { kind: "file"; file_id: string; name?: string } | { kind: "url"; url: string } | { kind: "youtube"; video_id: string; start?: number };
export interface GameSettings { theme?: string; music?: Partial<Record<MusicSlot, Music | null>>; access?: string; fields?: { key: string; label?: string; required: boolean }[] }

export const AUDIO_MAX_BYTES = 10 * 1024 * 1024;
const BY_EXT: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", oga: "audio/ogg" };

/** The content type to upload an audio file with (taken from the extension: browsers disagree on M4A), or null when it is not MP3, M4A or OGG. */
export function audioTypeOf(f: { name: string }): string | null {
  const ext = f.name.toLowerCase().split(".").pop() ?? "";
  return BY_EXT[ext] ?? null;
}
export function audioProblem(f: { name: string; size: number }): string | null {
  if (!audioTypeOf(f)) return "Tệp phải là MP3, M4A hoặc OGG.";
  if (f.size > AUDIO_MAX_BYTES) return "Tệp tối đa 10 MB.";
  return null;
}

/** The video id (and the start second) of a YouTube link: watch, youtu.be, shorts, embed, live, music.youtube.com. */
export function parseYoutube(raw: string): { video_id: string; start?: number } | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts[0] === "watch") id = u.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(parts[0] ?? "")) id = parts[1] ?? null;
  } else return null;
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const t = u.searchParams.get("t") ?? u.searchParams.get("start");
  const start = t && /^\d{1,5}$/.test(t) ? Number(t) : t ? Number(/(\d+)h/.exec(t)?.[1] ?? 0) * 3600 + Number(/(\d+)m/.exec(t)?.[1] ?? 0) * 60 + Number(/(\d+)s/.exec(t)?.[1] ?? 0) : 0;
  return start > 0 && start <= 43200 ? { video_id: id, start } : { video_id: id };
}

/** What a pasted link means: a YouTube video, a link to an audio file, or a message saying why not. */
export function parseMusicLink(raw: string): { ok: true; music: Music } | { ok: false; message: string } {
  const text = raw.trim();
  if (!text) return { ok: false, message: "Chưa có link." };
  const yt = parseYoutube(text);
  if (yt) return { ok: true, music: { kind: "youtube", ...yt } };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, message: "Link không hợp lệ." };
  }
  if (u.protocol !== "https:") return { ok: false, message: "Link phải bắt đầu bằng https." };
  if (!/\.(mp3|m4a|ogg|oga|opus|aac|wav)$/i.test(u.pathname)) return { ok: false, message: "Link phải là tệp MP3, M4A, OGG hoặc video YouTube." };
  return { ok: true, music: { kind: "url", url: u.toString() } };
}

/** The key of a track: the same key means the same sound, so a new link to the same file does not restart it. */
export const trackKey = (m: Music): string => (m.kind === "file" ? `f:${m.file_id}` : m.kind === "youtube" ? `y:${m.video_id}:${m.start ?? 0}` : `u:${m.url}`);

/** A short name for a slot that is filled. */
export function musicLabel(m: Music): string {
  if (m.kind === "file") return m.name || "Tệp nhạc";
  if (m.kind === "youtube") return `YouTube ${m.video_id}`;
  try {
    const u = new URL(m.url);
    return decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? u.hostname);
  } catch {
    return m.url;
  }
}

/** The message for a YouTube player error code (the IFrame Player API `onError`). */
export function youtubeProblem(code: number): string {
  if (code === 101 || code === 150) return "Video này không cho phép phát nhúng.";
  if (code === 100) return "Không tìm thấy video hoặc video đã ẩn.";
  if (code === 2) return "Link YouTube không hợp lệ.";
  return "Không phát được video này.";
}
