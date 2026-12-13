import * as Dialog from "@radix-ui/react-dialog";
import { useNavigate } from "@tanstack/react-router";
import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { isTypingTarget } from "@/lib/search-hotkey";
import { cn } from "@/lib/utils";
import { useKeyOverrides } from "./keys";
import { CHIPS, groupRank, styleOf } from "./filters";
import { fetchRecent, homeSource } from "./home-source";
import { fold, matchScore } from "./match";
import { allCommands, allSources, closePalette, openHelp, openPalette, pushRecent, readRecent, usePaletteState, type PaletteItem, type PaletteSource } from "./registry";
import { commandOfKey, effectiveKeys, keyLabel, keyOfEvent } from "./shortcuts";
import { ShortcutHelp } from "./help";

interface Row extends PaletteItem { group: string; shortcut?: string }
const RECENT_LIMIT = 5;
const PER_GROUP = 8;

/** Phím đang mở hộp thoại, menu hay ô nhập thì phím tắt không chạy. */
function shortcutBlocked(target: EventTarget | null): boolean {
  if (isTypingTarget(target)) return true;
  if (target instanceof HTMLElement && target.closest("[data-no-shortcuts]")) return true;
  return document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"]') !== null;
}

/**
 * Bảng lệnh chung của cả app (module 10 mục 9.7): Ctrl+K (⌘K) mở, gõ để tìm trang, việc Workhub và lệnh (không cần gõ dấu), mũi tên chọn, Enter chạy.
 * Cũng là nơi nghe phím tắt: mỗi lệnh đang đăng ký (`useCommands`) có phím theo `SHORTCUT_DEFS` và phím người dùng đã đổi; `?` mở bảng phím tắt.
 * Gắn một lần ở Shell, khi đã đăng nhập.
 */
export function CommandPalette() {
  const st = usePaletteState();
  const keys = useKeyOverrides();
  const overrides = keys.data;
  const overridesRef = useRef(overrides);
  useEffect(() => { overridesRef.current = overrides; });

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (document.querySelector("[data-palette]")) closePalette(); else openPalette();
        return;
      }
      if (e.defaultPrevented) return;
      if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (shortcutBlocked(e.target)) return;
        e.preventDefault();
        openHelp();
        return;
      }
      const key = keyOfEvent(e);
      if (!key || shortcutBlocked(e.target)) return;
      const id = commandOfKey(key, overridesRef.current);
      const cmd = id ? allCommands().find((c) => c.id === id && c.keys !== false) : undefined;
      if (!cmd) return;
      e.preventDefault();
      cmd.run();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  return (
    <>
      {st.open && <PaletteDialog />}
      <ShortcutHelp />
    </>
  );
}

function PaletteDialog() {
  const nav = useNavigate();
  const st = usePaletteState();
  const keys = useKeyOverrides();
  const [q, setQ] = useState("");
  // The chosen row belongs to the text it was chosen under: a new text starts again at the first row.
  const [pick, setPick] = useState({ q: "", i: 0 });
  const [chip, setChip] = useState("all");
  const [serverRecent, setServerRecent] = useState<Row[]>([]);
  const [remote, setRemote] = useState<{ q: string; rows: Row[]; busy: boolean }>({ q: "", rows: [], busy: false });
  const ran = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const text = q.trim();
  // Recent items the server remembers (the empty box): read once when the box opens; the local list covers what it does not know (pages, commands).
  useEffect(() => { void fetchRecent().then((r) => setServerRecent(r.map((i) => ({ ...i, group: "Gần đây" })))).catch(() => undefined); }, []);

  // The server-side sources: one request per pause in typing; an answer to an older text is dropped.
  useEffect(() => {
    const sources = [homeSource, ...allSources(st)].filter((s) => s.search);
    if (!text || sources.length === 0) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      setRemote((r) => ({ ...r, busy: true }));
      void Promise.all(sources.map(async (s: PaletteSource) => {
        try { return (await s.search!(text, ctl.signal, chip)).map((i): Row => ({ ...i, group: i.group ?? s.title, dedupe: i.dedupe ?? (i.id.startsWith("ws-task:") ? "task:" + i.id.slice(8) : undefined) })); } catch { return []; }
      })).then((all) => { if (!ctl.signal.aborted) setRemote({ q: text, rows: all.flat(), busy: false }); });
    }, 180);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [text, st, chip]);

  const rows = useMemo(() => {
    const shortcuts = effectiveKeys(keys.data);
    const out: Row[] = [];
    const take = (group: string, items: Row[]) => {
      const scored = items.map((i) => ({ i, s: matchScore(text, [i.label, i.detail ?? "", i.keywords ?? ""].join(" ")) })).filter((x) => x.s > 0);
      // A stable sort by score: with no text the order of the source stays.
      scored.sort((a, b) => b.s - a.s);
      const cut = text ? scored.slice(0, PER_GROUP) : scored;
      for (const x of cut) out.push({ ...x.i, group });
    };
    if (!text && chip === "all") {
      const local = readRecent().map((r): Row => ({ id: r.id, label: r.label, detail: r.detail, href: r.href, group: "Gần đây" }));
      const seenHref = new Set<string>();
      for (const r of [...serverRecent, ...local]) if (r.href && !seenHref.has(r.href) && seenHref.size < RECENT_LIMIT) { seenHref.add(r.href); out.push(r); }
    }
    take("Lệnh", allCommands(st).map((c) => ({ id: "cmd:" + c.id, label: c.label, detail: c.detail, kind: "command", keywords: c.keywords, icon: c.icon, group: "Lệnh", run: c.run, shortcut: c.keys === false || !shortcuts[c.id] ? undefined : keyLabel(shortcuts[c.id]!) })));
    for (const s of allSources(st)) if (s.items) take(s.title, s.items().map((i) => ({ ...i, group: s.title })));
    if (text && remote.q === text) {
      const seen = new Set<string>();
      for (const r of remote.rows) if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
    }
    // A quick filter keeps only what belongs to it; one result that came from two sources shows once (the first).
    const filtered = chip === "all" ? out : out.filter((r) => r.chip === chip);
    const keyed = new Set<string>();
    const unique = filtered.filter((r) => { if (!r.dedupe) return true; if (keyed.has(r.dedupe)) return false; keyed.add(r.dedupe); return true; });
    // With text, the groups follow a fixed order (what was searched for, then Trang and Lệnh); without text the order of the sources stays.
    return text ? unique.map((r, n) => ({ r, n })).sort((a, b) => groupRank(a.r.group) - groupRank(b.r.group) || a.n - b.n).map((x) => x.r) : unique;
  }, [text, st, keys.data, remote, chip, serverRecent]);

  const active = pick.q === text ? Math.max(0, Math.min(pick.i, rows.length - 1)) : 0;
  const setActive = (f: number | ((a: number) => number)) => setPick({ q: text, i: typeof f === "function" ? f(active) : f });
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [active]);

  const choose = (r: Row) => {
    ran.current = true;
    closePalette();
    if (r.href) {
      pushRecent({ id: r.id, label: r.label, detail: r.detail, href: r.href });
      void nav({ href: r.href });
    } else r.run?.();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === "Tab" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const at = CHIPS.findIndex((c) => c.id === chip);
      setChip(CHIPS[(at + (e.shiftKey ? -1 : 1) + CHIPS.length) % CHIPS.length]!.id);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const r = rows[active];
      if (r) choose(r);
    }
  };
  // Group headers: the first row of each group.
  const header = (i: number) => (i === 0 || rows[i - 1]!.group !== rows[i]!.group ? rows[i]!.group : null);
  const waiting = !!text && (remote.busy || remote.q !== text);

  return (
    <Dialog.Root open onOpenChange={(o) => !o && closePalette()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay-fade fixed inset-0 z-[70] bg-overlay backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          data-palette
          data-testid="palette"
          onCloseAutoFocus={(e) => { if (ran.current) e.preventDefault(); }}
          className="fade-up fixed left-1/2 top-2 z-[70] flex max-h-[85dvh] w-[calc(100vw-1rem)] max-w-[640px] -translate-x-1/2 flex-col overflow-hidden rounded-[20px] border border-border bg-card shadow-lg sm:top-[12vh]"
        >
          <Dialog.Title className="sr-only">Bảng lệnh</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-border-soft px-4">
            <Search size={16} aria-hidden className="shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKey}
              role="combobox"
              aria-expanded
              aria-controls="palette-list"
              aria-activedescendant={rows[active] ? `palette-${active}` : undefined}
              aria-label="Tìm trang, việc hay lệnh"
              placeholder="Tìm deal, việc, bài viết, người, trang hay lệnh"
              data-testid="palette-input"
              className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-faint"
            />
          </div>
          <div role="tablist" aria-label="Lọc nhanh" className="no-scrollbar mx-4 my-2.5 flex w-fit shrink-0 max-w-[calc(100%-2rem)] gap-0.5 overflow-x-auto rounded-[10px] bg-track p-[3px]" data-testid="palette-chips">
            {CHIPS.map((c) => (
              <button key={c.id} type="button" role="tab" tabIndex={-1} aria-selected={c.id === chip} data-testid={`palette-chip-${c.id}`} onClick={() => setChip(c.id)}
                className={cn("h-7 shrink-0 rounded-lg px-3 text-xs transition-colors", c.id === chip ? "bg-card font-medium text-foreground shadow-[0_1px_2px_rgba(30,27,58,0.1)]" : "text-muted-foreground hover:text-foreground")}>{c.label}</button>
            ))}
          </div>
          <div ref={list} id="palette-list" role="listbox" aria-label="Kết quả" className="contain-scroll-y min-h-0 flex-1 overflow-y-auto p-2" data-testid="palette-list">
            {rows.map((r, i) => {
              const h = header(i);
              const Icon = r.icon;
              return (
                <div key={`${r.group}:${r.id}`} role="presentation">
                  {h && <div className="px-2 pb-1 pt-2 text-xs text-muted-foreground">{h}</div>}
                  <div
                    id={`palette-${i}`}
                    role="option"
                    aria-selected={i === active}
                    data-testid="palette-item"
                    onMouseMove={() => i !== active && setActive(i)}
                    onClick={() => choose(r)}
                    className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm sm:min-h-9", i === active ? "bg-primary-soft text-foreground" : "text-foreground")}
                  >
                    {r.kind ? (() => { const k = styleOf(r.kind); return <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg", k.tone)}><k.icon size={14} /></span>; })() : Icon && <Icon size={16} aria-hidden className="shrink-0 text-muted-foreground" />}
                    <span className="min-w-0 flex-1 truncate">{r.label}</span>
                    {r.detail && <span className="max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">{r.detail}</span>}
                    {r.shortcut && <kbd className="shrink-0 rounded border border-border bg-muted px-1.5 font-mono text-xs text-muted-foreground">{r.shortcut}</kbd>}
                    {i === active && !r.shortcut && <CornerDownLeft size={13} aria-hidden className="hidden shrink-0 text-faint sm:block" />}
                  </div>
                </div>
              );
            })}
            {rows.length === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground" data-testid="palette-empty" role="status">{waiting ? "Đang tìm..." : fold(text) ? `Không có gì khớp "${text}"` : "Chưa có gì để chọn"}</p>}
            {rows.length > 0 && waiting && <p className="px-3 py-2 text-xs text-muted-foreground" role="status">Đang tìm thêm...</p>}
          </div>
          <div className="hidden items-center gap-4 border-t border-border-soft px-4 py-2 text-xs text-muted-foreground sm:flex" aria-hidden>
            <span>↑↓ chọn</span><span>Enter mở</span><span>Tab đổi nhóm</span><span className="ml-auto">Gõ không dấu cũng được</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
