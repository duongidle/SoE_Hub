import { ChevronLeft } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { NodeType } from "@soe/shared";
import { cn } from "@/lib/utils";
import type { Catalog } from "./api";
import { fold, triggerAppsOf, type AppGroup, type AppItem } from "./apps";
import { AppIcon, appToneKey, toneOf } from "./meta";

/** What the two screens of the trigger picker are called in tests: the app tiles, the way back and one trigger. */
export interface TriggerIds {
  app: (key: string) => string;
  back: string;
}

function AppTile({ g, onOpen, id }: { g: AppGroup; onOpen: () => void; id: string }) {
  const tone = toneOf(appToneKey(g.key));
  return (
    <button
      type="button"
      data-pick-item
      data-testid={id}
      onClick={onOpen}
      className="flex items-center gap-2.5 rounded-[12px] border border-border-soft bg-card px-2.5 py-2 text-left shadow-surface hover:border-primary-border hover:shadow-surface-hover focus-visible:border-primary"
    >
      <span aria-hidden className={cn("inline-flex size-9 shrink-0 items-center justify-center rounded-[10px]", tone.tile)}><AppIcon app={g.key} size={18} /></span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-semibold">{g.label}</span>
        <span className="block truncate text-xs text-muted-foreground">{g.items.length} sự kiện</span>
      </span>
    </button>
  );
}

/**
 * The trigger picker (design module13 16.1): first the app (Datahub, Google Sheet, Quản lý Deal...), then what happens in it. A search (`q`) looks across every app.
 * The same list serves the "Tạo automation" box and the panel that changes a trigger; `renderEvent` draws one trigger the way each screen likes.
 */
export function TriggerPicker({ catalog, exclude, q = "", ids, renderEvent, onBack, tilesClass = "grid grid-cols-2 gap-2", eventsClass = "flex flex-col gap-1" }: { catalog: Catalog | undefined; exclude?: NodeType; q?: string; ids: TriggerIds; renderEvent: (item: AppItem, tag?: string) => ReactNode; /** Told when the person goes back to the apps (the search box takes focus again). */ onBack?: () => void; tilesClass?: string; eventsClass?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const apps = triggerAppsOf(catalog, exclude);
  const current = open ? apps.find((g) => g.key === open) ?? null : null;
  const needle = fold(q.trim());
  if (needle) {
    const hits = apps.flatMap((g) => g.items).filter((i) => fold(`${i.label} ${i.description} ${i.appLabel}`).includes(needle));
    return hits.length === 0 ? <p className="px-2 py-3 text-xs text-muted-foreground">Không có bước khớp.</p> : <div className={eventsClass}>{hits.map((i) => renderEvent(i, i.appLabel))}</div>;
  }
  if (current) {
    return (
      <div className="flex flex-col gap-2">
        <button type="button" data-pick-item data-testid={ids.back} onClick={() => { setOpen(null); onBack?.(); }} className="flex items-center gap-1 self-start rounded-md px-1 py-1 text-sm font-semibold hover:bg-primary-soft focus-visible:bg-primary-soft">
          <ChevronLeft size={16} aria-hidden /> {current.label}
        </button>
        <div className={eventsClass}>{current.items.map((i) => renderEvent(i))}</div>
      </div>
    );
  }
  if (apps.length === 0) return <p className="px-2 py-3 text-xs text-muted-foreground">Không có bước khớp.</p>;
  return <div className={tilesClass}>{apps.map((g) => <AppTile key={g.key} g={g} id={ids.app(g.key)} onOpen={() => setOpen(g.key)} />)}</div>;
}
