import { useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { PersonChip } from "@/components/ui/person";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { put, usePeopleByIds, WS } from "./api";
import { Comments } from "./comments";
import { progressOf, sectionLateDays, splitBySection } from "./list-views/progress";
import { isOpenStatus, isOverdue, ROLE_LABEL, vnToday } from "./model";
import { RegionEditor } from "./region-editor";
import type { ListDetail, Task } from "./types";

/** The note of the list (design 2.3): the shared editor, saved by itself. Only a person the matrix lets edit notes can type; the others read. */
function ListNote({ list }: { list: ListDetail }) {
  const qc = useQueryClient();
  return (
    <RegionEditor
      object={{ type: "list", id: list.id }}
      region="note"
      label="Ghi chú của list"
      testid="list-note"
      content={list.note}
      version={list.version}
      followVersion
      editable={list.can.edit_notes}
      minHeight="5rem"
      save={async (json, _text, version) => (await put<{ version: number }>(`/workspace/lists/${list.id}/note`, { note: json, version })).version}
      reload={async () => {
        const l = await api<ListDetail>("GET", `/workspace/lists/${list.id}`);
        return { content: l.note, version: l.version };
      }}
      onSaved={() => void qc.invalidateQueries({ queryKey: [WS, "list", list.id] })}
    />
  );
}

function Block({ title, children, testid }: { title: string; children: React.ReactNode; testid?: string }) {
  return <section className="flex flex-col gap-2 rounded-card border border-border bg-card p-4 shadow-card" data-testid={testid}><h3 className="text-sm font-semibold">{title}</h3>{children}</section>;
}

/** Tab Tổng quan (design 9.1): goal, note, team, the default approver, progress and the groups of work as a strip with deadlines. */
export function ListOverview({ list, tasks }: { list: ListDetail; tasks: Task[] }) {
  const today = vnToday();
  const people = usePeopleByIds([list.default_approver_id]);
  const p = progressOf(tasks);
  const open = tasks.filter((t) => !t.parent_id && isOpenStatus(t.status));
  const late = open.filter((t) => isOverdue(t)).length;
  const groups = splitBySection(list.sections, tasks).filter((g) => g.section);
  return (
    <div className="contain-scroll-y grid min-h-0 flex-1 content-start gap-3 overflow-y-auto lg:grid-cols-2" data-testid="list-overview">
      <Block title="Tiến độ" testid="ov-progress">
        <div className="h-2 overflow-hidden rounded-full bg-border"><div className="h-full bg-primary" style={{ width: `${p.pct}%` }} /></div>
        <p className="text-sm tabular-nums">{p.done}/{p.total} việc xong ({p.pct}%)</p>
        <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground"><span>{open.length} việc đang mở</span><span className={cn(late > 0 && "font-medium text-bad")}>{late} quá hạn</span>{list.start_date && <span>Bắt đầu {list.start_date}</span>}{list.due_date && <span>Hạn {list.due_date}</span>}</p>
      </Block>
      <Block title="Mục tiêu" testid="ov-goal">{list.goal ? <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{list.goal}</p> : <p className="text-sm text-muted-foreground">Chưa có mục tiêu.</p>}</Block>
      {list.kind === "team" && (
        <Block title="Đội ngũ" testid="ov-team">
          <ul className="flex flex-wrap gap-2">{list.members.map((m) => <li key={m.user_id} className="flex items-center gap-1.5 text-sm"><PersonChip person={{ id: m.user_id, full_name: m.full_name ?? "Chưa rõ" }} /><Badge tone={m.role === "manager" ? "primary" : "muted"}>{ROLE_LABEL[m.role]}</Badge></li>)}</ul>
          <p className="text-xs text-muted-foreground">Duyệt: {list.approval === "required" ? "cần duyệt" : "không cần duyệt"}{list.default_approver_id ? ` · người duyệt mặc định ${people.get(list.default_approver_id)?.full_name ?? ""}` : ""}</p>
        </Block>
      )}
      <Block title="Nhóm công việc" testid="ov-sections">
        {groups.length === 0 ? <p className="text-sm text-muted-foreground">Chưa chia nhóm.</p> : (
          <ul className="flex flex-col gap-2">
            {groups.map((g) => {
              const gp = progressOf(g.rows);
              const l = sectionLateDays(g.section!, g.rows, today);
              return (
                <li key={g.key} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 truncate font-medium">{g.section!.name}</span><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{gp.done}/{gp.total}{g.section!.due_date ? ` · hạn ${g.section!.due_date.slice(8)}/${g.section!.due_date.slice(5, 7)}` : ""}{l ? <span className="ml-1 font-medium text-bad">Trễ {l} ngày</span> : null}</span></div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-border"><div className="h-full bg-primary" style={{ width: `${gp.pct}%` }} /></div>
                </li>
              );
            })}
          </ul>
        )}
      </Block>
      <div className="lg:col-span-2"><Block title="Ghi chú" testid="ov-note"><ListNote key={list.id} list={list} /></Block></div>
      <div className="lg:col-span-2"><Block title="Bình luận" testid="ov-comments"><Comments target={{ type: "list", id: list.id }} /></Block></div>
    </div>
  );
}
