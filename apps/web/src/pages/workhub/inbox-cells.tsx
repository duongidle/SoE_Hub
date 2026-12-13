import { useState } from "react";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { patch, taskPath, useAct, useMyLists } from "./api";
import { DuePicker, PersonSelect } from "./fields";
import { dueText, isOverdue, PRIORITY_LABEL, vnToday } from "./model";
import type { Task } from "./types";

/** The widths of the four columns of the Inbox (the header row and the cells of every row share them). */
export const INBOX_COLS = ["w-[136px]", "w-[112px]", "w-[104px]", "w-[130px]"] as const;

/** The header of the columns of the Inbox, over the rows. */
export function InboxHeader() {
  const h = "shrink-0 text-left";
  return (
    <div className="mb-1 hidden items-center pl-[36px] pr-2 text-xs font-medium text-muted-foreground sm:flex" data-testid="inbox-head">
      <span className="min-w-0 flex-1">Việc</span>
      {(["List", "Hạn", "Ưu tiên", "Người nhận"] as const).map((l, i) => <span key={l} className={cn(h, INBOX_COLS[i])}>{l}</span>)}
    </div>
  );
}

/** A cell of the Inbox: its value as text when it is filled, a dashed chip `+ list` when it is missing. Opens its own chooser on the spot. */
const Cell = ({ label, text, tone, ...rest }: { label: string; text?: string | null; tone?: string } & Omit<React.ComponentProps<"button">, "value">) => (
  <button type="button" aria-label={text ? `${label}: ${text}` : `Thiếu ${label.toLowerCase()}`} {...rest}
    className={cn("inline-flex h-6 max-w-full items-center truncate rounded-md px-1.5 text-[13px]", text ? cn("-ml-1.5 hover:bg-muted", tone ?? "text-foreground") : "border border-dashed border-border text-xs text-muted-foreground hover:border-primary-border hover:text-primary")}>
    {text ? <span className="truncate">{text}</span> : <>+ {label === "Người nhận" ? "người" : label.toLowerCase()}</>}
  </button>
);
const Col = ({ i, children }: { i: 0 | 1 | 2 | 3; children: React.ReactNode }) => <span className={cn("flex shrink-0 items-center", INBOX_COLS[i])}>{children}</span>;

/** The four things the Inbox asks for (list, deadline, priority, receiver), each chosen in place (design 2.1; Module 12 V1-B). */
export function InboxCells({ task, me }: { task: Task; me: string }) {
  const act = useAct();
  const lists = useMyLists();
  const [listOpen, setListOpen] = useState(false);
  const upd = (body: Record<string, unknown>) => act(() => patch(taskPath(task.id), { ...body, version: task.version }));
  const today = vnToday();
  const listName = (lists.data ?? []).find((l) => l.id === task.list_id)?.name;
  return (
    <span className="flex shrink-0 items-center max-sm:hidden" data-testid="inbox-cells" onClick={(e) => e.stopPropagation()}>
      <Col i={0}><Popover label={`List của việc: ${task.name}`} open={listOpen} onOpenChange={setListOpen} width="w-[16rem]" align="end" trigger={<Cell label="List" text={listName} tone="text-muted-foreground" />}>
        <ul className="contain-scroll-y flex max-h-64 flex-col overflow-y-auto" data-testid="inbox-list-choice">
          {(lists.data ?? []).filter((l) => l.status === "active" || l.status === "paused").map((l) => (
            <li key={l.id}><button type="button" onClick={() => { setListOpen(false); void upd({ list_id: l.id, section_id: null }); }} className={cn("flex min-h-9 w-full items-center rounded-lg px-2 text-left text-sm hover:bg-primary-soft", l.id === task.list_id && "font-semibold text-primary")}>{l.name}</button></li>
          ))}
          {task.list_id && <li><button type="button" onClick={() => { setListOpen(false); void upd({ list_id: null, section_id: null }); }} className="min-h-9 w-full rounded-lg px-2 text-left text-sm text-muted-foreground hover:bg-muted">Bỏ list</button></li>}
        </ul>
      </Popover></Col>
      <Col i={1}><DuePicker label="Hạn" date={task.due_date} time={null} onApply={(d, t) => void upd({ due_date: d, due_time: t })} trigger={<Cell label="Hạn" text={task.due_date ? dueText(task.due_date, task.due_at, today) : null} tone={isOverdue(task) ? "font-medium text-bad" : "text-muted-foreground"} />} /></Col>
      <Col i={2}>{task.kind !== "meeting" && (
        <Menu align="end" trigger={<Cell label="Ưu tiên" text={task.priority ? PRIORITY_LABEL[task.priority] : null} tone={task.priority === "high" ? "font-medium text-bad" : task.priority === "medium" ? "text-warn" : "text-info"} />}>
          {(["high", "medium", "low"] as const).map((p) => <MenuItem key={p} onSelect={() => void upd({ priority: p })}>{PRIORITY_LABEL[p]}</MenuItem>)}
          {task.priority && <MenuItem onSelect={() => void upd({ priority: null })}>Bỏ ưu tiên</MenuItem>}
        </Menu>
      )}</Col>
      <Col i={3}><PersonSelect label="Chọn người nhận" meId={me} onPick={(p) => p && void upd({ assignee_id: p.id })} trigger={<Cell label="Người nhận" text={task.assignee_id ? (task.assignee_id === me ? "Tôi" : task.assignee_name) : null} />} /></Col>
    </span>
  );
}