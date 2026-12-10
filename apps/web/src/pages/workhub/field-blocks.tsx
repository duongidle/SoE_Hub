import { useState } from "react";
import { Button, Modal } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import { put, taskPath, useAct, useTask } from "./api";
import { FieldInput } from "./field-input";
import { fieldsIn, isEmptyValue, REGION_LABEL, type MissingFields } from "./field-model";
import type { FieldRegion, FieldValue } from "./types";

/**
 * The custom fields of one region of a task (design 3.2, 3.3): each saves when the person finishes it. `flag`: ids of required fields the last step found empty
 * (red). `track` is told about each write so a button pressed right after can wait for it.
 */
export function RegionFields({ taskId, fields, region, flag, track, rowId }: { taskId: string; fields: FieldValue[]; region: FieldRegion; flag?: ReadonlySet<string>; track?: (p: Promise<unknown>) => void; rowId?: string }) {
  const act = useAct();
  const list = fieldsIn(fields, region);
  if (list.length === 0) return null;
  return (
    <div className="flex flex-col gap-3" data-testid={`fields-${region}`}>
      {list.map((f) => (
        <FieldInput
          key={f.id}
          f={f}
          value={f.value}
          files={f.files}
          taskId={rowId ? undefined : taskId}
          editable={f.can_edit}
          flagged={flag?.has(f.id) && isEmptyValue(f.value)}
          onCommit={(v) => {
            const p = act(() => put(taskPath(taskId, "/fields"), { values: { [f.id]: v } }));
            track?.(p);
            return p.then(() => undefined);
          }}
        />
      ))}
    </div>
  );
}

/** Whether the Phiếu duyệt has something to show: fields the viewer fills now, or a value already given. */
export const slipVisible = (fields: FieldValue[]): boolean => fieldsIn(fields, "review").some((f) => f.can_edit || !isEmptyValue(f.value));

/**
 * What a step that needs required fields asks (a tick on a list row, on the detail pane): the fields still empty, typed in one place; sending repeats the step with
 * `fields`, so the task keeps its status until all are given. `onSend` returns the next missing set when the server still wants more, or null when done.
 */
export function RequiredFieldsDialog({ taskId, missing, title, confirmLabel, onSend, onClose }: { taskId: string; missing: MissingFields; title: string; confirmLabel: string; onSend: (values: Record<string, unknown>) => Promise<MissingFields | null>; onClose: () => void }) {
  const q = useTask(taskId);
  const [vals, setVals] = useState<Record<string, unknown>>({});
  const [now, setNow] = useState(missing);
  const [busy, setBusy] = useState(false);
  const defs = (q.data?.fields ?? []).filter((f) => now.fields.some((m) => m.id === f.id));
  const empty = now.fields.filter((m) => isEmptyValue(vals[m.id])).length;
  return (
    <Modal title={title} open onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="required-fields-dialog">
        <p className="text-sm text-muted-foreground">Còn {now.fields.length} trường bắt buộc của {REGION_LABEL[now.region].toLowerCase()} chưa có giá trị.</p>
        {q.isLoading ? <Skeleton className="h-20 w-full" /> : defs.map((f) => (
          <FieldInput key={f.id} f={f} value={vals[f.id] ?? null} taskId={taskId} editable onCommit={(v) => setVals((x) => ({ ...x, [f.id]: v }))} />
        ))}
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Đóng</Button>
          <Button loading={busy} disabled={q.isLoading || empty > 0} onClick={async () => {
            setBusy(true);
            try {
              const more = await onSend(vals);
              if (more) { setNow(more); notify.error("Vẫn còn trường bắt buộc chưa đủ."); } else onClose();
            } finally { setBusy(false); }
          }}>{confirmLabel}</Button>
        </div>
      </div>
    </Modal>
  );
}
