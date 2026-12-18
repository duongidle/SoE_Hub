// Pure rules of the Google Sheet steps on the page (design module13 16): which steps they are, what a failed call means to the person, which column names can be a variable.

export const SHEET_STEP_TYPES = ["sheet.row.find_one", "sheet.row.create", "sheet.row.update"] as const;
export const isSheetType = (type: string): boolean => type === "trigger.sheet.row_added" || (SHEET_STEP_TYPES as readonly string[]).includes(type);
/** The steps that look a row up by one column. */
export const looksUpByColumn = (type: string): boolean => type === "sheet.row.find_one" || type === "sheet.row.update";
export const writesColumns = (type: string): boolean => type === "sheet.row.create" || type === "sheet.row.update";

export const SHEET_MIME = "application/vnd.google-apps.spreadsheet";
export const isSheetFile = (mime: string): boolean => mime === SHEET_MIME;

/** The key of one tab of one file in a lookup. */
export const sheetKey = (source: unknown, tab: unknown): string => `${typeof source === "string" ? source : ""}:${typeof tab === "number" ? tab : ""}`;

/** The kinds a cell can be written as (the server's list, `as`); the first is what happens with no kind chosen. */
export const CELL_KINDS: { value: string; label: string }[] = [
  { value: "", label: "Tự nhận" },
  { value: "text", label: "Chữ" },
  { value: "number", label: "Số" },
  { value: "boolean", label: "Đúng hoặc sai" },
  { value: "date", label: "Ngày" },
  { value: "datetime", label: "Ngày và giờ" },
];

/** What the person can do about a problem: connect Google, turn Drive on, choose another file, or ask again. */
export type SheetAction = "link" | "drive" | "pick" | "retry" | null;
export interface SheetProblem { text: string; action: SheetAction }

/**
 * A failed call about a file as one sentence and one button, by the error code of the server (never by its text).
 * `mine`: the person picked the file, so it is their Google that must be fixed; else only the one who picked can.
 */
export function sheetProblem(code: string | undefined, message: string, mine: boolean, by: string | null): SheetProblem {
  const who = by ? `Tài khoản Google của ${by}` : "Tài khoản Google của người chọn file";
  switch (code) {
    case "google_not_linked": return mine ? { text: "Chưa nối Google.", action: "link" } : { text: `${who} chưa nối.`, action: null };
    case "google_revoked": return mine ? { text: "Kết nối Google đã bị ngắt.", action: "link" } : { text: `${who} đã bị ngắt.`, action: null };
    case "google_drive_off": return mine ? { text: "Chưa bật Google Drive.", action: "drive" } : { text: `${who} chưa bật Drive.`, action: null };
    case "google_not_configured": return { text: "Máy chủ chưa bật Google.", action: null };
    case "sheet_owner_inactive": return { text: `${by ?? "Người chọn file"} không còn dùng được tài khoản.`, action: "pick" };
    case "sheet_gone": return { text: "Không mở được file. File đã bị xoá hoặc không còn quyền.", action: "pick" };
    case "sheet_source_gone":
    case "not_found": return { text: "File này không còn trong danh sách.", action: "pick" };
    case "sheet_source_forbidden": return { text: "Bạn không dùng được file này.", action: "pick" };
    case "sheet_range": return { text: "Trang tính không còn.", action: null };
    case "sheet_too_big": return { text: "Trang tính quá lớn: tối đa 20.000 dòng và 100 cột.", action: null };
    case "sheet_network":
    case "sheet_busy":
    case "google_error": return { text: "Không tải được từ Google.", action: "retry" };
    default: return { text: message || "Không tải được từ Google.", action: "retry" };
  }
}

/** One line for a trigger or step: "Tên file › Tên trang" while both are known, the file alone otherwise. */
export const sheetLabel = (file: string | null, tab: string | null): string => (file ? (tab ? `${file} › ${tab}` : file) : "…");

/** The column names of a row-1 read that cannot be told apart (the server lists them): shown as one sentence. */
export const duplicateText = (names: string[]): string => `Cột trùng tên: ${names.join(", ")}. Đổi tên ở dòng 1 của trang tính.`;

/** What stops the person from choosing a new file now (Google is off on the server, not linked, cut off, or Drive is off); null: nothing, or not known yet. */
export function googleNotReady(g: { configured: boolean; picker_configured: boolean; linked: boolean; status: string | null; drive_on: boolean } | undefined): SheetProblem | null {
  if (!g) return null;
  if (!g.configured) return { text: "Máy chủ chưa bật Google.", action: null };
  if (!g.picker_configured) return { text: "Máy chủ chưa cài hộp chọn file Google.", action: null };
  if (!g.linked) return { text: "Chưa nối Google.", action: "link" };
  if (g.status === "revoked") return { text: "Kết nối Google đã bị ngắt.", action: "link" };
  if (!g.drive_on) return { text: "Chưa bật Google Drive.", action: "drive" };
  return null;
}
