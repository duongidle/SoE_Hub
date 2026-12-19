import { Plus } from "lucide-react";
import { Button } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { canFloat, closeFloat, isFloating, openFloat, useFloats } from "../floating";
import { StickyCard } from "./sticky-note";
import { useStickies, useStickyActions } from "./use-stickies";

const MAX = 30;

/** "Sticky": every note of mine as a card. On a phone the notes are this list only (no floating window). */
export function StickyScreen() {
  const q = useStickies();
  const a = useStickyActions();
  const floats = useFloats();
  const can = canFloat();
  const notes = q.data ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-sticky">
      <div className="flex items-baseline gap-2">
        <span className="text-xs tabular-nums text-muted-foreground">{notes.length} / {MAX} note</span>
        <span className="flex-1" />
        <Button onClick={() => void a.create({ content: "" })} disabled={notes.length >= MAX} data-testid="sticky-new"><Plus size={15} aria-hidden /> Note trống</Button>
      </div>
      <div className="scroll-room contain-scroll-y min-h-0 flex-1 overflow-y-auto">
        {q.isLoading ? <Skeleton className="h-40 w-full" />
          : q.isError && q.data === undefined ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          : notes.length === 0 ? <EmptyState title="Chưa có Sticky note" />
          : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3" data-testid="sticky-grid">
              {notes.map((n) => {
                const key = `sticky:${n.id}`;
                return <StickyCard key={n.id} note={n} floating={isFloating(floats, key)} onUnfloat={() => closeFloat(key)} onFloat={can ? () => openFloat({ key, kind: "sticky", stickyId: n.id }) : undefined} />;
              })}
            </div>
          )}
      </div>
    </div>
  );
}
