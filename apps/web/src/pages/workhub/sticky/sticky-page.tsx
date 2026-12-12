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
      <div className="flex items-center gap-2">
        <Button onClick={() => void a.create({ content: "" })} disabled={notes.length >= MAX} data-testid="sticky-new"><Plus size={15} aria-hidden /> Note trống</Button>
        <span className="text-xs tabular-nums text-muted-foreground">{notes.length} / {MAX} note</span>
      </div>
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto">
        {q.isLoading ? <Skeleton className="h-40 w-full" />
          : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
          : notes.length === 0 ? <EmptyState title="Chưa có Sticky note" />
          : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="sticky-grid">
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
