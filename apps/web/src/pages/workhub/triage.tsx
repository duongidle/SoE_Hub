import { ListFilter } from "lucide-react";
import { Select } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Button } from "@/components/ui/form";
import { Tip } from "@/components/ui/tooltip";
import { patch, taskPath, useAct, useMyLists } from "./api";
import { DuePicker, PriorityPicker } from "./fields";
import type { Task } from "./types";

/** Sort a task of the Inbox in place (design 2.1): list, priority and deadline without opening the detail. */
export function TriageButton({ task }: { task: Task }) {
  const act = useAct();
  const lists = useMyLists();
  const upd = (body: Record<string, unknown>) => act(() => patch(taskPath(task.id), { ...body, version: task.version }));
  return (
    <Popover
      label={`Phân loại nhanh: ${task.name}`}
      width="w-[19rem]"
      align="end"
      trigger={<Button variant="ghost" className="!px-2" aria-label={`Phân loại nhanh: ${task.name}`}><Tip label="Phân loại nhanh"><span><ListFilter size={16} aria-hidden /></span></Tip></Button>}
    >
      <div className="flex flex-col gap-3" data-testid="triage">
        <div className="flex flex-col gap-1 text-xs font-medium">Ưu tiên<PriorityPicker value={task.priority} onChange={(v) => void upd({ priority: v })} /></div>
        <label className="flex flex-col gap-1 text-xs font-medium">
          List
          <Select value={task.list_id ?? ""} onChange={(e) => void upd({ list_id: e.target.value || null, section_id: null })} aria-label="List">
            <option value="">Chưa chọn</option>
            {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </label>
        <div className="flex items-center justify-between gap-2 text-xs font-medium">
          Hạn
          <DuePicker label="Hạn" date={task.due_date} time={null} onApply={(d, t) => void upd({ due_date: d, due_time: t })} trigger={<Button variant="secondary" className="!min-h-9 text-xs">{task.due_date ?? "Đặt hạn"}</Button>} />
        </div>
      </div>
    </Popover>
  );
}
