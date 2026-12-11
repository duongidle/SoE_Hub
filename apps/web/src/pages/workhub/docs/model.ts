import { idToPath } from "@soe/shared";

/** The documents of a list as the server sends them (`workspace.doc.list|search|get`, design module10 2.5). */
export interface DocText { status: "pending" | "done" | "skipped" | "failed"; truncated: boolean }
export interface DocCan { edit: boolean; download: boolean; new_version: boolean; delete: boolean; set_perms: boolean }
export interface DocItem {
  id: string;
  name: string;
  note: string | null;
  kind: "file" | "drive";
  source: "task" | "upload";
  list_id: string;
  list_name: string;
  task: { id: string; name: string; status: string } | null;
  region: "description" | "result" | null;
  filename: string | null;
  content_type: string | null;
  size_bytes: number | null;
  version: number | null;
  version_count: number;
  drive_url: string | null;
  drive_file_id?: string | null;
  drive_mime?: string | null;
  drive_icon?: string | null;
  uploaded_by: { id: string | null; name: string | null };
  block_download: boolean;
  text: DocText | null;
  can: DocCan;
  created_at: string;
  updated_at: string;
  row_version: number;
  match: "name" | "note" | "task" | "content" | null;
  snippet: string | null;
}
export interface DocVersion { file_id: string; version: number; filename: string; content_type: string; size_bytes: number; note: string | null; uploaded_by: string | null; uploaded_by_name: string | null; created_at: string; is_current: boolean }
export interface PermPerson { user_id: string; full_name: string | null }
export interface DocDetail extends DocItem {
  versions: DocVersion[];
  perms: { hidden: PermPerson[]; viewers: PermPerson[]; editors: PermPerson[] } | null;
}
export interface DocView {
  mode: "inline" | "text" | "link" | "none";
  filename: string | null;
  content_type: string | null;
  version: number | null;
  url: string | null;
  expires_at: string | null;
  text: string | null;
  text_status: DocText["status"] | null;
  text_truncated: boolean;
  can_download: boolean;
}

export interface DocFilters { kind: string; source: string; uploader: string; task: string; section: string; from: string; to: string }
export const NO_FILTERS: DocFilters = { kind: "", source: "", uploader: "", task: "", section: "", from: "", to: "" };
export const isFiltered = (f: DocFilters): boolean => Object.values(f).some(Boolean);

/** The query of `workspace.doc.list`: only what is set. */
export function listParams(listId: string, f: DocFilters): Record<string, string | number> {
  const p: Record<string, string | number> = { list_id: listId, limit: 200 };
  if (f.kind) p.kind = f.kind;
  if (f.source) p.source = f.source;
  if (f.uploader) p.uploader_id = f.uploader;
  if (f.task) p.task_id = f.task;
  if (f.section) p.section_id = f.section;
  if (f.from) p.from = f.from;
  if (f.to) p.to = f.to;
  return p;
}

export const sizeText = (b: number | null): string => (b === null ? "" : b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);

/** The state of the text taken out of a file, as a short label; null when there is nothing to say (done, or a type with no text). */
export function textLabel(t: DocText | null): { label: string; tone: "muted" | "warn" | "bad" } | null {
  if (!t) return null;
  if (t.status === "pending") return { label: "Đang trích văn bản", tone: "muted" };
  if (t.status === "failed") return { label: "Không trích được văn bản", tone: "bad" };
  if (t.status === "done" && t.truncated) return { label: "Chỉ tìm được phần đầu", tone: "warn" };
  return null;
}

/** Retry is offered only for a failed text, to a person who may edit the document. */
export const canRetryText = (d: Pick<DocItem, "kind" | "text" | "can">): boolean => d.kind === "file" && d.text?.status === "failed" && d.can.edit;

/** An excerpt of the search with the words found between « and »: parts to render, the found ones in bold. */
export function snippetParts(s: string | null): { text: string; hit: boolean }[] {
  if (!s) return [];
  const out: { text: string; hit: boolean }[] = [];
  const re = /«([^»]*)»/g;
  let at = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > at) out.push({ text: s.slice(at, m.index), hit: false });
    out.push({ text: m[1]!, hit: true });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push({ text: s.slice(at), hit: false });
  return out;
}

/** Name hits first, then the rest, keeping the server's order inside each group (the server already ranks name above content). */
export const rankByMatch = <T extends { match: DocItem["match"] }>(items: T[]): T[] => [...items.filter((d) => d.match === "name"), ...items.filter((d) => d.match !== "name")];

export const kindLabel = (d: Pick<DocItem, "kind">): string => (d.kind === "drive" ? "Link Drive" : "File");

/** Where a document comes from: attached to a task (the task opens) or uploaded straight to the list. */
export const sourceLabel = (d: Pick<DocItem, "source" | "task">): string => (d.source === "task" && d.task ? `Đính kèm ở việc ${d.task.name}` : d.source === "task" ? "Đính kèm ở một việc bạn không xem được" : "Tải riêng");

/** The address that opens one document of a list in its preview (also what Ctrl+K opens). */
export const docHref = (listId: string, docId: string): string => `/workhub?list=${idToPath(listId)}&tab=tl&td=${idToPath(docId)}`;

export const isImage = (type: string | null): boolean => !!type && type.startsWith("image/");

/** Short date and time of a version in the history. */
export function whenText(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
