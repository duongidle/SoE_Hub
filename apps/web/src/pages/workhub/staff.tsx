import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar } from "@/components/ui/person";
import { FilterCard } from "@/components/ui/filter-bar";
import { apiList, qs } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useListNames, useTaskPages, WS } from "./api";
import { addDays, vnToday } from "./model";
import { TaskRow } from "./task-row";
import type { Task } from "./types";
import { useTick } from "./use-tick";

interface Member { id: string; full_name: string; roles: string[]; leader_id: string | null; manager_id: string | null; status: string }
type Kind = "open" | "late" | "review" | "closed";

/** The people under me: a Leader sees the people of their team, a Manager everyone of the tree (design 4.2). */
function useStaff(me: string, isManager: boolean) {
  return useQuery({
    queryKey: [WS, "staff", me, isManager],
    queryFn: async () => {
      const r = await apiList<Member>(`/org/members${qs({ limit: 200, filter: { field: "status", op: "eq", value: "active" } })}`);
      return r.data.filter((m) => m.id !== me && !m.roles.includes("guest") && !m.roles.includes("admin") && (isManager || m.leader_id === me));
    },
    staleTime: 60_000,
  });
}

function Person({ m, kind, me, open, onToggle, onOpen }: { m: Member; kind: Kind; me: string; open: boolean; onToggle: () => void; onOpen: (id: string) => void }) {
  const today = vnToday();
  const params = kind === "closed" ? { assignee_id: m.id, status: "closed" } : kind === "review" ? { assignee_id: m.id, status: "review" } : kind === "late" ? { assignee_id: m.id, status: "open", due_to: addDays(today, -1) } : { assignee_id: m.id, status: "open" };
  const q = useTaskPages(`staff-${m.id}-${kind}`, "/workspace/tasks", params, open);
  const names = useListNames(q.rows.map((r) => r.list_id));
  const { tick, dialog } = useTick();
  return (
    <section className="border-b border-border-soft last:border-b-0" data-testid="staff-person" aria-label={m.full_name}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 px-3 text-left sm:min-h-10">
        <ChevronDown size={14} aria-hidden className={cn("text-muted-foreground transition-transform", !open && "-rotate-90")} />
        <Avatar name={m.full_name} />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{m.full_name}</span>
        {open && !q.isLoading && <span className="text-xs tabular-nums text-muted-foreground">{q.rows.length}{q.hasNextPage ? "+" : ""} việc</span>}
      </button>
      {open && (
        q.isLoading ? <div className="px-3 pb-3"><Skeleton className="h-10 w-full" /></div>
        : q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} />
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

/** "Nhân viên của tôi", tab Việc: the public tasks of each person under me, one block per person. */
export function StaffScreen({ me, isManager, onOpen }: { me: string; isManager: boolean; onOpen: (id: string) => void }) {
  const staff = useStaff(me, isManager);
  const [kind, setKind] = useState<Kind>("open");
  const [shut, setShut] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setShut((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="screen-staff">
      <FilterCard>
        <Segmented label="Lọc việc" role="radio" size="sm" value={kind} onChange={setKind} items={[{ value: "open", label: "Đang mở" }, { value: "late", label: "Quá hạn" }, { value: "review", label: "Chờ duyệt" }, { value: "closed", label: "Đã đóng" }]} />
      </FilterCard>
      <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto rounded-card border border-border bg-card shadow-card">
        {staff.isLoading ? <div className="p-3"><Skeleton className="h-10 w-full" /></div>
          : staff.isError ? <ErrorState error={staff.error} onRetry={() => void staff.refetch()} />
          : (staff.data ?? []).length === 0 ? <EmptyState title="Chưa có nhân viên nào" />
          : staff.data!.map((m, i) => <Person key={m.id + kind} m={m} kind={kind} me={me} open={i < 3 ? !shut.has(m.id) : shut.has(m.id)} onToggle={() => toggle(m.id)} onOpen={onOpen} />)}
      </div>
    </div>
  );
}
