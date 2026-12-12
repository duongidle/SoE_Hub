import { Plus } from "lucide-react";
import { useState } from "react";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { patch, taskPath, useAct, useMyLists } from "./api";
import { DuePicker, PersonSelect } from "./fields";
import { dueText, PRIORITY_LABEL, vnToday } from "./model";
import type { Task } from "./types";

/** A cell of the Inbox: plain text when it is filled, a dashed chip with the name of what is missing when it is not. Opens its own chooser on the spot. */
const Cell = ({ label, text, ...rest }: { label: string; text?: string | null } & Omit<React.ComponentProps<"button">, "value">) => (
  <button type="button" aria-label={text ? `${label}: ${text}` : `Thiếu ${label.toLowerCase()}`} {...rest}
    className={cn("inline-flex h-6 max-w-[9rem] shrink-0 items-center gap-1 truncate rounded-full px-2 text-xs", text ? "text-muted-foreground hover:bg-muted" : "border border-dashed border-warn-border text-warn hover:bg-warn-bg")}>
    {text ? <span className="truncate">{text}</span> : <><Plus size={11} aria-hidden />{label}</>}
  </button>
);

/** The four things the Inbox asks for (list, deadline, priority, receiver), each chosen in place (design 2.1; Module 12 V1-B). */
export function InboxCells({ task, me }: { task: Task; me: string }) {
  const act = useAct();
  const lists = useMyLists();
  const [listOpen, setListOpen] = useState(false);
  const upd = (body: Record<string, unknown>) => act(() => patch(taskPath(task.id), { ...body, version: task.version }));
  const today = vnToday();
  const listName = (lists.data ?? []).find((l) => l.id === task.list_id)?.name;
  return (
    <span className="flex shrink-0 items-center gap-1 max-sm:hidden" data-testid="inbox-cells" onClick={(e) => e.stopPropagation()}>
      <Popover label={`List của việc: ${task.name}`} open={listOpen} onOpenChange={setListOpen} width="w-[16rem]" align="end" trigger={<Cell label="List" text={listName} />}>
        <ul className="contain-scroll-y flex max-h-64 flex-col overflow-y-auto" data-testid="inbox-list-choice">
          {(lists.data ?? []).filter((l) => l.status === "active" || l.status === "paused").map((l) => (
            <li key={l.id}><button type="button" onClick={() => { setListOpen(false); void upd({ list_id: l.id, section_id: null }); }} className={cn("flex min-h-9 w-full items-center rounded-lg px-2 text-left text-sm hover:bg-primary-soft", l.id === task.list_id && "font-semibold text-primary")}>{l.name}</button></li>
          ))}
          {task.list_id && <li><button type="button" onClick={() => { setListOpen(false); void upd({ list_id: null, section_id: null }); }} className="min-h-9 w-full rounded-lg px-2 text-left text-sm text-muted-foreground hover:bg-muted">Bỏ list</button></li>}
        </ul>
      </Popover>
      <DuePicker label="Hạn" date={task.due_date} time={null} onApply={(d, t) => void upd({ due_date: d, due_time: t })} trigger={<Cell label="Hạn" text={task.due_date ? dueText(task.due_date, task.due_at, today) : null} />} />
      {task.kind !== "meeting" && (
        <Menu align="end" trigger={<Cell label="Ưu tiên" text={task.priority ? PRIORITY_LABEL[task.priority] : null} />}>
          {(["high", "medium", "low"] as const).map((p) => <MenuItem key={p} onSelect={() => void upd({ priority: p })}>{PRIORITY_LABEL[p]}</MenuItem>)}
          {task.priority && <MenuItem onSelect={() => void upd({ priority: null })}>Bỏ ưu tiên</MenuItem>}
        </Menu>
      )}
      <PersonSelect label="Chọn người nhận" meId={me} onPick={(p) => p && void upd({ assignee_id: p.id })} trigger={<Cell label="Người nhận" text={task.assignee_id ? (task.assignee_id === me ? "Tôi" : task.assignee_name) : null} />} />
    </span>
  );
}
