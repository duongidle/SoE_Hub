import type { FilterNode } from "@soe/shared";
import { ChevronDown, ListChecks } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, ErrorText, Select } from "@/components/ui/form";
import { EmptyState, ErrorState, FilteredEmptyState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterCard, FilterDivider, FilterSearch } from "@/components/ui/filter-bar";
import { cn } from "@/lib/utils";
import { useListNames, useSavedViews, useTaskPages } from "./api";
import { useRegisterOrder } from "./actions-context";
import { AdvancedChip, AdvancedFilter } from "./filters";
import { InboxProcess } from "./inbox-process";
import { useTaskMoves } from "./list-views/moves";
import { NameDialog, useViewActions } from "./saved-views";
import { SelectToggle, TaskActions } from "./task-actions";
import { quickFilter } from "./filter-model";
import { groupByDue, vnToday, type Group } from "./model";
import { QuickAdd, type QuickDefaults } from "./quick-add";
import { TaskRow } from "./task-row";
import { TriageButton } from "./triage";
import type { Task } from "./types";
import { useTick } from "./use-tick";

export type Grouping = "due" | "assignee" | "flat";

export interface ScreenSpec {
  /** Query identity and test id. */
  id: string;
  title: string;
  path: string;
  params: Record<string, string | number | boolean | undefined>;
  grouping: Grouping;
  /** The Inbox hides the status filter and says what is missing on each row. */
  inbox?: boolean;
  /** Hide the add line (the screens of other people's work). */
  noAdd?: boolean;
  defaults?: QuickDefaults;
  showAssignee?: boolean;
  /** A group shown first: tasks waiting for my approval. */
  pendingApproval?: boolean;
  emptyTitle: string;
  /** A saved filter of the person: the screen reads its filter (`saved_filter_id`) and the advanced filter edits the saved one. */
  saved?: string;
  /** Extra filters (`adv`) are not offered (a screen whose filter is its definition, like a tag). */
  noAdv?: boolean;
}

type Status = "open" | "closed" | "all";

function groupRows(rows: Task[], g: Grouping, now: Date): Group<Task>[] {
  if (g === "due") return groupByDue(rows, now);
  if (g === "flat") return rows.length ? [{ key: "all", label: "", rows }] : [];
  const review = rows.filter((r) => r.status === "review");
  const by = new Map<string, Task[]>();
  for (const r of rows.filter((x) => x.status !== "review")) {
    const k = r.assignee_name ?? "Chưa có người nhận";
    (by.get(k) ?? by.set(k, []).get(k)!).push(r);
  }
  const out: Group<Task>[] = [];
  if (review.length) out.push({ key: "review", label: "Chờ duyệt", rows: review, tone: "warn" });
  for (const [k, v] of by) out.push({ key: k, label: k, rows: v });
  return out;
}

/** The status, priority and name filters over a screen. */
function useFilters(inbox?: boolean) {
  const [status, setStatus] = useState<Status>("open");
  const [priority, setPriority] = useState("");
  const [q, setQ] = useState("");
  return { status: inbox ? "open" : status, setStatus, priority, setPriority, q, setQ };
}

function GroupBlock({ g, children }: { g: Group<Task>; children: React.ReactNode }) {
  const [shut, setShut] = useState(false);
  return (
    <section aria-label={g.label || undefined} data-testid={`group-${g.key}`}>
      {g.label && (
        <button type="button" onClick={() => setShut((s) => !s)} aria-expanded={!shut} className="flex min-h-11 w-full items-center gap-2 px-3 text-left sm:min-h-9">
          <ChevronDown size={14} aria-hidden className={cn("text-muted-foreground transition-transform", shut && "-rotate-90")} />
          <span className={cn("text-xs font-semibold uppercase tracking-wide", g.tone === "bad" ? "text-bad" : g.tone === "warn" ? "text-warn" : "text-muted-foreground")}>{g.label}</span>
          <span className="text-xs tabular-nums text-faint">{g.rows.length}</span>
        </button>
      )}
      {!shut && <ul>{children}</ul>}
    </section>
  );
}

/** A screen of tasks: add line, filters, groups, tick, "Tải thêm". The four screens of design 9.1 differ only in their `ScreenSpec`. */
export function TaskScreen({ spec, me, onOpen, autoProcess, onAutoDone }: { spec: ScreenSpec; me: string; onOpen: (id: string) => void; /** The address asked for Xử lý Inbox (the palette's command): it is open until `onAutoDone` (which clears the address). */ autoProcess?: boolean; onAutoDone?: () => void }) {
  const f = useFilters(spec.inbox);
  const filter = useMemo(() => quickFilter(f.q, f.priority), [f.q, f.priority]);
  const [advLocal, setAdvLocal] = useState<FilterNode | undefined>(undefined);
  const saved = useSavedViews(undefined, !!spec.saved);
  const view = spec.saved ? (saved.data ?? []).find((v) => v.id === spec.saved) : undefined;
  const views = useViewActions();
  const [saveAs, setSaveAs] = useState<FilterNode | null>(null);
  const [opened, setOpened] = useState(false);
  const processing = opened || (!!autoProcess && !!spec.inbox);
  const adv = spec.saved ? ((view?.filter as FilterNode | null | undefined) ?? undefined) : advLocal;
  const setAdv = (n: FilterNode | undefined) => (spec.saved ? void views.update(spec.saved, { filter: n ?? null }) : setAdvLocal(n));
  const moves = useTaskMoves(me);
  const q = useTaskPages(spec.id, spec.path, { ...spec.params, status: spec.inbox ? undefined : f.status, filter: filter as never, ...(spec.saved ? { saved_filter_id: spec.saved } : { adv: adv as never }) }, !spec.saved || !!view || saved.isError);
  const waiting = useTaskPages(`${spec.id}-approve`, "/workspace/tasks", { approver_id: me, status: "open" }, !!spec.pendingApproval);
  const { tick, dialog } = useTick();
  const now = new Date();
  const today = vnToday(now);
  const rows = q.rows;
  const waitingRows = waiting.rows.filter((r) => r.status === "review");
  const names = useListNames([...rows, ...waitingRows].map((r) => r.list_id));
  const groups = useMemo(() => groupRows(rows, spec.grouping, now), [rows, spec.grouping]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = !!(f.q || f.priority || (!spec.inbox && f.status !== "open") || (!spec.saved && adv));
  const clear = () => { f.setQ(""); f.setPriority(""); f.setStatus("open"); if (!spec.saved) setAdvLocal(undefined); };
  const order = [...waitingRows, ...groups.flatMap((g) => g.rows)].map((r) => r.id);
  const renderRow = (t: Task) => <TaskRow key={t.id} task={t} today={today} me={me} listName={t.list_id ? names.get(t.list_id)?.name : undefined} showAssignee={spec.showAssignee} missing={spec.inbox} onOpen={onOpen} onTick={(x) => void tick(x)} trailing={spec.inbox ? <TriageButton task={t} /> : undefined} />;
  return (
    <TaskActions me={me} tasks={[...rows, ...waitingRows]} moves={moves} onOpen={onOpen}>
    <Order ids={order} />
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid={`screen-${spec.id}`}>
      {!spec.noAdd && <QuickAdd defaults={spec.defaults} />}
      <FilterCard>
        <FilterSearch value={f.q} onChange={f.setQ} placeholder="Tìm theo tên việc" label="Tìm theo tên việc" />
        <FilterDivider />
        <div className="flex min-w-0 gap-2">
          <Select value={f.priority} onChange={(e) => f.setPriority(e.target.value)} aria-label="Lọc theo ưu tiên">
            <option value="">Mọi ưu tiên</option>
            <option value="high">Ưu tiên cao</option>
            <option value="medium">Ưu tiên trung bình</option>
            <option value="low">Ưu tiên thấp</option>
          </Select>
          {!spec.inbox && (
            <Select value={f.status} onChange={(e) => f.setStatus(e.target.value as Status)} aria-label="Lọc theo trạng thái">
              <option value="open">Đang mở</option>
              <option value="closed">Đã đóng</option>
              <option value="all">Tất cả</option>
            </Select>
          )}
        </div>
      </FilterCard>
      <div className="flex flex-wrap items-center gap-2" data-testid="screen-tools">
        {!spec.noAdv && <AdvancedFilter value={adv} onChange={setAdv} fields={[]} status={spec.inbox ? "open" : f.status} meId={me} onSave={spec.saved ? undefined : setSaveAs} />}
        {!spec.noAdv && <AdvancedChip value={adv} onClear={() => setAdv(undefined)} />}
        <SelectToggle />
        {spec.inbox && <Button variant="secondary" onClick={() => setOpened(true)} data-testid="inbox-process-btn"><ListChecks size={15} aria-hidden /> Xử lý Inbox</Button>}
      </div>
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto rounded-card border border-border bg-card shadow-card" data-testid="task-scroll">
        {q.isLoading ? (
          <div className="flex flex-col gap-2 p-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <>
            {waitingRows.length > 0 && (
              <GroupBlock g={{ key: "approve", label: "Chờ tôi duyệt", rows: waitingRows, tone: "warn" }}>{waitingRows.map(renderRow)}</GroupBlock>
            )}
            {groups.map((g) => <GroupBlock key={g.key} g={g}>{g.rows.map(renderRow)}</GroupBlock>)}
            {rows.length === 0 && waitingRows.length === 0 && (filtered ? <FilteredEmptyState onClear={clear} /> : <EmptyState title={spec.emptyTitle} />)}
            {q.hasNextPage && (
              <div className="flex justify-center p-3"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button></div>
            )}
          </>
        )}
      </div>
      <ErrorText error={q.isError ? null : q.error} />
      {dialog}
      {moves.dialog}
      {saveAs && <NameDialog title="Lưu thành bộ lọc" confirm="Lưu" onClose={() => setSaveAs(null)} onSave={(name) => views.create(name, "all", null, { view_type: null, filter: saveAs, group_by: null, sort: null, columns: null })} />}
      {processing && <InboxProcess me={me} onClose={() => { setOpened(false); onAutoDone?.(); }} onOpen={onOpen} />}
    </div>
    </TaskActions>
  );
}

/** Tells the selection the order the rows are shown in (it needs the context of TaskActions, so it is a child). */
function Order({ ids }: { ids: string[] }) {
  useRegisterOrder(ids);
  return null;
}
