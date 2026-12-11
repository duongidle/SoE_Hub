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
export interface FloatSpec { key: string; kind: "focus" | "sticky"; stickyId?: string }

let specs: FloatSpec[] = [];
const subs = new Set<() => void>();
const emit = () => { specs = [...specs]; subs.forEach((f) => f()); };
export const openFloat = (s: FloatSpec) => { if (!specs.some((x) => x.key === s.key)) { specs = [...specs, s]; emit(); } };
export const closeFloat = (key: string) => { if (specs.some((x) => x.key === key)) { specs = specs.filter((x) => x.key !== key); emit(); } };
export const useFloats = (): FloatSpec[] => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => specs, () => specs);
export const isFloating = (list: FloatSpec[], key: string) => list.some((x) => x.key === key);

/** A phone has no room for a window above the page: Focus shows in the corner bar and the notes as a list. */
export const canFloat = (): boolean => typeof window !== "undefined" && !window.matchMedia("(max-width: 639px)").matches;

interface DocPip { requestWindow: (o?: { width?: number; height?: number }) => Promise<Window> }
const pipApi = (): DocPip | undefined => (window as unknown as { documentPictureInPicture?: DocPip }).documentPictureInPicture;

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

type Host = { mode: "pip" | "popup"; win: Window; el: HTMLElement } | { mode: "inline"; reason: string } | null;

/** Pin switch and title of a floating window. */
function Bar({ title, pinned, onPin, onClose, drag, onDouble }: { title: string; pinned: boolean; onPin: () => void; onClose?: () => void; drag?: React.HTMLAttributes<HTMLDivElement>; onDouble?: () => void }) {
  return (
    <div className={cn("flex min-h-9 items-center gap-1 border-b border-border-soft px-2 select-none", drag && "cursor-grab touch-none active:cursor-grabbing")} {...drag} onDoubleClick={onDouble ?? drag?.onDoubleClick} data-testid="float-bar">
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">{title}</span>
      <button type="button" onClick={onPin} aria-pressed={pinned} aria-label="Ghim luôn nổi" title={pinned ? "Đang ghim: luôn nổi trên mọi app" : "Chưa ghim"} data-testid="float-pin" className={cn("grid size-7 place-items-center rounded-md hover:bg-muted", pinned ? "text-primary" : "text-muted-foreground")}>
        {pinned ? <Pin size={14} aria-hidden /> : <PinOff size={14} aria-hidden />}
      </button>
      {onClose && <button type="button" onClick={onClose} aria-label="Đóng cửa sổ nổi" data-testid="float-close" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted"><X size={14} aria-hidden /></button>}
    </div>
  );
}

export interface Geometry { x: number; y: number; w: number; h: number }

/** One floating window. `children` draws the same content wherever the window ends up. */
export function FloatingWindow({ id, title, geo, collapsed, flush, onGeo, onClose, onBarDouble, children }: { id: string; title: string; geo: Geometry; /** Folded to its bar (inside the page; a window of its own keeps its size). */ collapsed?: boolean; /** No padding: the content paints its own background. */ flush?: boolean; onGeo?: (g: Geometry) => void; onClose: () => void; onBarDouble?: () => void; children: React.ReactNode }) {
  const [pinned, setPinned] = useState(() => !!pipApi());
  const [host, setHost] = useState<Host>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const first = useRef(geo);

  useEffect(() => {
    let cancelled = false;
    let win: Window | null = null;
    let stopBeat: (() => void) | undefined;
    let onHide: (() => void) | undefined;
    const attach = (w: Window, mode: "pip" | "popup") => {
      win = w;
      const el = dress(w, title);
      stopBeat = beatFrom(w);
      onHide = () => { if (!cancelled) closeRef.current(); };
      w.addEventListener("pagehide", onHide);
      setHost({ mode, win: w, el });
    };
    const inline = (reason: string) => { if (!cancelled) setHost({ mode: "inline", reason }); };
    void (async () => {
      const g = first.current;
      try {
        if (pinned) {
          const api = pipApi();
          if (!api) return inline("Trình duyệt này không có cửa sổ luôn nổi (cần Chrome hoặc Edge), nên cửa sổ nổi trong trang.");
          const w = await api.requestWindow({ width: Math.max(g.w, 240), height: Math.max(g.h, 120) });
          if (cancelled) { w.close(); return; }
          attach(w, "pip");
        } else {
          const w = window.open("", "ws-float-" + id, `popup=yes,width=${Math.max(g.w, 240)},height=${Math.max(g.h, 120)}`);
          if (!w) return inline("Trình duyệt chặn cửa sổ bật lên, nên cửa sổ nổi trong trang. Cho phép cửa sổ bật lên cho trang này rồi tắt, bật lại.");
          if (cancelled) { w.close(); return; }
          attach(w, "popup");
        }
      } catch (e) {
        inline(`Không mở được cửa sổ riêng (${e instanceof Error ? e.message : "lỗi lạ"}), nên cửa sổ nổi trong trang.`);
      }
    })();
    return () => {
      cancelled = true;
      stopBeat?.();
      if (win) { if (onHide) win.removeEventListener("pagehide", onHide); win.close(); }
      setHost(null);
    };
  }, [pinned, id, title]);

  // A popup stays open after the page is closed, unless it is told to go with it.
  useEffect(() => {
    if (host?.mode !== "popup") return;
    const w = host.win;
    const bye = () => w.close();
    window.addEventListener("pagehide", bye);
    return () => window.removeEventListener("pagehide", bye);
  }, [host]);

  if (!host) return null;
  const bar = <Bar title={title} pinned={pinned} onPin={() => setPinned((p) => !p)} onDouble={onBarDouble} />;
  if (host.mode !== "inline") {
    return createPortal(<div className="flex h-dvh min-h-0 flex-col overflow-auto bg-background text-foreground" data-testid="float-external" data-mode={host.mode}>{bar}<div className={cn("min-h-0 flex-1", !flush && "p-3")}>{children}</div></div>, host.el);
  }
  return <InlineWindow flush={flush} collapsed={collapsed} title={title} geo={geo} onGeo={onGeo} reason={host.reason} pinned={pinned} onPin={() => setPinned((p) => !p)} onClose={onClose} onBarDouble={onBarDouble}>{children}</InlineWindow>;
}

/** The window inside the page: moved by its bar, resized by its corner. */
function InlineWindow({ title, geo, collapsed, flush, onGeo, reason, pinned, onPin, onClose, onBarDouble, children }: { collapsed?: boolean; flush?: boolean; title: string; geo: Geometry; onGeo?: (g: Geometry) => void; reason: string; pinned: boolean; onPin: () => void; onClose: () => void; onBarDouble?: () => void; children: React.ReactNode }) {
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
    onPointerMove: (e) => { if (move.current) setPos({ x: clampX(e.clientX - move.current.dx), y: clampY(e.clientY - move.current.dy) }); },
    onPointerUp: () => { if (move.current) { move.current = null; onGeo?.({ ...last.current }); } },
    onDoubleClick: onBarDouble,
  };
  return (
    <div ref={box} role="dialog" aria-label={title} data-testid="float-inline" style={{ left: pos.x, top: pos.y, width: geo.w, height: collapsed ? undefined : geo.h }} className={cn("fixed z-40 flex min-w-48 flex-col overflow-hidden rounded-card border border-border bg-card text-card-foreground shadow-xl", !collapsed && "min-h-20 resize")} data-collapsed={collapsed ?? false}>
      <Bar title={title} pinned={pinned} onPin={onPin} onClose={onClose} drag={drag} />
      {!collapsed && <div className={cn("min-h-0 flex-1 overflow-auto", !flush && "p-3")}>{children}</div>}
      {!collapsed && <p className="border-t border-border-soft px-3 py-1.5 text-[11px] leading-snug text-muted-foreground" data-testid="float-reason">{reason}</p>}
    </div>
  );
}
