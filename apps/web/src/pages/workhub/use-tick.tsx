import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { post, taskPath, useAct } from "./api";
import { refreshWs } from "@/lib/ws-scopes";
import { FormRequiredDialog, formNeededOf, type FormNeeded } from "./form-required";
import { RequiredFieldsDialog } from "./field-blocks";
import { TaskDialog } from "./panel-parts";
import { missingFromError, type MissingFields } from "./field-model";
import { isOpenStatus } from "./model";

interface Tickable { id: string; name: string; status: string; version: number }

/**
 * "Tick is done" (design 3.4): the receiver ticks, the server moves the task to Chờ duyệt or Xong; ticking a closed task reopens it.
 * A task with open sub-tasks asks first: finish them all, or keep them open. A task with a required field of its result still empty (design 3.3) asks for those
 * fields and repeats the step with them; it keeps its status until all are given. `dialog` is the question; render it once. `flag`: the task and the ids of the
 * fields the server found empty, for a detail pane to mark them.
 */
export function useTick() {
  const act = useAct("task");
  const qc = useQueryClient();
  const [form, setForm] = useState<{ form: FormNeeded; taskName: string } | null>(null);
  const refresh = useCallback(() => { void refreshWs(qc, { tasks: "all" }); }, [qc]);
  const [ask, setAsk] = useState<{ task: Tickable; open: number } | null>(null);
  const [need, setNeed] = useState<{ task: Tickable; children?: "complete" | "keep"; missing: MissingFields } | null>(null);
  const [flag, setFlag] = useState<{ taskId: string; ids: ReadonlySet<string> } | null>(null);

  const complete = async (task: Tickable, children?: "complete" | "keep", fields?: Record<string, unknown>): Promise<MissingFields | null> => {
    let missing: MissingFields | null = null;
    const r = await act(
      () => post<{ status: string }>(taskPath(task.id, "/complete"), { version: task.version || undefined, children, ...(fields ? { fields } : {}) }),
      (e) => {
        if (e instanceof ApiError && e.code === "conflict" && e.details?.reason === "open_children") {
          setAsk({ task, open: Number(e.details.open_children ?? 0) });
          return true;
        }
        const needForm = formNeededOf(e);
        if (needForm) {
          setForm({ form: needForm, taskName: task.name });
          return true;
        }
        missing = missingFromError(e);
        if (missing) {
          setFlag({ taskId: task.id, ids: new Set(missing.fields.map((x) => x.id)) });
          if (!fields) setNeed({ task, children, missing });
          return true;
        }
        return false;
      },
    );
    if (r) setFlag(null);
    if (r?.status === "review") notify.ok("Đã báo xong, đang chờ duyệt.");
    return missing;
  };

  const tick = async (task: Tickable) => {
    if (isOpenStatus(task.status)) await complete(task);
    else await act(() => post(taskPath(task.id, "/reopen"), { version: task.version || undefined }));
  };

  const dialog = ask && (
    <TaskDialog title="Còn việc con đang mở" subtitle={`Bạn đang đánh dấu xong «${ask.task.name}»`} onClose={() => setAsk(null)} actions={<>
      <Button variant="ghost" onClick={() => setAsk(null)}>Huỷ</Button>
      <Button variant="secondary" onClick={() => { const t = ask.task; setAsk(null); void complete(t, "keep"); }}>Giữ việc con mở</Button>
      <Button onClick={() => { const t = ask.task; setAsk(null); void complete(t, "complete"); }}>Xong hết</Button>
    </>}>
      <p className="text-sm [overflow-wrap:anywhere]">«{ask.task.name}» còn {ask.open} việc con chưa xong.</p>
    </TaskDialog>
  );
  const needDialog = need && (
    <RequiredFieldsDialog
      key={need.task.id}
      taskId={need.task.id}
      missing={need.missing}
      title={`Báo xong: ${need.task.name}`}
      confirmLabel="Báo xong"
      onSend={(values) => complete(need.task, need.children, values)}
      onClose={() => setNeed(null)}
    />
  );
  const formDialog = form && <FormRequiredDialog form={form.form} taskName={form.taskName} onClose={() => setForm(null)} onReturn={refresh} />;
  return { tick, dialog: <>{dialog}{needDialog}{formDialog}</>, flag };
}
