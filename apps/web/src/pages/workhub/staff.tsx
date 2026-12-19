import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { FilterSearch } from "@/components/ui/filter-bar";
import { PersonChip } from "./list-views/chips";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useListNames, useTaskPages, WS } from "./api";
import { vnToday } from "./model";
import { TaskRow } from "./task-row";
import type { Task } from "./types";
import { useTick } from "./use-tick";
import { StaffSummary } from "./summary";
import { DepartedSection } from "./departed";
import { StaffWorkloadTab } from "./workload/staff-workload";

interface StaffPerson { id: string; full_name: string; roles: string[]; open: number; late: number; review: number; closed: number }
interface StaffOverview { days: number; people: StaffPerson[] }
type Kind = "open" | "late" | "review" | "closed";

/** The people under me and their numbers, all counted by the server (design 4.2): one command, no counting here. */
function useStaff() {
  return useQuery({ queryKey: [WS, "staff"], queryFn: () => api<StaffOverview>("GET", "/workspace/staff"), staleTime: 30_000 });
}

function Person({ m, kind, me, open, onToggle, onOpen }: { m: StaffPerson; kind: Kind; me: string; open: boolean; onToggle: () => void; onOpen: (id: string) => void }) {
  const today = vnToday();
  const q = useTaskPages(`staff-${m.id}-${kind}`, `/workspace/staff/${m.id}/tasks`, { kind }, open);
  const names = useListNames(q.rows.map((r) => r.list_id));
  const { tick, dialog } = useTick();
  return (
    <section className="border-b border-border-soft last:border-b-0" data-testid="staff-person" aria-label={m.full_name}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2.5 px-4 py-2.5 text-left">
        <ChevronDown size={12} aria-hidden className={cn("text-faint transition-transform", !open && "-rotate-90")} />
        <PersonChip name={m.full_name} size={24} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{m.full_name}</span>
        <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground" data-testid="staff-counts">
          <span title="Đang mở">{m.open} mở</span>
          {m.late > 0 && <span className="rounded-full bg-bad-bg px-2 py-px text-[11px] font-medium text-bad" title="Quá hạn">{m.late} quá hạn</span>}
          {m.review > 0 && <span className="rounded-full bg-warn-bg px-2 py-px text-[11px] font-medium text-warn" title="Chờ duyệt">{m.review} chờ duyệt</span>}
        </span>
      </button>
      {open && (
        q.isLoading ? <div className="px-3 pb-3"><Skeleton className="h-10 w-full" /></div>
        : q.isError && q.data === undefined ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        : (
          <>
            {q.rows.length === 0 ? <p className="px-11 pb-3 text-sm text-muted-foreground">Không có việc nào.</p> : (
              <ul>
                {q.rows.map((t: Task) => (
                  <TaskRow key={t.id} task={t} today={today} me={me} listName={t.list_id ? names.get(t.list_id)?.name : undefined} onOpen={onOpen} onTick={(x) => void tick(x)}
                    trailing={t.due_change_count > 0 ? <span className="shrink-0 pr-3 text-xs tabular-nums text-muted-foreground" title="Số lần dời hạn">Dời {t.due_change_count} lần</span> : undefined} />
                ))}
              </ul>
            )}
            {q.hasNextPage && <div className="flex justify-center p-2"><Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button></div>}
          </>
        )
      )}
      {dialog}
    </section>
  );
}

/** "Nhân viên của tôi": the tab Việc (the public tasks of each person under me, one block per person) and the tab Summary. */
export function StaffScreen({ me, onOpen }: { me: string; onOpen: (id: string) => void }) {
  const [tab, setTab] = useState<"tasks" | "workload" | "summary">("tasks");
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-staff-tabs">
      <Segmented label="Tab" role="tab" className="self-end" value={tab} onChange={setTab} items={[{ value: "tasks", label: "Việc", testid: "staff-tab-tasks" }, { value: "workload", label: "Workload", testid: "staff-tab-workload" }, { value: "summary", label: "Summary", testid: "staff-tab-summary" }]} />
      {tab === "tasks" ? <StaffTasks me={me} onOpen={onOpen} /> : tab === "workload" ? <StaffWorkloadTab onOpen={onOpen} /> : <StaffSummary />}
    </div>
  );
}

function StaffTasks({ me, onOpen }: { me: string; onOpen: (id: string) => void }) {
  const staff = useStaff();
  const [kind, setKind] = useState<Kind>("open");
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [text, setText] = useState("");
  const toggle = (id: string) => setShut((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const needle = text.trim().toLowerCase();
  const people = (staff.data?.people ?? []).filter((m) => !needle || m.full_name.toLowerCase().includes(needle));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-staff">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented tone="accent" label="Lọc việc" role="radio" value={kind} onChange={setKind} items={[{ value: "open", label: "Đang mở", tone: "info" }, { value: "late", label: "Quá hạn", tone: "bad" }, { value: "review", label: "Chờ duyệt", tone: "warn" }, { value: "closed", label: `Đóng ${staff.data?.days ?? 30} ngày`, tone: "ok" }]} />
        <FilterSearch value={text} onChange={setText} placeholder="Tìm nhân viên" label="Tìm nhân viên" testid="staff-search" />
      </div>
      <div className="scroll-room contain-scroll-y flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      <div className="overflow-hidden rounded-card bg-card shadow-surface">
        {staff.isLoading ? <div className="p-3"><Skeleton className="h-10 w-full" /></div>
          : staff.isError && staff.data === undefined ? <ErrorState error={staff.error} onRetry={() => void staff.refetch()} />
          : (staff.data?.people ?? []).length === 0 ? <EmptyState title="Chưa có nhân viên nào" />
          : people.length === 0 ? <EmptyState title="Không thấy nhân viên nào" />
          : people.map((m, i) => <Person key={m.id + kind} m={m} kind={kind} me={me} open={i < 3 ? !shut.has(m.id) : shut.has(m.id)} onToggle={() => toggle(m.id)} onOpen={onOpen} />)}
      </div>
      <DepartedSection onOpen={onOpen} />
      </div>
    </div>
  );
}
