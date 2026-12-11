import { Pin, PinOff, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { beatFrom } from "./focus/use-focus";

/**
 * The floating window of Focus and of the Sticky notes (design 9.6). Pin on: Document Picture-in-Picture (Chrome, Edge), which stays above every app.
 * Pin off: a small window of the browser (`window.open`). Where the browser has none or refuses, the window floats inside the page and says why.
 * Only one Picture-in-Picture window exists at a time in a browser: opening another one replaces the first.
 */
export interface FloatSpec { key: string; kind: "focus" | "sticky"; stickyId?: string; pre?: PreWindow }

let specs: FloatSpec[] = [];
const subs = new Set<() => void>();
const emit = () => { specs = [...specs]; subs.forEach((f) => f()); };
/** Call it straight from the click handler (before any await): the window is requested there, while the click still counts as the person's action. */
export const openFloat = (s: FloatSpec) => { if (!specs.some((x) => x.key === s.key)) { specs = [...specs, { ...s, pre: s.pre ?? preopen(!!pipApi(), "float-" + s.key) }]; emit(); } };
export const closeFloat = (key: string) => { if (specs.some((x) => x.key === key)) { specs = specs.filter((x) => x.key !== key); emit(); } };
export const useFloats = (): FloatSpec[] => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => specs, () => specs);
export const isFloating = (list: FloatSpec[], key: string) => list.some((x) => x.key === key);

/** A phone has no room for a window above the page: Focus shows in the corner bar and the notes as a list. */
export const canFloat = (): boolean => typeof window !== "undefined" && !window.matchMedia("(max-width: 639px)").matches;

interface DocPip { requestWindow: (o?: { width?: number; height?: number }) => Promise<Window> }
export const pipApi = (): DocPip | undefined => (window as unknown as { documentPictureInPicture?: DocPip }).documentPictureInPicture;

/** A window asked for in a click handler. Browsers refuse Picture-in-Picture and pop-ups that are asked for later (after an await, in an effect, in a timer). */
export interface PreWindow { pinned: boolean; p: Promise<Window>; host?: { mode: "pip" | "popup"; win: Window; el: HTMLElement }; claimed?: boolean }
const NO_PIP = "no-pip";
const BLOCKED = "popup-blocked";
export function preopen(pinned: boolean, name: string, size: { w: number; h: number } = { w: 300, h: 210 }, from: Window = window): PreWindow {
  const width = Math.max(size.w, 240), height = Math.max(size.h, 120);
  let p: Promise<Window>;
  try {
    if (pinned) {
      // Always the page's own: a Picture-in-Picture window belongs to the window that asked for it and goes when that one closes.
      const api = pipApi();
      p = api ? api.requestWindow({ width, height }) : Promise.reject(new Error(NO_PIP));
    } else {
      const feat = `popup=yes,width=${width},height=${height}`;
      // A Picture-in-Picture window opens no pop-ups of its own: then the page tries.
      const w = from.open("", name, feat) ?? (from === window ? null : window.open("", name, feat));
      p = w ? Promise.resolve(w) : Promise.reject(new Error(BLOCKED));
    }
  } catch (e) { p = Promise.reject(e); }
  p.catch(() => undefined);
  return { pinned, p };
}
const setTitle = (w: Window, t: string): void => { w.document.title = t; };
const reasonOf = (e: unknown): string => {
  console.warn("Cửa sổ nổi không mở được:", e);
  const m = e instanceof Error ? e.message : "";
  if (m === NO_PIP) return "Trình duyệt này không có cửa sổ luôn nổi (cần Chrome hoặc Edge), nên cửa sổ nổi trong trang.";
  if (m === BLOCKED) return "Trình duyệt chặn cửa sổ bật lên, nên cửa sổ nổi trong trang. Cho phép cửa sổ bật lên cho trang này rồi bấm Mở cửa sổ nổi.";
  return "Trình duyệt chưa cho mở cửa sổ riêng, nên cửa sổ đang nổi trong trang. Bấm Mở cửa sổ nổi để thử lại.";
};

/** The look of the page in another window: the theme (classes and attributes of the root) and every style sheet. */
function dress(win: Window, title: string): HTMLElement {
  const d = win.document;
  d.title = title;
  for (const at of Array.from(document.documentElement.attributes)) d.documentElement.setAttribute(at.name, at.value);
  d.body.className = document.body.className;
  d.body.style.margin = "0";
  for (const node of Array.from(document.head.querySelectorAll("link[rel=stylesheet], style"))) {
    if (node instanceof HTMLLinkElement) { const l = d.createElement("link"); l.rel = "stylesheet"; l.href = node.href; d.head.append(l); }
    else d.head.append(node.cloneNode(true));
  }
  const el = d.createElement("div");
  el.id = "float-root";
  d.body.append(el);
  return el;
}

type Host = { mode: "pip" | "popup"; win: Window; el: HTMLElement } | { mode: "inline"; reason: string | null } | null;

/** Pin switch and title of a floating window. */
function Bar({ title, pinned, onPin, onClose, drag, onDouble }: { title: string; pinned: boolean; onPin: (from: Window) => void; onClose?: () => void; drag?: React.HTMLAttributes<HTMLDivElement>; onDouble?: () => void }) {
  return (
    <div className={cn("flex min-h-9 items-center gap-1 border-b border-border-soft px-2 select-none", drag && "cursor-grab touch-none active:cursor-grabbing")} {...drag} onDoubleClick={onDouble ?? drag?.onDoubleClick} data-testid="float-bar">
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">{title}</span>
      <button type="button" onClick={(e) => onPin(e.currentTarget.ownerDocument.defaultView ?? window)} aria-pressed={pinned} aria-label="Ghim luôn nổi" title={pinned ? "Đang ghim: luôn nổi trên mọi app" : "Chưa ghim"} data-testid="float-pin" className={cn("grid size-7 place-items-center rounded-md hover:bg-muted", pinned ? "text-primary" : "text-muted-foreground")}>
        {pinned ? <Pin size={14} aria-hidden /> : <PinOff size={14} aria-hidden />}
      </button>
      {onClose && <button type="button" onClick={onClose} aria-label="Đóng cửa sổ nổi" data-testid="float-close" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted"><X size={14} aria-hidden /></button>}
    </div>
  );
}

export interface Geometry { x: number; y: number; w: number; h: number }

/** One floating window. `children` draws the same content wherever the window ends up. */
export function FloatingWindow({ id, title, geo, collapsed, flush, pre, onGeo, onClose, onBarDouble, children }: { id: string; title: string; geo: Geometry; /** Folded to its bar (inside the page; a window of its own keeps its size). */ collapsed?: boolean; /** No padding: the content paints its own background. */ flush?: boolean; /** The window asked for in the click that opened this one. */ pre?: PreWindow; onGeo?: (g: Geometry) => void; onClose: () => void; onBarDouble?: () => void; children: React.ReactNode }) {
  const [pinned, setPinned] = useState(() => pre?.pinned ?? !!pipApi());
  const [host, setHost] = useState<Host>(null);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(pre);
  const closeRef = useRef(onClose);
  const titleRef = useRef(title);
  const first = useRef(geo);
  useEffect(() => { closeRef.current = onClose; titleRef.current = title; });
  useEffect(() => { if (host && host.mode !== "inline") setTitle(host.win, title); }, [host, title]);

  /** Both buttons run in a click: the new window is asked for here, not in the effect. */
  const reopen = (next: boolean, from: Window = window) => {
    // A click in the floating window itself counts for that window, not for the page: the new window is asked from the window that was clicked.
    pending.current = preopen(next, "ws-float-" + id, first.current, from);
    setPinned(next);
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    const p0 = pending.current;
    if (!p0) { setHost({ mode: "inline", reason: null }); return; }
    let cancelled = false;
    let stopBeat: (() => void) | undefined;
    let onHide: (() => void) | undefined;
    p0.claimed = true;
    p0.p.then((w) => {
      if (cancelled) return;
      if (!p0.host) p0.host = { mode: p0.pinned ? "pip" : "popup", win: w, el: dress(w, titleRef.current) };
      stopBeat = beatFrom(w);
      onHide = () => { if (!cancelled) closeRef.current(); };
      w.addEventListener("pagehide", onHide);
      setHost(p0.host);
    }, (e) => { if (!cancelled) setHost({ mode: "inline", reason: reasonOf(e) }); });
    return () => {
      cancelled = true;
      stopBeat?.();
      if (onHide && p0.host) p0.host.win.removeEventListener("pagehide", onHide);
      p0.claimed = false;
      // A second run right after (React strict mode) takes the same window back; otherwise it goes.
      setTimeout(() => { if (!p0.claimed) p0.p.then((w) => w.close(), () => undefined); }, 0);
      setHost(null);
    };
  }, [pinned, attempt]);

  // A popup stays open after the page is closed, unless it is told to go with it.
  useEffect(() => {
    if (host?.mode !== "popup") return;
    const w = host.win;
    const bye = () => w.close();
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [host]);

  if (!host) return null;
  const bar = <Bar title={title} pinned={pinned} onPin={(w) => reopen(!pinned, w)} onDouble={onBarDouble} />;
  if (host.mode !== "inline") {
    return createPortal(<div className="flex h-dvh min-h-0 flex-col overflow-auto bg-background text-foreground" data-testid="float-external" data-mode={host.mode}>{bar}<div className={cn("min-h-0 flex-1", !flush && "p-3")}>{children}</div></div>, host.el);
  }
  return <InlineWindow flush={flush} collapsed={collapsed} title={title} geo={geo} onGeo={onGeo} reason={host.reason} onRetry={() => reopen(pinned)} pinned={pinned} onPin={() => reopen(!pinned)} onClose={onClose} onBarDouble={onBarDouble}>{children}</InlineWindow>;
}

/** The window inside the page: moved by its bar, resized by its corner. */
function InlineWindow({ title, geo, collapsed, flush, onGeo, reason, onRetry, pinned, onPin, onClose, onBarDouble, children }: { collapsed?: boolean; flush?: boolean; title: string; geo: Geometry; onGeo?: (g: Geometry) => void; reason: string | null; onRetry: () => void; pinned: boolean; onPin: () => void; onClose: () => void; onBarDouble?: () => void; children: React.ReactNode }) {
  const [pos, setPos] = useState({ x: geo.x, y: geo.y });
  const box = useRef<HTMLDivElement>(null);
  const move = useRef<{ dx: number; dy: number } | null>(null);
  const last = useRef(geo);
  useEffect(() => { last.current = { ...geo, ...pos }; });
  const clampX = (x: number) => Math.min(Math.max(0, x), Math.max(0, window.innerWidth - 120));
  const clampY = (y: number) => Math.min(Math.max(0, y), Math.max(0, window.innerHeight - 40));
  const size = useRef({ w: geo.w, h: geo.h });
  useEffect(() => {
    const el = box.current;
    if (!el || !onGeo) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      if (Math.abs(w - size.current.w) < 4 && Math.abs(h - size.current.h) < 4) return;
      size.current = { w, h };
      clearTimeout(t);
      t = setTimeout(() => onGeo({ ...last.current, w, h }), 600);
    });
    ro.observe(el);
    return () => { ro.disconnect(); clearTimeout(t); };
  }, [onGeo]);
  const drag: React.HTMLAttributes<HTMLDivElement> = {
    onPointerDown: (e) => { if ((e.target as HTMLElement).closest("button")) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); move.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; },
    onPointerMove: (e) => { if (move.current) setPos({ x: Math.round(clampX(e.clientX - move.current.dx)), y: Math.round(clampY(e.clientY - move.current.dy)) }); },
    onPointerUp: () => { if (move.current) { move.current = null; onGeo?.({ ...last.current }); } },
    onDoubleClick: onBarDouble,
  };
  return (
    <div ref={box} role="dialog" aria-label={title} data-testid="float-inline" style={{ left: pos.x, top: pos.y, width: geo.w, height: collapsed ? undefined : geo.h }} className={cn("fixed z-40 flex min-w-48 flex-col overflow-hidden rounded-card border border-border bg-card text-card-foreground shadow-xl", !collapsed && "min-h-20 resize")} data-collapsed={collapsed ?? false}>
      <Bar title={title} pinned={pinned} onPin={onPin} onClose={onClose} drag={drag} />
      {!collapsed && <div className={cn("min-h-0 flex-1 overflow-auto", !flush && "p-3")}>{children}</div>}
      {!collapsed && <div className="flex items-center gap-2 border-t border-border-soft px-3 py-1.5 text-[11px] leading-snug text-muted-foreground">{reason && <p className="min-w-0 flex-1" data-testid="float-reason">{reason}</p>}<button type="button" onClick={onRetry} data-testid="float-reopen" className="ml-auto shrink-0 rounded-md px-2 py-1 font-medium text-primary hover:bg-muted">Mở cửa sổ nổi</button></div>}
    </div>
  );
}
