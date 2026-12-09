import { useState } from "react";
import { Button, Modal } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { post, taskPath, useAct } from "./api";
import { isOpenStatus } from "./model";

interface Tickable { id: string; name: string; status: string; version: number }

/**
 * "Tick is done" (design 3.4): the receiver ticks, the server moves the task to Chờ duyệt or Xong; ticking a closed task reopens it.
 * A task with open sub-tasks asks first: finish them all, or keep them open. `dialog` is the question; render it once.
 */
export function useTick() {
  const act = useAct();
  const [ask, setAsk] = useState<{ task: Tickable; open: number } | null>(null);

  const complete = async (task: Tickable, children?: "complete" | "keep") => {
    const r = await act(
      () => post<{ status: string }>(taskPath(task.id, "/complete"), { version: task.version || undefined, children }),
      (e) => {
        if (e instanceof ApiError && e.code === "conflict" && e.details?.reason === "open_children") {
          setAsk({ task, open: Number(e.details.open_children ?? 0) });
          return true;
        }
        return false;
      },
    );
    if (r?.status === "review") notify.ok("Đã báo xong, đang chờ duyệt.");
  };

  const tick = async (task: Tickable) => {
    if (isOpenStatus(task.status)) await complete(task);
    else await act(() => post(taskPath(task.id, "/reopen"), { version: task.version || undefined }));
  };

  const dialog = ask && (
    <Modal title="Còn việc con đang mở" open onClose={() => setAsk(null)}>
      <p className="text-sm [overflow-wrap:anywhere]">«{ask.task.name}» còn {ask.open} việc con chưa xong.</p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => setAsk(null)}>Huỷ</Button>
        <Button variant="secondary" onClick={() => { const t = ask.task; setAsk(null); void complete(t, "keep"); }}>Giữ việc con mở</Button>
        <Button onClick={() => { const t = ask.task; setAsk(null); void complete(t, "complete"); }}>Xong hết</Button>
      </div>
    </Modal>
  );
  return { tick, dialog };
}
