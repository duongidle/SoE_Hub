import { useQuery, type QueryClient } from "@tanstack/react-query";
import { api, qs } from "./api";

/** Most ids the server takes in one `people.avatar.list` call. */
export const AVATAR_BATCH_MAX = 200;
/** The server's link lives at least an hour; refetch well before it dies. */
export const AVATAR_STALE_MS = 45 * 60_000;
/** A cached link older than this is not used (the link dies at 60 minutes): initials show until the fresh link comes. */
export const AVATAR_MAX_AGE_MS = 55 * 60_000;

type Fetcher = (ids: string[]) => Promise<{ user_id: string; url: string }[]>;

/**
 * Gathers every id asked for in the same tick into one call per 200 ids. Each id resolves to its photo link, or null when the person
 * has none (null is cached too, so a person without a photo is not asked again). A failed call rejects every id of that call.
 */
export function createAvatarBatcher(fetcher: Fetcher) {
  let pending = new Map<string, { resolve: (url: string | null) => void; reject: (e: unknown) => void }[]>();
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const batch = pending;
    pending = new Map();
    const ids = [...batch.keys()];
    for (let i = 0; i < ids.length; i += AVATAR_BATCH_MAX) {
      const chunk = ids.slice(i, i + AVATAR_BATCH_MAX);
      fetcher(chunk).then(
        (items) => {
          const byId = new Map(items.map((it) => [it.user_id, it.url]));
          for (const id of chunk) for (const w of batch.get(id) ?? []) w.resolve(byId.get(id) ?? null);
        },
        (e: unknown) => {
          for (const id of chunk) for (const w of batch.get(id) ?? []) w.reject(e);
        },
      );
    }
  };
  return (id: string): Promise<string | null> =>
    new Promise((resolve, reject) => {
      const waiting = pending.get(id);
      if (waiting) waiting.push({ resolve, reject });
      else pending.set(id, [{ resolve, reject }]);
      if (!scheduled) {
        scheduled = true;
        setTimeout(flush, 0);
      }
    });
}

const loadAvatar = createAvatarBatcher(async (ids) => (await api<{ items: { user_id: string; url: string }[] }>("GET", `/people/avatars${qs({ ids: ids.join(",") })}`)).items);

const avatarKey = (userId: string) => ["avatar", userId] as const;
/** The server refuses the whole call when one id is not a UUID (same rule as its `z.uuid()`), so such an id is never asked for. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isAvatarId = (id: string | undefined): id is string => !!id && UUID.test(id);

/** The cached link when it is young enough to still open, else undefined (treated as unknown). */
export function freshAvatar(data: string | null | undefined, updatedAt: number, now: number): string | null | undefined {
  return data !== undefined && now - updatedAt < AVATAR_MAX_AGE_MS ? data : undefined;
}

/**
 * The photo link of one person (undefined while unknown, null when none). Avatars on one screen share one call. The top bar keeps its
 * query mounted all session, so the link is refetched every 45 minutes while someone looks (and on focus once stale); a link left in the
 * cache past 55 minutes (a hidden tab pauses the timer) is not handed out, so no avatar asks storage with a dead link.
 */
export function useAvatarUrl(userId?: string): string | null | undefined {
  const ok = isAvatarId(userId);
  const q = useQuery({
    queryKey: avatarKey(userId ?? ""),
    queryFn: async () => ({ url: await loadAvatar(userId as string), at: Date.now() }),
    select: (d) => freshAvatar(d.url, d.at, Date.now()),
    enabled: ok,
    staleTime: AVATAR_STALE_MS,
    refetchInterval: AVATAR_STALE_MS,
    retry: 1,
  });
  return ok ? q.data : undefined;
}

/** After I set or remove my photo: forget the cached link so every avatar of mine asks again. */
export const refreshAvatar = (qc: QueryClient, userId: string) => qc.invalidateQueries({ queryKey: avatarKey(userId) });

// ---- picking a new photo (account page) ----------------------------------------------------------
/** Types the server takes (it also checks the first bytes). */
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/webp"];
/** A source photo past this is refused before decoding (the uploaded result is a small 256px square anyway). */
export const AVATAR_SOURCE_MAX_BYTES = 20 * 1024 * 1024;
/** Side of the square that is uploaded. */
export const AVATAR_SIDE = 256;

/** The centred square of a w×h picture: its top-left corner and side. */
export function squareCrop(w: number, h: number): { sx: number; sy: number; side: number } {
  const side = Math.min(w, h);
  return { sx: Math.floor((w - side) / 2), sy: Math.floor((h - side) / 2), side };
}

/** A reason a source photo cannot be used, in plain words; null when it can. */
export function avatarSourceProblem(file: { type: string; size: number }): string | null {
  if (!AVATAR_TYPES.includes(file.type)) return "Chỉ nhận ảnh PNG, JPEG hoặc WebP.";
  if (file.size > AVATAR_SOURCE_MAX_BYTES) return "Ảnh lớn hơn 20 MB. Chọn ảnh nhỏ hơn.";
  return null;
}

const toBlob = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));

/** Draws the centred square of `bitmap` on a new 256×256 canvas; `background` fills it first (JPEG has no transparency: a clear PNG would turn black). */
function drawSquare(bitmap: ImageBitmap, background?: string): HTMLCanvasElement {
  const { sx, sy, side } = squareCrop(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_SIDE;
  canvas.height = AVATAR_SIDE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Trình duyệt không xử lý được ảnh. Thử trình duyệt khác.");
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, AVATAR_SIDE, AVATAR_SIDE);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, AVATAR_SIDE, AVATAR_SIDE);
  return canvas;
}

/**
 * Crops the centred square (turned upright by the photo's EXIF orientation), scales it to 256×256 and encodes it as WebP; where the
 * browser cannot write WebP (Safari) it is drawn again on white and encoded as JPEG. Throws a plain message when the file cannot be read.
 */
export async function prepareAvatar(file: File): Promise<File> {
  const problem = avatarSourceProblem(file);
  if (problem) throw new Error(problem);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("Không đọc được ảnh này. Chọn ảnh PNG, JPEG hoặc WebP khác.");
  }
  try {
    let blob = await toBlob(drawSquare(bitmap), "image/webp");
    if (!blob || blob.type !== "image/webp") blob = await toBlob(drawSquare(bitmap, "#ffffff"), "image/jpeg");
    if (!blob) throw new Error("Không xử lý được ảnh này. Chọn ảnh khác.");
    return new File([blob], blob.type === "image/webp" ? "avatar.webp" : "avatar.jpg", { type: blob.type });
  } finally {
    bitmap.close();
  }
}

/** The server's refusal of a photo, in plain words. */
export function avatarErrorText(code: string | undefined, reason: unknown): string | null {
  if (reason === "avatar_not_image") return "Ảnh phải là PNG, JPEG hoặc WebP.";
  if (reason === "avatar_too_large") return "Ảnh lớn hơn 2 MB. Chọn ảnh nhỏ hơn.";
  if (reason === "avatar_invalid") return "Không dùng được ảnh vừa tải. Chọn lại ảnh.";
  if (reason === "avatar_not_person") return "Tài khoản dịch vụ không đặt được ảnh đại diện.";
  return null;
}
