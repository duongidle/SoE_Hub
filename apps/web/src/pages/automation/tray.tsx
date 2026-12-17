import { X } from "lucide-react";
import { Button } from "@/components/ui/form";
import type { Catalog } from "./api";
import { beginPointerDrag } from "./drag";
import type { Slot, SlotState } from "./model";
import { appToneKey } from "./meta";
import { StepList, type Pick } from "./step-picker";

/** The tray at the left of the picture: the same apps and operations as the step list; carry one onto a lit slot to add it there ("+" on an edge still works). */
export function StepTray({ catalog, slots, onDrop, onClose }: { catalog: Catalog | undefined; /** Every slot of the flow (all are open to a new step). */ slots: () => SlotState[]; onDrop: (pick: Pick, slot: Slot) => void; onClose: () => void }) {
  return (
    <aside aria-label="Khay bước" data-testid="step-tray" className="flex h-full w-[264px] shrink-0 flex-col gap-3 overflow-hidden border-r border-border-soft bg-card p-4">
      <header className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold">Khay bước</h2>
        <Button variant="ghost" className="!px-2" aria-label="Đóng khay" onClick={onClose}><X size={18} aria-hidden /></Button>
      </header>
      <StepList
        catalog={catalog}
        triggers={false}
        autoFocus={false}
        onPick={() => undefined}
        onClose={onClose}
        onPress={(e, n) => beginPointerDrag(e, { kind: "new", type: n.type, title: n.label, group: n.operation ? appToneKey(n.group) : n.group }, slots, (s) => onDrop({ type: n.type, operation: n.operation }, s))}
      />
    </aside>
  );
}
