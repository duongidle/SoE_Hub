import { ChevronLeft, Search, X } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { NodeType } from "@soe/shared";
import { Button, Input } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import type { Catalog } from "./api";
import { appsOf, fold, searchApps, type AppGroup, type AppItem } from "./apps";
import { AppIcon, appToneKey, GROUP_ICON, NodeIcon, toneOf } from "./meta";

/** What a person picked: a kind of step, or an operation of the registry (the kind `operation.call` with `operation` filled in). */
export interface Pick {
  type: NodeType;
  operation?: string;
}
export const configOfPick = (p: Pick): Record<string, unknown> => (p.operation ? { operation: p.operation } : {});

const TILE = "inline-flex shrink-0 items-center justify-center";

function ItemRow({ item, onPick, onPress, tag }: { item: AppItem; onPick: (p: Pick) => void; onPress?: (e: ReactPointerEvent, item: AppItem) => void; /** The app of the step, printed inside the row (a search crosses every app). */ tag?: string }) {
  const tone = toneOf(appToneKey(item.group));
  return (
    <button
      type="button"
      data-pick-item
      data-testid={item.operation ? `pick-op-${item.operation}` : `pick-${item.type}`}
      onClick={() => onPick({ type: item.type, operation: item.operation })}
      onPointerDown={onPress ? (e) => onPress(e, item) : undefined}
      className={cn("flex w-full items-center gap-2.5 rounded-[10px] px-2 py-1.5 text-left hover:bg-primary-soft focus-visible:bg-primary-soft", onPress && "cursor-grab touch-none select-none")}
    >
      <span aria-hidden className={cn(TILE, "size-8 rounded-[9px]", tone.tile)}>{item.operation ? <AppIcon app={item.app} size={16} /> : <NodeIcon type={item.type} group={item.group} size={16} />}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{item.label}</span>
        <span className="flex items-baseline gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate" title={item.description}>{item.description}</span>
          {tag ? <span className="shrink-0 rounded bg-muted px-1.5 text-[11px] text-faint" data-testid="pick-app-tag">{tag}</span> : null}
        </span>
      </span>
    </button>
  );
}

function AppTile({ g, onOpen, wide }: { g: AppGroup; onOpen: () => void; wide?: boolean }) {
  const tone = toneOf(appToneKey(g.key));
  return (
    <button
      type="button"
      data-pick-item
      data-testid={`app-${g.key}`}
      onClick={onOpen}
      className={cn("flex items-center gap-2.5 rounded-[12px] border border-border-soft bg-card px-2.5 py-2 text-left shadow-surface hover:border-primary-border hover:shadow-surface-hover focus-visible:border-primary", wide && "col-span-2")}
    >
      <span aria-hidden className={cn(TILE, "size-9 rounded-[10px]", tone.tile)}><AppIcon app={g.key} size={18} /></span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold">{g.label}</span>
        <span className="block truncate text-xs text-muted-foreground">{g.items.length} thao tác</span>
      </span>
    </button>
  );
}

/** The old flat list, kept for the triggers ("Khi nào chạy" is one group). */
function TriggerList({ catalog, exclude, onPick, q }: { catalog: Catalog | undefined; exclude?: NodeType; onPick: (p: Pick) => void; q: string }) {
  const needle = fold(q.trim());
  const nodes = (catalog?.nodes ?? []).filter((n) => n.group === "trigger" && n.type !== exclude && (!needle || fold(n.label + " " + n.description).includes(needle)));
  if (nodes.length === 0) return <p className="px-2 py-3 text-xs text-muted-foreground">Không có bước khớp.</p>;
  return (
    <section className="flex flex-col">
      <h4 className="flex items-center gap-1.5 px-2 pb-1 text-xs font-semibold text-muted-foreground">{(() => { const GI = GROUP_ICON.trigger; return GI ? <GI size={13} aria-hidden /> : null; })()}{catalog?.groups.find((g) => g.key === "trigger")?.label}</h4>
      {nodes.map((n) => <ItemRow key={n.type} item={{ type: n.type, label: n.label, description: n.description.split(/(?<=[.!?])\s/)[0] ?? "", group: n.group, app: n.group, appLabel: "" }} onPick={onPick} />)}
    </section>
  );
}

/**
 * The step picker (13J-D): first the apps (a tile each: icon, name, number of operations; "Điều kiện và lặp" stands apart on top), a click on an app shows its operations,
 * and the search box on top looks across every app. Keyboard: arrows move, Enter picks, Backspace in an empty search box goes back to the apps, Esc closes.
 * The same component is the side panel's list and the tray's (`onPress`: a press on an operation starts carrying it).
 */
export function StepList({ catalog, triggers, onPick, exclude, onPress, onClose, autoFocus = true }: { catalog: Catalog | undefined; triggers: boolean; onPick: (p: Pick) => void; exclude?: NodeType; /** The tray: a press on an operation starts carrying it (the click itself does nothing). */ onPress?: (e: ReactPointerEvent, item: AppItem) => void; onClose?: () => void; autoFocus?: boolean }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { apps, logic } = useMemo(() => appsOf(catalog, exclude), [catalog, exclude]);
  const all = useMemo(() => (logic ? [logic, ...apps] : apps), [logic, apps]);
  const current = open ? all.find((g) => g.key === open) ?? null : null;
  const results = useMemo(() => (q.trim() ? searchApps(all, q) : []), [all, q]);
  const focusables = (): HTMLElement[] => [...(box.current?.querySelectorAll<HTMLElement>("[data-pick-item]") ?? [])];
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose?.(); return; }
    if (e.key === "Backspace" && e.target === input.current && !q && current) { e.preventDefault(); setOpen(null); return; }
    const down = e.key === "ArrowDown" || e.key === "ArrowRight";
    const up = e.key === "ArrowUp" || e.key === "ArrowLeft";
    if (!down && !up) return;
    // Left and right belong to the text while the cursor is in the search box.
    if (e.target === input.current && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
    const list = focusables();
    const at = list.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    if (up && at <= 0) { input.current?.focus(); return; }
    const next = down ? list[at + 1] ?? (at < 0 ? list[0] : undefined) : list[at - 1];
    next?.focus();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="node-list" onKeyDown={onKey}>
      <div className="relative">
        <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
        <Input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder={triggers ? "Tìm bước" : "Tìm thao tác trong mọi ứng dụng"} aria-label="Tìm bước" className="!min-h-9 !pl-8 !text-[13px]" autoFocus={autoFocus} />
      </div>
      <div ref={box} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
        {triggers ? (
          <TriggerList catalog={catalog} exclude={exclude} onPick={onPick} q={q} />
        ) : q.trim() ? (
          results.length === 0 ? <p className="px-2 py-3 text-xs text-muted-foreground">Không có bước khớp.</p> : results.map((i) => (
            <ItemRow key={i.operation ?? i.type} item={i} onPick={onPick} onPress={onPress} tag={i.appLabel} />
          ))
        ) : current ? (
          <>
            <button type="button" data-pick-item data-testid="app-back" onClick={() => { setOpen(null); input.current?.focus(); }} className="flex items-center gap-1 self-start rounded-md px-1 py-1 text-sm font-semibold hover:bg-primary-soft focus-visible:bg-primary-soft">
              <ChevronLeft size={16} aria-hidden /> {current.label}
            </button>
            {current.items.map((i) => <ItemRow key={i.operation ?? i.type} item={i} onPick={onPick} onPress={onPress} />)}
          </>
        ) : (
          <>
            {logic && <AppTile g={logic} wide onOpen={() => setOpen(logic.key)} />}
            {apps.length === 0 && !logic && <p className="px-2 py-3 text-xs text-muted-foreground">Không có bước khớp.</p>}
            <div className="grid grid-cols-2 gap-2">{apps.map((g) => <AppTile key={g.key} g={g} onOpen={() => setOpen(g.key)} />)}</div>
          </>
        )}
      </div>
    </div>
  );
}

/** The side panel that shows the step list: where a new step goes, or what to change a step into. */
export function PickerPanel({ title, catalog, triggers, exclude, onPick, onClose }: { title: string; catalog: Catalog | undefined; triggers: boolean; exclude?: NodeType; onPick: (p: Pick) => void; onClose: () => void }) {
  return (
    <aside aria-label={title} data-testid="picker-panel" className="flex h-full w-[380px] shrink-0 flex-col gap-3 overflow-hidden border-l border-border-soft bg-card p-4">
      <header className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <Button variant="ghost" className="!px-2" aria-label="Đóng" onClick={onClose}><X size={18} aria-hidden /></Button>
      </header>
      <StepList catalog={catalog} triggers={triggers} exclude={exclude} onPick={onPick} onClose={onClose} />
    </aside>
  );
}
