import { StickyNote, Timer } from "lucide-react";
import { Button } from "@/components/ui/form";
import { hoursText } from "./focus-model";
import { lastKind, useFocusActions, useFocusCurrent } from "./use-focus";
import { useOpenSticky } from "../sticky/use-stickies";

/** On a task: start Focus on it, open it as a Sticky note, and the hours of Focus it has (everyone's, and mine). */
export function TaskFocus({ taskId, open, focus, onSticky }: { taskId: string; open: boolean; focus?: { total_sec: number; my_sec: number }; /** The drawer is modal, so a note opened from it needs the drawer closed to be reached. */ onSticky?: () => void }) {
  const { session } = useFocusCurrent();
  const a = useFocusActions();
  const sticky = useOpenSticky();
  const here = session?.task_id === taskId;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="task-focus">
      {open && (here
        ? <span className="inline-flex min-h-8 items-center gap-1 rounded-lg bg-primary-soft px-2 text-xs font-medium text-primary" data-testid="task-focus-running"><Timer size={13} aria-hidden /> Đang Focus việc này</span>
        : <Button variant="secondary" className="!min-h-8 text-xs" disabled={!!session} title={session ? "Đang có một phiên Focus khác" : undefined} data-testid="task-focus-start" onClick={() => void a.start({ kind: lastKind(), task_id: taskId })}><Timer size={13} aria-hidden /> Focus</Button>)}
      <Button variant="ghost" className="!min-h-8 text-xs" data-testid="task-sticky" onClick={() => void sticky(taskId).then(() => onSticky?.())}><StickyNote size={13} aria-hidden /> Sticky note</Button>
      {focus && focus.total_sec > 0 && <span className="text-xs text-muted-foreground" data-testid="task-focus-total">Focus: {hoursText(focus.total_sec)}{focus.my_sec > 0 && focus.my_sec !== focus.total_sec ? ` (của tôi ${hoursText(focus.my_sec)})` : ""}</span>}
    </div>
  );
}
