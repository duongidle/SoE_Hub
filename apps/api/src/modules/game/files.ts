import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";
import { GAME_AUDIO_MAX_BYTES, GAME_AUDIO_TYPES, GAME_IMAGE_MAX_BYTES, GAME_IMAGE_TYPES, GAME_MUSIC_SLOTS, gameQuestions, gameSettingsOf, type FormConfig, type GameIssue } from "../form/config";

/**
 * The pictures and music of a game (design module14 4, 14I): a file of the owner or of a co-organiser (anyone who can edit the game may attach a file), uploaded (`ready`), JPEG/PNG/WebP/GIF, at most 5 MB.
 * Runs at publish (it needs the database); the config rules are `checkGame` in `form/config.ts`.
 */
export async function checkGameFiles(db: Executor, uploaders: string[], cfg: FormConfig): Promise<GameIssue[]> {
  const withImage = gameQuestions(cfg).filter((q) => q.image);
  const music = gameSettingsOf(cfg).music;
  const tracks = GAME_MUSIC_SLOTS.flatMap((s) => (music[s]?.kind === "file" ? [{ slot: s, id: (music[s] as { file_id: string }).file_id }] : []));
  if (withImage.length === 0 && tracks.length === 0) return [];
  const ids = [...new Set([...withImage.map((q) => q.image as string), ...tracks.map((t) => t.id)])];
  const r = await db.execute(sql`/*scope:system*/ SELECT id, owner_id, content_type, size_bytes, status FROM files WHERE id = ANY(${`{${ids.join(",")}}`}::uuid[]) AND deleted_at IS NULL`);
  const byId = new Map((r.rows as { id: string; owner_id: string | null; content_type: string; size_bytes: number | string; status: string }[]).map((x) => [x.id, x]));
  const issues: GameIssue[] = [];
  const mayUse = (f: { owner_id: string | null }) => !!f.owner_id && uploaders.includes(f.owner_id);
  for (const q of withImage) {
    const f = byId.get(q.image as string);
    const bad = (code: string, message: string) => issues.push({ code, message: `Câu "${q.label || q.id}": ${message}`, block_id: q.id });
    if (!f || !mayUse(f) || f.status !== "ready") bad("game_image_missing", "ảnh không còn hoặc chưa tải lên xong.");
    else if (!(GAME_IMAGE_TYPES as readonly string[]).includes(f.content_type)) bad("game_image_type", "ảnh phải là JPEG, PNG, WebP hoặc GIF.");
    else if (Number(f.size_bytes) > GAME_IMAGE_MAX_BYTES) bad("game_image_size", "ảnh tối đa 5 MB.");
  }
  const slotName = { lobby: "Sảnh chờ", question: "Lúc trả lời câu hỏi", podium: "Bục vinh danh" } as const;
  for (const t of tracks) {
    const f = byId.get(t.id);
    const bad = (code: string, message: string) => issues.push({ code, message: `Nhạc "${slotName[t.slot]}": ${message}` });
    if (!f || !mayUse(f) || f.status !== "ready") bad("game_music_missing", "tệp không còn hoặc chưa tải lên xong.");
    else if (!(GAME_AUDIO_TYPES as readonly string[]).includes(f.content_type)) bad("game_music_type", "tệp phải là MP3, M4A hoặc OGG.");
    else if (Number(f.size_bytes) > GAME_AUDIO_MAX_BYTES) bad("game_music_size", "tệp tối đa 10 MB.");
  }
  return issues;
}
