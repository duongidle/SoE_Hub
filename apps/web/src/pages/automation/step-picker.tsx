import { Search, X } from "lucide-react";
import { useState, type PointerEvent as ReactPointerEvent } from "react";
import type { NodeType } from "@soe/shared";
import { Button, Input } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import type { Catalog, CatalogNode } from "./api";
import { GROUP_ICON, NodeIcon, toneOf } from "./meta";

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");

/** The list of steps by group, with a search box, drawn in the side panel (and in the "Tạo automation" box for triggers). */
export function StepList({ catalog, triggers, onPick, exclude, onPress, autoFocus = true }: { catalog: Catalog | undefined; triggers: boolean; onPick: (t: NodeType) => void; exclude?: NodeType; /** The tray: a press on a kind starts carrying it (the click itself does nothing). */ onPress?: (e: ReactPointerEvent, n: CatalogNode) => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const needle = fold(q.trim());
  const nodes = (catalog?.nodes ?? []).filter((n) => (n.group === "trigger") === triggers && n.type !== exclude && (!needle || fold(n.label + " " + n.description).includes(needle)));
  const ORDER = ["trigger", "data", "deal", "workhub", "form", "notify", "logic", "external", "code", "operation"];
  const groups = (catalog?.groups ?? []).filter((g) => nodes.some((n) => n.group === g.key)).sort((a, b) => (ORDER.indexOf(a.key) + 99) % 99 - (ORDER.indexOf(b.key) + 99) % 99);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="node-list">
      <div className="relative">
        <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm bước" aria-label="Tìm bước" className="!min-h-9 !pl-8 !text-[13px]" autoFocus={autoFocus} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
        {groups.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">Không có bước khớp.</p>}
        {groups.map((g) => {
          const GI = GROUP_ICON[g.key];
          return (
            <section key={g.key} className="flex flex-col">
              <h4 className="flex items-center gap-1.5 px-2 pb-1 text-xs font-semibold text-muted-foreground">{GI && <GI size={13} aria-hidden />}{g.label}</h4>
              {nodes.filter((n) => n.group === g.key).map((n) => {
                return (
                  <button key={n.type} type="button" data-testid={`pick-${n.type}`} onClick={() => onPick(n.type)} onPointerDown={onPress ? (e) => onPress(e, n) : undefined} className={cn("flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left hover:bg-primary-soft", onPress && "cursor-grab touch-none select-none")}>
                    <span aria-hidden className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-[9px]", toneOf(n.group).tile)}><NodeIcon type={n.type} group={n.group} size={16} /></span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium">{n.label}</span>
                      <span className="block truncate text-xs text-muted-foreground" title={n.description}>{n.description.split(/(?<=[.!?])\s/)[0]}</span>
                    </span>
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** The side panel that shows the step list: where a new step goes, or what to change a step into. */
export function PickerPanel({ title, catalog, triggers, exclude, onPick, onClose }: { title: string; catalog: Catalog | undefined; triggers: boolean; exclude?: NodeType; onPick: (t: NodeType) => void; onClose: () => void }) {
  return (
    <aside aria-label={title} data-testid="picker-panel" className="flex h-full w-[380px] shrink-0 flex-col gap-3 overflow-hidden border-l border-border-soft bg-card p-4">
      <header className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <Button variant="ghost" className="!px-2" aria-label="Đóng" onClick={onClose}><X size={18} aria-hidden /></Button>
      </header>
      <StepList catalog={catalog} triggers={triggers} exclude={exclude} onPick={onPick} />
    </aside>
  );
}
