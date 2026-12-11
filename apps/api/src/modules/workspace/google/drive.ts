import type { Executor } from "@soe/db";
import type { Config } from "../../../config";
import { googleApi, googleConfigured } from "./client";
import { accessTokenFor, getLink, hasDriveScope } from "./link";

/** Google Drive links (design module10 3.10): the id inside a link, the kind of file for the icon, and the name read from Google when the person can. */
const DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com"]);

export function isDriveUrl(u: URL): boolean {
  return u.protocol === "https:" && DRIVE_HOSTS.has(u.hostname);
}

/** The file id of a Drive or Docs link, or null (a link to a folder gives the folder id). */
export function driveIdOf(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!isDriveUrl(u)) return null;
  const m = /\/(?:file\/d|document\/d|spreadsheets\/d|presentation\/d|forms\/d|folders|drawings\/d)\/([A-Za-z0-9_-]{10,})/.exec(u.pathname);
  if (m) return m[1]!;
  const q = u.searchParams.get("id");
  return q && /^[A-Za-z0-9_-]{10,}$/.test(q) ? q : null;
}

export const DRIVE_KINDS = ["docs", "sheets", "slides", "forms", "pdf", "folder", "image", "video", "file"] as const;
export type DriveKind = (typeof DRIVE_KINDS)[number];
export function driveKindOf(mime: string | null | undefined): DriveKind {
  const m = mime ?? "";
  if (m === "application/vnd.google-apps.document" || m.includes("wordprocessingml") || m === "application/msword") return "docs";
  if (m === "application/vnd.google-apps.spreadsheet" || m.includes("spreadsheetml") || m === "application/vnd.ms-excel") return "sheets";
  if (m === "application/vnd.google-apps.presentation" || m.includes("presentationml") || m === "application/vnd.ms-powerpoint") return "slides";
  if (m === "application/vnd.google-apps.form") return "forms";
  if (m === "application/pdf") return "pdf";
  if (m === "application/vnd.google-apps.folder") return "folder";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  return "file";
}

export interface DriveLinkInfo { url: string; resolved: boolean; name: string | null; drive_file_id: string | null; mime: string | null; icon: DriveKind | null }

/**
 * Pasting a link: the name of the file, its type and icon when the person has linked Drive and may see the file. Never an error for the person: no link, no
 * permission, a file that is gone, or Google being down all give `resolved: false` and the plain link (design 3.10).
 */
export async function resolveDriveLink(db: Executor, cfg: Config, userId: string, raw: string): Promise<DriveLinkInfo> {
  const plain: DriveLinkInfo = { url: raw.trim(), resolved: false, name: null, drive_file_id: driveIdOf(raw), mime: null, icon: null };
  if (!plain.drive_file_id || !googleConfigured(cfg)) return plain;
  try {
    const link = await getLink(db, userId);
    if (!link || link.status !== "ok" || !link.drive_on || !hasDriveScope(link.scopes)) return plain;
    const meta = await googleApi(cfg).driveFile(await accessTokenFor(db, cfg, userId), plain.drive_file_id);
    if (!meta?.name) return plain;
    return { ...plain, resolved: true, name: meta.name.slice(0, 200), mime: meta.mimeType, icon: driveKindOf(meta.mimeType) };
  } catch {
    return plain;
  }
}
