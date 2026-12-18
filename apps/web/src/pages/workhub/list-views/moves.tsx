import { useCallback, useState } from "react";
import { notify } from "@/components/ui/toast";
import { del, patch, post, put, taskPath, useAct } from "../api";
import { DueRequestDialog } from "../task-panel";
import type { DepKind, Task } from "../types";
import { useTick } from "../use-tick";
import { decideBarDrop, decideCalendarDrop, decideMatrixDrop, decideResize, decideStatusDrop, type BarSpan, type MatrixCellId, type StatusColumn } from "./drag-rules";

const DEP_REASON: Record<string, string> = {
  dep_cycle: "Nối như vậy tạo vòng: việc trước đã phụ thuộc việc sau.",
  dep_self: "Một việc không phụ thuộc chính nó.",
  dep_place: "Chỉ nối hai việc cùng list.",
  dep_limit: "Một việc có tối đa 50 phụ thuộc mỗi phía.",
};

/**
 * The writes a drag makes, one function per kind of drop. Each is the same command the detail pane calls (the server checks the right and the
 * flow again); a drop the rules already know is wrong says why in one line and writes nothing. `dialog` must be rendered once by the view.
 */
export function useTaskMoves(me: string) {
  const act = useAct();
  const { tick, dialog: tickDialog } = useTick();
  const [ask, setAsk] = useState<{ task: Task; date: string } | null>(null);
  const upd = useCallback((t: Pick<Task, "id" | "version">, body: Record<string, unknown>) => act(() => patch(taskPath(t.id), { ...body, version: t.version })), [act]);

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

  const dropCalendar = useCallback(async (t: Task, day: string, minute: number | null, keepDue = false) => {
    const d = decideCalendarDrop(t, day, minute, me, keepDue);
    if (d.kind === "none") return;
    if (d.kind === "deny") { notify.error(d.reason); return; }
    if (d.kind === "request_due") { setAsk({ task: t, date: d.date }); return; }
    if (d.kind === "plan") { await upd(t, { plan_start: d.plan_start, plan_end: d.plan_end }); return; }
    await upd(t, { due_date: d.due_date, ...(d.plan_start ? { plan_start: d.plan_start, plan_end: d.plan_end } : {}) });
  }, [me, upd]);

  /** The bottom edge of a block on the calendar dragged to `endMinute`: the length of Lịch làm (same deadline rules as a drop). */
  const resizeCalendar = useCallback(async (t: Task, day: string, endMinute: number) => {
    const d = decideResize(t, day, endMinute, me);
    if (d.kind === "none") return;
    if (d.kind === "deny") { notify.error(d.reason); return; }
    if (d.kind === "request_due") { setAsk({ task: t, date: d.date }); return; }
    if (d.kind === "plan") { await upd(t, { plan_start: d.plan_start, plan_end: d.plan_end }); return; }
    await upd(t, { due_date: d.due_date, ...(d.plan_start ? { plan_start: d.plan_start, plan_end: d.plan_end } : {}) });
  }, [me, upd]);

  /** A bar of the Gantt dragged or stretched to `to`: Lịch làm, the deadline of the giver, or the "Xin dời hạn" box (same rules as the calendar). */
  const dropBar = useCallback(async (t: Task, from: BarSpan, to: BarSpan) => {
    const d = decideBarDrop(t, from, to, me);
    if (d.kind === "none") return;
    if (d.kind === "deny") { notify.error(d.reason); return; }
    if (d.kind === "request_due") { setAsk({ task: t, date: d.date }); return; }
    if (d.kind === "plan") { await upd(t, { plan_start: d.plan_start, plan_end: d.plan_end }); return; }
    await upd(t, { due_date: d.due_date, plan_start: d.plan_start, plan_end: d.plan_end });
  }, [me, upd]);

  /** Opens the "Xin dời hạn" box with a date typed in a cell of the Bảng (the receiver asks, never a silent change). */
  const askDue = useCallback((t: Task, date: string) => setAsk({ task: t, date }), []);

  /** A card dropped on another cell of the matrix (design 9.4). `cur`: where the server put it. */
  const dropMatrix = useCallback(async (t: Pick<Task, "id" | "version" | "status" | "assigner_id"> & { can_priority?: boolean }, cur: { cell: MatrixCellId; overridden: boolean }, target: MatrixCellId, today: string, urgentDays: number) => {
    const d = decideMatrixDrop(t, cur, target, me, today, urgentDays);
    if (d.kind === "none") return;
    if (d.kind === "deny") { notify.error(d.reason); return; }
    if (d.clear) await act(() => del(taskPath(t.id, "/matrix")));
    const body: Record<string, unknown> = {};
    if (d.priority) body.priority = d.priority;
    if (d.due_date) body.due_date = d.due_date;
    if (Object.keys(body).length > 0) {
      const r = await upd(t, body);
      if (!r) return;
    }
    if (d.urgent !== undefined) await act(() => put(taskPath(t.id, "/matrix"), { urgent: d.urgent }));
  }, [act, me, upd]);

  /** The own cell of a card goes away: it is where its priority and deadline put it. */
  const clearMatrix = useCallback((t: Pick<Task, "id">) => act(() => del(taskPath(t.id, "/matrix"))), [act]);

  /**
   * Links two tasks, or changes the kind of a linked pair: the same command, one kind per pair. Without `kind` the server makes a new pair fs (A ends before B starts)
   * and leaves a linked pair as it is, so linking a pair again never resets its kind. The dates only give a warning.
   */
  const linkDeps = useCallback(async (beforeId: string, afterId: string, kind?: DepKind) => {
    return act(() => post<{ warning: { code: string } | null }>("/workspace/task-deps", { before_id: beforeId, after_id: afterId, ...(kind ? { kind } : {}) }), (e) => {
      const reason = (e as { details?: { reason?: string } })?.details?.reason;
      const text = DEP_REASON[reason ?? ""];
      if (text) { notify.error(text); return true; }
    });
  }, [act]);
  /** A new link, finish-to-start (a drag from the dot of a bar, the menu "Nối phụ thuộc với…"); a pair already linked keeps its kind. */
  const addDep = useCallback((beforeId: string, afterId: string) => linkDeps(beforeId, afterId), [linkDeps]);
  /** The line menu of the Gantt: another kind for a linked pair. */
  const setDepKind = useCallback((beforeId: string, afterId: string, kind: DepKind) => linkDeps(beforeId, afterId, kind), [linkDeps]);
  const removeDep = useCallback((beforeId: string, afterId: string) => act(() => del(`/workspace/task-deps/${beforeId}/${afterId}`)), [act]);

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
  return { moveSection, setField, dropStatus, dropCalendar, resizeCalendar, dropBar, askDue, dropMatrix, clearMatrix, addDep, setDepKind, removeDep, tick, dialog };
}

export type TaskMoves = ReturnType<typeof useTaskMoves>;
