import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { vnToday } from "../model";
import { TaskRow } from "../task-row";
import type { Task } from "../types";
import type { TaskMoves } from "./moves";
import { progressOf } from "./progress";
import { useRegisterOrder } from "../actions-context";

export interface ListGroup { key: string; label: string; rows: Task[] }

/**
 * Danh sách grouped by a custom field, or sorted by one (design 9.2): the same rows as the list by group of work, in the order the caller gives, without dragging
 * (the order of a hand-sorted list is another view). A group folds. Sub-tasks stay under their parent, so only top-level tasks are listed.
 */
export function FieldGroupedList({ groups, me, moves, onOpen }: { groups: ListGroup[]; me: string; moves: TaskMoves; onOpen: (id: string) => void }) {
  const today = vnToday();
  useRegisterOrder(groups.flatMap((g) => g.rows.map((r) => r.id)));
  return (
    <div data-testid="field-grouped-list">
      {groups.map((g) => <Section key={g.key} g={g} me={me} today={today} moves={moves} onOpen={onOpen} />)}
    </div>
  );
}

function Section({ g, me, today, moves, onOpen }: { g: ListGroup; me: string; today: string; moves: TaskMoves; onOpen: (id: string) => void }) {
  const [shut, setShut] = useState(false);
  const p = progressOf(g.rows);
  return (
    <section aria-label={g.label || "Việc"} data-testid={`group-${g.key}`}>
      {g.label && (
        <button type="button" onClick={() => setShut((s) => !s)} aria-expanded={!shut} className="flex min-h-11 w-full items-center gap-2 px-3 text-left sm:min-h-9">
          <ChevronDown size={14} aria-hidden className={cn("text-muted-foreground transition-transform", shut && "-rotate-90")} />
          <span className="min-w-0 truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</span>
          <span className="text-xs tabular-nums text-faint">{p.done}/{p.total}</span>
        </button>
      )}
      {!shut && <ul>{g.rows.map((t) => <TaskRow key={t.id} task={t} me={me} today={today} showAssignee onOpen={onOpen} onTick={(x) => void moves.tick(x)} />)}</ul>}
    </section>
  );
}
