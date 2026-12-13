import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Chỗ đăng ký của bảng lệnh Ctrl+K (module 10 mục 9.7). Module nào cũng thêm được:
 *  - `useSource`: một nguồn kết quả (trang, tìm trên server...) có `items` (lọc ngay) hoặc `search` (hỏi server);
 *  - `useCommands`: lệnh. Lệnh có mã trong `SHORTCUT_DEFS` thì chạy được bằng phím của mã đó khi đang đăng ký.
 * Hai nơi đăng ký cùng một mã lệnh: nơi đăng ký sau thắng (trang Workhub đè lệnh chung của Shell), gỡ ra thì lệnh cũ trở lại.
 */
export interface PaletteItem {
  id: string;
  label: string;
  detail?: string;
  icon?: LucideIcon;
  /** Chữ thêm để tìm ra (không hiện). */
  keywords?: string;
  /** Có thì chọn là đi tới địa chỉ này và nhớ vào "Gần đây". */
  href?: string;
  run?: () => void;
  /** Tên nhóm hiện trên đầu cụm kết quả (không có: tên của nguồn). */
  group?: string;
  /** Loại kết quả (khoá của `home.search`: deal, task, article...) để chọn biểu tượng và màu. */
  kind?: string;
  /** Nút lọc nhanh mà kết quả thuộc về (xem `CHIPS`); thiếu = chỉ hiện ở "Tất cả". */
  chip?: string;
  /** Hai kết quả cùng khoá này là một (một việc đến từ hai nguồn): chỉ giữ cái đầu. */
  dedupe?: string;
}

export interface PaletteSource {
  id: string;
  title: string;
  /** Nhóm nhỏ đứng trước (trang 20, Workhub 30). */
  order: number;
  items?: () => PaletteItem[];
  /** `chip`: nút lọc nhanh đang chọn ("all" hoặc một mã trong `CHIPS`); nguồn không có loại đó trả mảng rỗng. */
  search?: (q: string, signal: AbortSignal, chip: string) => Promise<PaletteItem[]>;
}

export interface Command {
  id: string;
  label: string;
  run: () => void;
  keywords?: string;
  /** Dòng phụ dưới tên lệnh. */
  detail?: string;
  icon?: LucideIcon;
  /** false: chỉ có trong bảng lệnh, phím tắt không chạy nó (lệnh chung ở trang khác). */
  keys?: boolean;
}

interface State {
  sources: { current: PaletteSource | null }[];
  commands: { current: Command[] }[];
  open: boolean;
  help: boolean;
}
let state: State = { sources: [], commands: [], open: false, help: false };
const subs = new Set<() => void>();
const emit = () => { state = { ...state }; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const snap = () => state;
export const usePaletteState = () => useSyncExternalStore(subscribe, snap, snap);

export const openPalette = () => { state.open = true; state.help = false; emit(); };
export const closePalette = () => { state.open = false; emit(); };
export const openHelp = () => { state.help = true; state.open = false; emit(); };
export const closeHelp = () => { state.help = false; emit(); };

/** Mọi lệnh đang đăng ký (cái sau đè cái trước cùng mã). */
export function allCommands(s: State = state): Command[] {
  const m = new Map<string, Command>();
  for (const e of s.commands) for (const c of e.current) m.set(c.id, c);
  return [...m.values()];
}
export const allSources = (s: State = state): PaletteSource[] => s.sources.flatMap((e) => (e.current ? [e.current] : [])).sort((a, b) => a.order - b.order);

/** Đăng ký một nguồn trong lúc component đang gắn; `null` = chưa đăng ký (chưa đủ quyền...). */
export function useSource(source: PaletteSource | null): void {
  const ref = useRef<PaletteSource | null>(source);
  useEffect(() => { ref.current = source; });
  useEffect(() => {
    state.sources = [...state.sources, ref];
    emit();
    return () => { state.sources = state.sources.filter((e) => e !== ref); emit(); };
  }, []);
  const key = source?.id ?? "";
  useEffect(() => { emit(); }, [key]);
}

/** Đăng ký lệnh trong lúc component đang gắn. `run` luôn là bản mới nhất; bảng lệnh vẽ lại khi danh sách mã hay nhãn đổi. */
export function useCommands(cmds: Command[]): void {
  const ref = useRef<Command[]>(cmds);
  useEffect(() => { ref.current = cmds; });
  useEffect(() => {
    state.commands = [...state.commands, ref];
    emit();
    return () => { state.commands = state.commands.filter((e) => e !== ref); emit(); };
  }, []);
  const sig = cmds.map((c) => `${c.id}|${c.label}|${c.detail ?? ""}|${c.keys === false ? 0 : 1}`).join("¶");
  useEffect(() => { emit(); }, [sig]);
}

/** Hàng "Gần đây" (nhớ trên máy này). */
const RECENT_KEY = "palette-recent";
export interface Recent { id: string; label: string; detail?: string; href: string }
export function readRecent(): Recent[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Recent[]).filter((r) => r && typeof r.href === "string" && typeof r.label === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}
export function pushRecent(r: Recent): void {
  const next = [r, ...readRecent().filter((x) => x.href !== r.href)].slice(0, 8);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* bộ nhớ đầy hay bị chặn: chỉ mất "Gần đây" */ }
}
