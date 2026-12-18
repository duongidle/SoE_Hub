import { X } from "lucide-react";
import { Button } from "@/components/ui/form";
import { AnchoredPanel } from "./anchored";

/** The parts of the small panel beside a block (the card of an event, the card of someone else's event): same width, same head (actions on the right, colour box and title), same rows. */

export function PanelRow({ icon: Icon, children, label }: { icon: React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>; children: React.ReactNode; label: string }) {
  return <div className="flex gap-3 text-sm" aria-label={label}><span className="grid h-5 shrink-0 place-items-center text-muted-foreground"><Icon size={16} aria-hidden /></span><div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div></div>;
}

/** The colour box and the title at the top of the body. */
export function PanelTitle({ color, children, testid }: { color: string; children: React.ReactNode; testid?: string }) {
  return (
    <div className="mb-2 flex items-start gap-2.5">
      <span aria-hidden className="mt-1.5 size-3 shrink-0 rounded-[4px]" style={{ backgroundColor: color }} />
      <h2 className="min-w-0 text-lg font-medium leading-snug [overflow-wrap:anywhere]" data-testid={testid}>{children}</h2>
    </div>
  );
}

export const PANEL_ICON = "!px-2 !min-h-8";

/** The panel: the row of actions with the close button last, the scrolling body, and an optional footer. */
export function PanelFrame({ anchor, label, onClose, locked, dim, testid, actions, footer, children }: { anchor: () => HTMLElement | null; label: string; onClose: () => void; locked?: boolean; dim?: boolean; testid: string; actions?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode }) {
  return (
    <AnchoredPanel anchor={anchor} label={label} onClose={onClose} locked={locked} dim={dim} testid={testid} className="flex flex-col !overflow-hidden !p-0">
      <div className="flex shrink-0 items-center justify-end gap-0.5 px-4 pb-1 pt-3" data-testid="event-actions">
        {actions}
        <Button variant="ghost" aria-label="Đóng" title="Đóng" className={PANEL_ICON} onClick={onClose} data-testid="event-close"><X size={16} aria-hidden /></Button>
      </div>
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto px-4 pb-4">{children}</div>
      {footer}
    </AnchoredPanel>
  );
}
