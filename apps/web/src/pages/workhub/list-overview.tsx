import { useQueryClient } from "@tanstack/react-query";
import { SectionTitle } from "@/components/ui/v2";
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

function Block({ title, count, children, testid }: { title: string; count?: number | string; children: React.ReactNode; testid?: string }) {
  return <section className="flex flex-col gap-3 rounded-card border border-border-soft bg-card p-5" data-testid={testid}><SectionTitle as="h3" count={count}>{title}</SectionTitle>{children}</section>;
}

/** Tab Tổng quan (design 9.1): two columns. Left: progress with the groups of work and their deadlines, goal, note, comments. Right: what needs attention, the team and the approval setting. */
export function ListOverview({ list, tasks }: { list: ListDetail; tasks: Task[] }) {
  const today = vnToday();
  const people = usePeopleByIds([list.default_approver_id]);
  const p = progressOf(tasks);
  const open = tasks.filter((t) => !t.parent_id && isOpenStatus(t.status));
  const late = open.filter((t) => isOverdue(t)).length;
  const groups = splitBySection(list.sections, tasks).filter((g) => g.section);
  const lateGroups = groups.map((g) => ({ g, days: sectionLateDays(g.section!, g.rows, today) })).filter((x) => x.days > 0);
  return (
    <div className="contain-scroll-y grid min-h-0 flex-1 content-start items-start gap-4 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_320px]" data-testid="list-overview">
      <div className="flex min-w-0 flex-col gap-4">
        <Block title="Tiến độ" testid="ov-progress">
          <div className="flex items-end gap-3"><span className="num text-2xl font-semibold leading-8 tabular-nums">{p.pct}%</span><span className="pb-0.5 text-xs text-muted-foreground tabular-nums">{p.done}/{p.total} việc xong</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-border-soft"><div className="h-full bg-primary" style={{ width: `${p.pct}%` }} /></div>
          <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground"><span>{open.length} việc đang mở</span><span className={cn(late > 0 && "font-medium text-bad")}>{late} quá hạn</span>{list.start_date && <span>Bắt đầu {list.start_date}</span>}{list.due_date && <span>Hạn {list.due_date}</span>}</p>
          {groups.length > 0 && (
            <ul className="flex flex-col gap-3 border-t border-border-soft pt-3" data-testid="ov-sections">
              {groups.map((g) => {
                const gp = progressOf(g.rows);
                const l = sectionLateDays(g.section!, g.rows, today);
                return (
                  <li key={g.key} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 truncate font-medium">{g.section!.name}</span><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{gp.done}/{gp.total}{g.section!.due_date ? ` · hạn ${g.section!.due_date.slice(8)}/${g.section!.due_date.slice(5, 7)}` : ""}{l ? <span className="ml-1 font-medium text-bad">Trễ {l} ngày</span> : null}</span></div>
                    <div className="h-1 overflow-hidden rounded-full bg-border-soft"><div className="h-full bg-primary" style={{ width: `${gp.pct}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
        </Block>
        <Block title="Mục tiêu" testid="ov-goal">{list.goal ? <p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{list.goal}</p> : <p className="text-sm text-muted-foreground">Chưa có mục tiêu.</p>}</Block>
        <Block title="Ghi chú" testid="ov-note"><ListNote key={list.id} list={list} /></Block>
        <Block title="Bình luận" testid="ov-comments"><Comments target={{ type: "list", id: list.id }} /></Block>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <Block title="Cần chú ý" testid="ov-attention">
          {lateGroups.length === 0 && late === 0 ? <p className="text-sm text-muted-foreground">Không có việc quá hạn.</p> : (
            <ul className="flex flex-col gap-2 text-sm">
              {lateGroups.map(({ g, days }) => <li key={g.key} className="flex items-start gap-2"><span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-bad-dot" /><span>Nhóm {g.section!.name} trễ {days} ngày, còn {g.rows.filter((t) => !t.parent_id && isOpenStatus(t.status)).length} việc mở.</span></li>)}
              {late > 0 && <li className="flex items-start gap-2"><span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-warn-dot" /><span>{late} việc quá hạn.</span></li>}
            </ul>
          )}
        </Block>
        {list.kind === "team" && (
          <Block title="Đội ngũ" count={list.members.length} testid="ov-team">
            <ul className="flex flex-col gap-2">{list.members.map((m) => <li key={m.user_id} className="flex items-center justify-between gap-2 text-sm"><PersonChip person={{ id: m.user_id, full_name: m.full_name ?? "Chưa rõ" }} /><span className="text-xs text-muted-foreground">{ROLE_LABEL[m.role]}</span></li>)}</ul>
            <p className="border-t border-border-soft pt-2 text-xs text-muted-foreground" data-testid="ov-approval">Duyệt: {list.approval === "required" ? "cần duyệt" : "không cần duyệt"}{list.default_approver_id ? ` · người duyệt mặc định ${people.get(list.default_approver_id)?.full_name ?? ""}` : ""}</p>
          </Block>
        )}
      </div>
    </div>
  );
}
