import { ReactRenderer } from "@tiptap/react";
import type { SuggestionKeyDownProps, SuggestionProps } from "@tiptap/suggestion";
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** One line of a menu that opens under the caret ("/" blocks, "@" people, "[[" tasks). */
export interface MenuItem {
  key: string;
  title: string;
  hint?: string;
  icon?: ReactNode;
  [extra: string]: unknown;
}

interface Handle { onKeyDown: (p: SuggestionKeyDownProps) => boolean }

/** The list: arrows move, Enter or Tab picks. Fixed to the viewport next to the caret, kept inside the screen (also at 375px). */
const MenuList = forwardRef<Handle, SuggestionProps<MenuItem, MenuItem>>(function MenuList({ items, command, clientRect }, ref) {
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => setHi(0), [items]);
  // The page or a panel scrolling moves the caret: place the list again.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    window.addEventListener("scroll", again, true);
    window.addEventListener("resize", again);
    return () => { window.removeEventListener("scroll", again, true); window.removeEventListener("resize", again); };
  }, []);
  useLayoutEffect(() => {
    const r = clientRect?.();
    const el = box.current;
    if (!r || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const below = r.bottom + 6 + h <= window.innerHeight - 8;
    setStyle({ top: Math.max(8, below ? r.bottom + 6 : r.top - h - 6), left: Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - w - 8)) });
  }, [clientRect, items, hi, tick]);
  useLayoutEffect(() => { box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [hi]);
  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (items.length === 0) return false;
      if (event.key === "ArrowDown") { setHi((h) => (h + 1) % items.length); return true; }
      if (event.key === "ArrowUp") { setHi((h) => (h + items.length - 1) % items.length); return true; }
      if (event.key === "Enter" || event.key === "Tab") { const it = items[hi]; if (it) command(it); return true; }
      return false;
    },
  }));
  if (items.length === 0) return <div ref={box} style={{ visibility: "hidden" }} className="fixed" />;
  return (
    <div ref={box} style={style} className="fixed z-[200] max-h-72 w-[min(18rem,calc(100vw-16px))] overflow-y-auto rounded-[10px] border border-border bg-card p-1 shadow-lg" role="listbox" aria-label="Gợi ý" data-testid="editor-menu" data-editor-suggest="">
      {items.map((it, i) => (
        <button key={it.key} type="button" role="option" aria-selected={i === hi} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setHi(i)} onClick={() => command(it)} className={cn("flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm sm:min-h-9", i === hi && "bg-primary-soft")}>
          {it.icon && <span className="grid size-6 shrink-0 place-items-center text-muted-foreground" aria-hidden>{it.icon}</span>}
          <span className="min-w-0 flex-1"><span className="block truncate">{it.title}</span>{it.hint && <span className="block truncate text-xs text-muted-foreground">{it.hint}</span>}</span>
        </button>
      ))}
    </div>
  );
});

/** `render` of a Tiptap suggestion: the same list for every trigger. */
export function suggestionRender() {
  let comp: ReactRenderer<Handle, SuggestionProps<MenuItem, MenuItem>> | null = null;
  return {
    onStart: (props: SuggestionProps<MenuItem, MenuItem>) => {
      comp = new ReactRenderer(MenuList, { props, editor: props.editor });
      document.body.appendChild(comp.element);
    },
    onUpdate: (props: SuggestionProps<MenuItem, MenuItem>) => comp?.updateProps(props),
    onKeyDown: (p: SuggestionKeyDownProps) => {
      if (p.event.key === "Escape") { comp?.destroy(); comp?.element.remove(); comp = null; return true; }
      return comp?.ref?.onKeyDown(p) ?? false;
    },
    onExit: () => { comp?.destroy(); comp?.element.remove(); comp = null; },
  };
}
