// Pure rules of the Google links (no screen, no network): which text is a Drive link, what the Picker sends back, what Google tells the settings page.
const DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com", "sheets.google.com", "slides.google.com", "forms.google.com"]);
/** True for a link to a file or folder of Google Drive / Docs / Sheets / Slides / Forms (the only links worth asking the server about). */
export function isDriveLink(text: string): boolean {
  const t = text.trim();
  if (!t || /\s/.test(t) || t.length > 2000) return false;
  let u: URL;
  try { u = new URL(t); } catch { return false; }
  return (u.protocol === "https:" || u.protocol === "http:") && DRIVE_HOSTS.has(u.hostname.toLowerCase());
}

/** The message the server sends back to the settings page after Google: `?google=ok` or `?google_loi=<reason>`; null when the page was opened normally. */
export function googleReturn(search: string): { ok: boolean; message: string } | null {
  const p = new URLSearchParams(search);
  if (p.get("google") === "ok") return { ok: true, message: "Đã nối tài khoản Google." };
  const e = p.get("google_loi");
  if (e !== null) return { ok: false, message: e.trim() || "Không nối được Google." };
  return null;
}

export interface PickedFile { id: string; name: string; url: string; mime: string }
interface PickerDoc { id?: string; name?: string; url?: string; mimeType?: string }

/** What the Picker sends back to the callback → the files chosen; any other action ("cancel", "loaded") is no file (null). */
export function parsePicked(r: { action?: string; docs?: PickerDoc[] } | null | undefined): PickedFile[] | null {
  if (!r || r.action !== "picked") return null;
  const out: PickedFile[] = [];
  for (const d of r.docs ?? []) if (d.id && d.url) out.push({ id: d.id, name: (d.name ?? "").trim(), url: d.url, mime: d.mimeType ?? "" });
  return out;
}
