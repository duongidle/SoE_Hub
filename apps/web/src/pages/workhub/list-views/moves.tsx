import { useCallback, useState } from "react";
import { notify } from "@/components/ui/toast";
import { patch, post, put, taskPath, useAct } from "../api";
import { DueRequestDialog } from "../task-panel";
import type { Task } from "../types";
import { useTick } from "../use-tick";
import { decideCalendarDrop, decideStatusDrop, type StatusColumn } from "./drag-rules";

/**
 * The writes a drag makes, one function per kind of drop. Each is the same command the detail pane calls (the server checks the right and the
 * flow again); a drop the rules already know is wrong says why in one line and writes nothing. `dialog` must be rendered once by the view.
 */
export function useTaskMoves(me: string) {
  const act = useAct();
  const { tick, dialog: tickDialog } = useTick();
  const [ask, setAsk] = useState<{ task: Task; date: string } | null>(null);
  const upd = useCallback((t: Task, body: Record<string, unknown>) => act(() => patch(taskPath(t.id), { ...body, version: t.version })), [act]);

  const moveSection = useCallback((t: Task, sectionId: string | null) => (t.section_id === sectionId ? undefined : upd(t, { section_id: sectionId })), [upd]);

  /** A card dropped on a column of a single-choice field: the same write as the field in the detail pane (the server checks who fills it). */
  const setField = useCallback(async (t: Task, fieldId: string, value: string | null, current: unknown) => {
    if ((current ?? null) === value) return;
    await act(() => put(taskPath(t.id, "/fields"), { values: { [fieldId]: value } }));
  }, [act]);

  const dropStatus = useCallback(async (t: Task, target: StatusColumn) => {
    const d = decideStatusDrop(t, target, me);
    if (d.kind === "none") return;
    if (d.kind === "deny") { notify.error(d.reason); return; }
    if (d.kind === "status") { await act(() => put(taskPath(t.id, "/status"), { status: d.status, version: t.version })); return; }
    if (d.kind === "complete") { await tick(t); return; }
    const r = await act(() => post<{ version: number }>(taskPath(t.id, "/reopen"), { version: t.version }));
    if (r && d.then) await act(() => put(taskPath(t.id, "/status"), { status: d.then, version: r.version }));
  }, [act, me, tick]);

  const dropCalendar = useCallback(async (t: Task, day: string, minute: number | null) => {
    const d = decideCalendarDrop(t, day, minute, me);
    if (d.kind === "none") return;
    if (d.kind === "deny") { notify.error(d.reason); return; }
    if (d.kind === "request_due") { setAsk({ task: t, date: d.date }); return; }
    if (d.kind === "plan") { await upd(t, { plan_start: d.plan_start, plan_end: d.plan_end }); return; }
    await upd(t, { due_date: d.due_date, ...(d.plan_start ? { plan_start: d.plan_start, plan_end: d.plan_end } : {}) });
  }, [me, upd]);

  const dialog = (
    <>
      {tickDialog}
      {ask && (
        <DueRequestDialog
          current={ask.task.due_date ?? ask.date}
          initial={ask.date}
          onClose={() => setAsk(null)}
          onSend={async (b) => { const r = await act(() => post(taskPath(ask.task.id, "/due-requests"), b)); if (r) { setAsk(null); notify.ok("Đã gửi yêu cầu dời hạn."); } }}
        />
      )}
    </>
  );
  return { moveSection, setField, dropStatus, dropCalendar, tick, dialog };
}

export type TaskMoves = ReturnType<typeof useTaskMoves>;
