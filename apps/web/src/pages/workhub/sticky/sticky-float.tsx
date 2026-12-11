import { useEffect } from "react";
import { Button } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { FloatingWindow, type Geometry, type PreWindow } from "../floating";
import { colorOf, fitGeo, noteTitle } from "./sticky-model";
import { StickyBody, StickyTools } from "./sticky-note";
import { useStickies, useStickyActions } from "./use-stickies";

/** One note in a floating window: its place and size are the ones kept on the note. A note that is gone closes its window. */
export function StickyFloat({ id, pre, onClose }: { id: string; pre?: PreWindow; onClose: () => void }) {
  const q = useStickies();
  const a = useStickyActions();
  const note = (q.data ?? []).find((n) => n.id === id);
  const gone = q.isSuccess && !note;
  useEffect(() => { if (gone) onClose(); }, [gone, onClose]);
  if (!note && q.isError) {
    return (
      <FloatingWindow id={`sticky-${id}`} title="Sticky note" geo={{ x: 40, y: 80, w: 260, h: 160 }} pre={pre} onGeo={() => undefined} onClose={onClose}>
        <div className="flex flex-col items-start gap-2 p-3 text-sm" data-testid="sticky-load-failed">
          <p>Không tải được, thử lại.</p>
          <Button variant="secondary" loading={q.isFetching} onClick={() => void q.refetch()} data-testid="sticky-retry">Thử lại</Button>
        </div>
      </FloatingWindow>
    );
  }
  if (!note) return null;
  const geo: Geometry = { x: note.x, y: note.y, w: note.w, h: note.h };
  return (
    <FloatingWindow id={`sticky-${id}`} title={noteTitle(note)} geo={geo} pre={pre} collapsed={note.collapsed} flush onGeo={(g) => void a.update(id, fitGeo(g))} onClose={onClose} onBarDouble={() => void a.update(id, { collapsed: !note.collapsed })}>
      <div className={cn("flex min-h-full flex-col gap-2 p-3", colorOf(note.color).box)} data-testid="sticky-float-body" data-color={note.color}>
        {note.collapsed
          ? <button type="button" onClick={() => void a.update(id, { collapsed: false })} className="text-left text-xs text-muted-foreground" data-testid="sticky-unfold">Mở rộng</button>
          : <>
              <div className="flex min-h-24 flex-1 flex-col"><StickyBody note={note} /></div>
              <div className="border-t border-foreground/10 pt-1"><StickyTools note={note} /></div>
            </>}
      </div>
    </FloatingWindow>
  );
}
