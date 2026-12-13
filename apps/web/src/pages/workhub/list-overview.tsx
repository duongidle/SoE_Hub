import { useQueryClient } from "@tanstack/react-query";
import { SectionTitle } from "@/components/ui/v2";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { put, useFolders, usePeopleByIds, WS } from "./api";
import { Comments } from "./comments";
import { PersonChip } from "./list-views/chips";
import { progressOf, sectionLateDays, splitBySection } from "./list-views/progress";
import { isOpenStatus, isOverdue, PRIORITY_LABEL, ROLE_LABEL, vnToday } from "./model";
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

function Block({ title, count, right, className, children, testid }: { title: string; count?: number | string; right?: React.ReactNode; className?: string; children: React.ReactNode; testid?: string }) {
  return <section className={cn("flex flex-col gap-3 rounded-2xl border border-border-soft bg-card p-4", className)} data-testid={testid}><SectionTitle as="h3" count={count} right={right}>{title}</SectionTitle>{children}</section>;
}

const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Tab Tổng quan (design 9.1): two columns. Left: progress with the groups of work and their deadlines, goal, note, comments. Right: what needs attention, the team and the approval setting. */
export function ListOverview({ list, tasks }: { list: ListDetail; tasks: Task[] }) {
  const today = vnToday();
  const people = usePeopleByIds([list.default_approver_id]);
  const p = progressOf(tasks);
  const open = tasks.filter((t) => !t.parent_id && isOpenStatus(t.status));
  const late = open.filter((t) => isOverdue(t)).length;
  const all = splitBySection(list.sections, tasks);
  const groups = all.filter((g) => g.section);
  // The tasks of no group are a row too, once the list has groups at all.
  const rows = groups.length > 0 ? all.filter((g) => g.section || g.rows.length > 0) : [];
  const folders = useFolders();
  const folder = (folders.data ?? []).find((f) => f.id === (list.folder_id ?? list.personal_folder_id));
  const lateGroups = groups.map((g) => ({ g, days: sectionLateDays(g.section!, g.rows, today) })).filter((x) => x.days > 0);
  return (
    <div className="contain-scroll-y grid min-h-0 flex-1 content-start items-start gap-4 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_320px]" data-testid="list-overview">
      <div className="flex min-w-0 flex-col gap-4">
        <Block title="Tiến độ" testid="ov-progress" right={(list.start_date || list.due_date) && <span className="text-xs text-muted-foreground tabular-nums">{[list.start_date && `Bắt đầu ${dm(list.start_date)}`, list.due_date && `Hạn ${dm(list.due_date)}`].filter(Boolean).join(" · ")}</span>}>
          <div className="flex items-center gap-3"><span className="num text-[28px] font-semibold leading-9 tabular-nums">{p.pct}%</span><div className="h-2 flex-1 overflow-hidden rounded-full bg-lane"><div className="h-full rounded-full bg-primary" style={{ width: `${p.pct}%` }} /></div><span className="text-xs text-muted-foreground tabular-nums">{p.done}/{p.total} việc xong</span></div>
          {rows.length > 0 && (
            <ul className="flex flex-col gap-2" data-testid="ov-sections">
              {rows.map((g) => {
                const gp = progressOf(g.rows);
                const l = g.section ? sectionLateDays(g.section, g.rows, today) : 0;
                return (
                  <li key={g.key} className="grid grid-cols-[minmax(0,5rem)_minmax(2.5rem,1fr)_auto_auto] items-center gap-2 text-[13px]">
                    <span className="truncate text-[13px] font-medium">{g.section?.name ?? "Không có nhóm"}</span>
                    <div className="h-1.5 overflow-hidden rounded-full bg-lane"><div className="h-full rounded-full bg-primary" style={{ width: `${gp.pct}%` }} /></div>
                    <span className="text-right text-xs tabular-nums text-muted-foreground">{gp.done}/{gp.total} xong</span>
                    <span className={cn("text-right text-xs tabular-nums", l > 0 ? "font-medium text-bad" : "text-muted-foreground")}>{l > 0 ? `Trễ ${l} ngày` : g.section?.due_date ? `Hạn ${dm(g.section.due_date)}` : "–"}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Block>
        <Block title="Mục tiêu" testid="ov-goal">{list.goal ? <p className="whitespace-pre-wrap text-sm leading-5 [overflow-wrap:anywhere]">{list.goal}</p> : <p className="text-sm text-muted-foreground">Chưa có mục tiêu.</p>}</Block>
        <Block title="Ghi chú" testid="ov-note"><ListNote key={list.id} list={list} /></Block>
        <Block title="Bình luận" testid="ov-comments"><Comments target={{ type: "list", id: list.id }} /></Block>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <Block title="Cần chú ý" testid="ov-attention" className={lateGroups.length > 0 || late > 0 ? "border-warn-border bg-warn-bg [&_h3]:text-warn" : undefined}>
          {lateGroups.length === 0 && late === 0 ? <p className="text-sm text-muted-foreground">Không có việc quá hạn.</p> : (
            <ul className="flex flex-col gap-1.5 text-[13px] leading-5">
              {lateGroups.map(({ g, days }) => <li key={g.key}>Nhóm {g.section!.name} trễ {days} ngày, còn {g.rows.filter((t) => !t.parent_id && isOpenStatus(t.status)).length} việc mở.</li>)}
              {late > 0 && <li>{late} việc quá hạn.</li>}
            </ul>
          )}
        </Block>
        {list.kind === "team" && (
          <>
            <Block title="Đội ngũ" count={list.members.length} testid="ov-team">
              <ul className="flex flex-col gap-3">{list.members.map((m) => <li key={m.user_id} className="flex items-center gap-2.5 text-sm"><PersonChip name={m.full_name ?? "Chưa rõ"} size={24} /><span className="flex min-w-0 flex-col leading-tight"><span className="truncate">{m.full_name ?? "Chưa rõ"}</span><span className="text-xs text-muted-foreground">{ROLE_LABEL[m.role]}</span></span></li>)}</ul>
            </Block>
            <section className="rounded-2xl border border-border-soft bg-card p-4" data-testid="ov-approval">
              <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
                <dt className="text-muted-foreground">Duyệt</dt><dd>{list.approval === "required" ? "Cần duyệt" : "Không cần duyệt"}</dd>
                {list.default_approver_id && <><dt className="text-muted-foreground">Người duyệt</dt><dd className="truncate">{people.get(list.default_approver_id)?.full_name ?? ""}</dd></>}
                {list.priority && <><dt className="text-muted-foreground">Ưu tiên list</dt><dd className={cn("font-medium", list.priority === "high" ? "text-bad" : list.priority === "medium" ? "text-warn" : "text-info")}>{PRIORITY_LABEL[list.priority]}</dd></>}
                {folder && <><dt className="text-muted-foreground">Thư mục</dt><dd className="truncate">{folder.name}</dd></>}
              </dl>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
