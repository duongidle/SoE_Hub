import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, Select } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { bulkUpdate, useAct, useDeparted } from "./api";
import { PersonSelect } from "./fields";
import { dueText, PRIORITY_LABEL, STATUS_LABEL, vnToday } from "./model";
import { handoverSummary, REASON_LABEL } from "./departed-model";
import type { DepartedItem } from "./types";

const CHUNK = 200;

/**
 * "Việc của người đã rời" (design 4.2): the open public tasks the Leader or Manager sees whose receiver left the tree or was locked. Tick some (or the page) and hand
 * them to a person: one `workspace.task.bulk_update` with `changes.assignee_id`, each task through its own rules, so the answer says which ones moved.
 */
export function DepartedSection({ onOpen }: { onOpen: (id: string) => void }) {
  const [person, setPerson] = useState("");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [shut, setShut] = useState(false);
  const [busy, setBusy] = useState(false);
  const act = useAct();
  const today = vnToday();
  const q = useDeparted(person, page);
  const d = q.data;
  // Hidden until there is something to hand over, so a team with nobody gone sees no empty block.
  if (!d || (d.total === 0 && !person)) return q.isError ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : q.isLoading ? <Skeleton className="h-10 w-full" /> : null;
  const ids = d.items.map((t) => t.id);
  const allOnPage = ids.length > 0 && ids.every((id) => picked.has(id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const togglePage = () => setPicked((s) => { const n = new Set(s); for (const id of ids) { if (allOnPage) n.delete(id); else n.add(id); } return n; });
  const pages = Math.max(1, Math.ceil(d.total / d.page_size));
  const give = async (to: { id: string; full_name: string }) => {
    const all = [...picked];
    setBusy(true);
    let ok = 0;
    let failed = 0;
    let firstError = "";
    for (let i = 0; i < all.length; i += CHUNK) {
      const r = await act(() => bulkUpdate({ ids: all.slice(i, i + CHUNK), changes: { assignee_id: to.id } }));
      if (!r) { failed += all.slice(i, i + CHUNK).length; continue; }
      ok += r.ok;
      failed += r.failed;
      firstError ||= r.results.find((x) => !x.ok)?.error?.message ?? "";
    }
    setBusy(false);
    setPicked(new Set());
    setPerson("");
    setPage(1);
    const text = handoverSummary(ok, failed, to.full_name, firstError);
    if (failed > 0) notify.error(text); else notify.ok(text);
  };
  return (
    <section className="rounded-card border border-border bg-card shadow-card" data-testid="departed" aria-label="Việc của người đã rời">
      <button type="button" onClick={() => setShut((s) => !s)} aria-expanded={!shut} className="flex min-h-11 w-full items-center gap-2 px-3 text-left sm:min-h-10">
        <ChevronDown size={14} aria-hidden className={cn("text-muted-foreground transition-transform", shut && "-rotate-90")} />
        <span className="text-sm font-semibold">Việc của người đã rời</span>
        <Badge tone="warn" data-testid="departed-count">{d.total}</Badge>
      </button>
      {!shut && (
        <div className="flex flex-col gap-2 border-t border-border-soft px-3 pb-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[12rem]">
              <Select value={person} onChange={(e) => { setPerson(e.target.value); setPage(1); setPicked(new Set()); }} aria-label="Lọc theo người đã rời" data-testid="departed-person">
                <option value="">Mọi người đã rời</option>
                {d.people.map((p) => <option key={p.user_id} value={p.user_id}>{`${p.full_name ?? "Chưa rõ"} (${p.open_tasks})`}</option>)}
              </Select>
            </div>
            <label className="inline-flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={allOnPage} onChange={togglePage} aria-label="Chọn cả trang" data-testid="departed-all" />Chọn cả trang</label>
            {picked.size > 0 && (
              <span className="ml-auto flex items-center gap-2" data-testid="departed-bar">
                <span className="text-sm tabular-nums">Đã chọn {picked.size}</span>
                <PersonSelect label="Giao lại cho" excludeIds={d.people.map((p) => p.user_id)} onPick={(p) => { if (p) void give({ id: p.id, full_name: p.full_name }); }} trigger={<Button loading={busy} data-testid="departed-give">Giao lại cho…</Button>} />
              </span>
            )}
          </div>
          <ul>
            {d.items.map((t) => <DepartedRow key={t.id} t={t} today={today} checked={picked.has(t.id)} onToggle={() => toggle(t.id)} onOpen={onOpen} />)}
          </ul>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-2 text-xs tabular-nums text-muted-foreground">
              <Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trang trước</Button>
              <span>{page}/{pages}</span>
              <Button variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Trang sau</Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function DepartedRow({ t, today, checked, onToggle, onOpen }: { t: DepartedItem; today: string; checked: boolean; onToggle: () => void; onOpen: (id: string) => void }) {
  return (
    <li className="flex min-h-11 items-center gap-2 border-b border-border-soft py-1 last:border-b-0 sm:min-h-10" data-testid="departed-row">
      <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`Chọn ${t.name}`} className="size-4 shrink-0" />
      <button type="button" onClick={() => onOpen(t.id)} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 text-left">
        <span className="min-w-0 truncate text-sm">{t.name}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>{t.assignee_name ?? "Chưa rõ"} · {REASON_LABEL[t.assignee_reason]}</span>
          {t.list_name && <span>{t.list_name}</span>}
          <span>{STATUS_LABEL[t.status] ?? t.status}</span>
          {t.priority && <span>Ưu tiên {PRIORITY_LABEL[t.priority]?.toLowerCase()}</span>}
          {t.due_date && <span className={cn("tabular-nums", t.overdue && "font-medium text-bad")}>Hạn {dueText(t.due_date, t.due_at, today)}</span>}
        </span>
      </button>
    </li>
  );
}
