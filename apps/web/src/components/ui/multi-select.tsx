// A box that picks many of a long list (a table with 20 to 70 columns): the chosen ones are small tags in the box, a click opens a list with a search (no accents needed),
// ticks, "Chọn tất cả" and "Bỏ chọn". The chosen come first when it opens; what cannot be used is dimmed, last, with the reason in a tip.
import { ChevronDown, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Popover } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface MultiItem { id: string; label: string; icon?: React.ReactNode; /** Cannot be picked. */ disabled?: boolean; /** Why (shown in a tip). */ reason?: string | null }
const plain = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
const TAGS = 8; // tags shown in the box (about two rows); the rest is "+N"

export function MultiSelect({ items, value, onChange, label, testid, placeholder = "Chọn…" }: { items: MultiItem[]; value: string[]; onChange: (ids: string[]) => void; label: string; testid?: string; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const [order, setOrder] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i] as const)), [items]);
  const chosen = value.filter((id) => byId.has(id));
  const usable = items.filter((i) => !i.disabled);
  // the order is fixed while the list is open (a tick must not make a row jump): chosen first, then the rest, then what cannot be used
  const setOpenFresh = (o: boolean) => {
    if (o) {
      const on = new Set(value);
      setOrder([...items.filter((i) => !i.disabled && on.has(i.id)), ...items.filter((i) => !i.disabled && !on.has(i.id)), ...items.filter((i) => i.disabled)].map((i) => i.id));
      setQ(""); setActive(0);
    }
    setOpen(o);
  };
  const shown = useMemo(() => {
    const n = plain(q.trim());
    const list = order.map((id) => byId.get(id)).filter((i): i is MultiItem => !!i);
    return n ? list.filter((i) => plain(i.label).includes(n)) : list;
  }, [order, byId, q]);
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const onKey = (e: React.KeyboardEvent) => {
    const cur = shown[active];
    if (e.key === "ArrowDown") setActive((a) => Math.min(shown.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if ((e.key === "Enter" || (e.key === " " && q === "")) && cur) { if (!cur.disabled) toggle(cur.id); }
    else if (e.key === "Escape") setOpen(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  useEffect(() => { document.querySelector(`[data-ms-active="true"]`)?.scrollIntoView({ block: "nearest" }); }, [active, open]);

  const trigger = (
    <div role="combobox" aria-expanded={open} aria-haspopup="listbox" aria-label={label} tabIndex={0} data-testid={testid}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") { e.preventDefault(); setOpenFresh(true); } }}
      className="flex min-h-10 w-full cursor-pointer items-start gap-2 rounded-[9px] border border-border bg-card px-2 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1 overflow-hidden" style={{ maxHeight: "4.25rem" }}>
        {chosen.length === 0 && <span className="px-1 py-0.5 text-muted-foreground">{placeholder}</span>}
        {chosen.slice(0, TAGS).map((id) => {
          const it = byId.get(id)!;
          return (
            <span key={id} className="inline-flex max-w-[11rem] items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium" data-testid="ms-tag">
              {it.icon && <span className="shrink-0 text-muted-foreground">{it.icon}</span>}
              <span className="truncate">{it.label}</span>
              <span role="button" aria-label={"Bỏ " + it.label} className="shrink-0 cursor-pointer rounded text-muted-foreground hover:text-foreground" onClick={(e) => { e.stopPropagation(); toggle(id); }}><X size={12} aria-hidden /></span>
            </span>
          );
        })}
        {chosen.length > TAGS && <span className="px-1 text-xs font-medium text-muted-foreground" data-testid="ms-more">+{chosen.length - TAGS}</span>}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5 pt-0.5 text-xs text-muted-foreground"><span className="tabular-nums" data-testid="ms-count">{chosen.length}/{usable.length}</span><ChevronDown size={14} aria-hidden /></span>
    </div>
  );
  return (
    <Popover trigger={trigger} label={label} open={open} onOpenChange={setOpenFresh} width="w-[var(--radix-popover-trigger-width)] min-w-72" className="flex flex-col !overflow-hidden !p-2" onOpenAutoFocus={(e) => { e.preventDefault(); input.current?.focus(); }}>
      <div onKeyDown={onKey} className="flex min-h-0 flex-1 flex-col gap-2" data-testid="ms-list">
        <div className="relative shrink-0">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setActive(0); }} aria-label={"Tìm trong " + label.toLowerCase()} placeholder="Tìm" autoComplete="off" data-testid="ms-search"
            className="h-9 w-full rounded-lg border border-border bg-card pl-8 pr-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary" />
        </div>
        <div role="listbox" aria-multiselectable aria-label={label} className="contain-scroll-y flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto" style={{ maxHeight: 280 }}>
          {shown.length === 0 && <p className="m-0 px-2 py-3 text-sm text-muted-foreground">Không có kết quả khớp.</p>}
          {shown.map((it, i) => {
            const on = value.includes(it.id);
            const row = (
              <button type="button" role="option" aria-selected={on} aria-disabled={it.disabled || undefined} data-ms-active={i === active} data-testid="ms-option" onMouseMove={() => setActive(i)} onClick={() => { if (!it.disabled) toggle(it.id); }}
                className={cn("flex min-h-9 w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm", i === active && "bg-muted", it.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer")}>
                <input type="checkbox" readOnly tabIndex={-1} aria-hidden checked={on} disabled={it.disabled} className="pointer-events-none size-4 shrink-0 accent-primary" />
                {it.icon && <span className="shrink-0 text-muted-foreground">{it.icon}</span>}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
              </button>
            );
            return it.disabled && it.reason ? <Tip key={it.id} label={it.reason} side="left">{row}</Tip> : <div key={it.id}>{row}</div>;
          })}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border-soft pt-2">
          <button type="button" className="min-h-9 cursor-pointer rounded-lg px-2 text-sm font-medium text-primary hover:bg-muted" onClick={() => onChange([...new Set([...value, ...usable.map((i) => i.id)])])} data-testid="ms-all">Chọn tất cả</button>
          <button type="button" className="min-h-9 cursor-pointer rounded-lg px-2 text-sm text-muted-foreground hover:bg-muted" onClick={() => onChange([])} data-testid="ms-none">Bỏ chọn</button>
        </div>
      </div>
    </Popover>
  );
}
