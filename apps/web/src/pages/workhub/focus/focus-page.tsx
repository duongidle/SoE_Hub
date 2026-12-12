import { Plus, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, Input, Modal, Textarea } from "@/components/ui/form";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { addDays, vnDateOf, vnTime, vnToday } from "../model";
import { canFloat, openFloat } from "../floating";
import { clockText, DEFAULT_POMODORO, hoursText, localToInstant, manualProblem, SESSION_LABEL, type FocusKind, type FocusSession } from "./focus-model";
import { FocusPanel } from "./focus-panel";
import { lastKind, useFocusActions, useFocusList, useFocusView, useMyOpenTasks, usePomodoro } from "./use-focus";

/** Picks the task a session is for (or none): a filter over the open tasks I receive. */
function TaskPick({ me, value, name, onPick }: { me: string; value: string | null; name: string | null; onPick: (id: string | null, name: string | null) => void }) {
  const tasks = useMyOpenTasks(me);
  const [q, setQ] = useState("");
  const found = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (tasks.data ?? []).filter((t) => !k || t.name.toLowerCase().includes(k)).slice(0, 6);
  }, [tasks.data, q]);
  if (value) {
    return (
      <div className="flex min-h-10 items-center gap-2 rounded-lg border border-border bg-muted px-3 text-sm" data-testid="focus-task-chosen">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <button type="button" aria-label="Bỏ việc đã chọn" onClick={() => onPick(null, null)} className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-border"><X size={14} aria-hidden /></button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="relative"><Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden /><Input className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Gắn một việc của tôi (không bắt buộc)" aria-label="Tìm việc để Focus" data-testid="focus-task-search" /></div>
      {q.trim() && (
        <ul className="flex flex-col" data-testid="focus-task-found">
          {found.length === 0 && <li className="px-2 py-2 text-sm text-muted-foreground">Không có việc nào khớp.</li>}
          {found.map((t) => <li key={t.id}><button type="button" onClick={() => { onPick(t.id, t.name); setQ(""); }} className="min-h-10 w-full truncate rounded-lg px-2 text-left text-sm hover:bg-primary-soft" data-testid="focus-task-option">{t.name}</button></li>)}
        </ul>
      )}
    </div>
  );
}

function StartForm({ me }: { me: string }) {
  const a = useFocusActions();
  const { pomodoro } = usePomodoro();
  const [kind, setKind] = useState<FocusKind>(lastKind);
  const [task, setTask] = useState<{ id: string; name: string } | null>(null);
  return (
    <div className="flex flex-col gap-3" data-testid="focus-start-form">
      <Segmented label="Kiểu Focus" role="radio" value={kind} onChange={setKind} items={[{ value: "pomodoro", label: `Pomodoro ${pomodoro.work_min}/${pomodoro.break_min}` }, { value: "stopwatch", label: "Bấm giờ xuôi" }]} />
      <TaskPick me={me} value={task?.id ?? null} name={task?.name ?? null} onPick={(id, name) => setTask(id ? { id, name: name! } : null)} />
      <Button onClick={() => void a.start({ kind, task_id: task?.id })} data-testid="focus-start">Bắt đầu</Button>
    </div>
  );
}

function PomodoroSettings() {
  const { pomodoro, save } = usePomodoro();
  const [w, setW] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  const work = w ?? String(pomodoro.work_min), rest = b ?? String(pomodoro.break_min);
  const wn = Number(work), bn = Number(rest);
  const ok = Number.isInteger(wn) && wn >= 1 && wn <= 240 && Number.isInteger(bn) && bn >= 0 && bn <= 120;
  const dirty = ok && (wn !== pomodoro.work_min || bn !== pomodoro.break_min);
  return (
    <div className="flex flex-wrap items-end gap-3" data-testid="focus-settings">
      <label className="flex flex-col gap-1 text-xs font-medium">Phút làm<Input type="number" min={1} max={240} value={work} onChange={(e) => setW(e.target.value)} className="w-24" data-testid="focus-work-min" /></label>
      <label className="flex flex-col gap-1 text-xs font-medium">Phút nghỉ<Input type="number" min={0} max={120} value={rest} onChange={(e) => setB(e.target.value)} className="w-24" data-testid="focus-break-min" /></label>
      <Button variant="secondary" disabled={!dirty} data-testid="focus-settings-save" onClick={() => void save({ work_min: wn, break_min: bn }).then((r) => { if (r) { setW(null); setB(null); } })}>Lưu</Button>
      {(pomodoro.work_min !== DEFAULT_POMODORO.work_min || pomodoro.break_min !== DEFAULT_POMODORO.break_min) && <Button variant="ghost" onClick={() => void save(DEFAULT_POMODORO).then(() => { setW(null); setB(null); })}>Về 25/5</Button>}
    </div>
  );
}

function ManualDialog({ me, onClose }: { me: string; onClose: () => void }) {
  const a = useFocusActions();
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const [task, setTask] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const problem = manualProblem(start, end);
  const today = vnToday();
  return (
    <Modal title="Thêm phiên bù" open onClose={onClose}>
      <div className="flex flex-col gap-3" data-testid="focus-manual">
        <TaskPick me={me} value={task?.id ?? null} name={task?.name ?? null} onPick={(id, name) => setTask(id ? { id, name: name! } : null)} />
        <label className="flex flex-col gap-1 text-xs font-medium">Bắt đầu<Input type="datetime-local" value={start} min={`${addDays(today, -60)}T00:00`} onChange={(e) => setStart(e.target.value)} data-testid="focus-manual-start" /></label>
        <label className="flex flex-col gap-1 text-xs font-medium">Kết thúc<Input type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} data-testid="focus-manual-end" /></label>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ghi chú (không bắt buộc)" rows={2} maxLength={500} aria-label="Ghi chú" />
        {start && end && problem && <p className="text-sm text-bad">{problem}</p>}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button disabled={!!problem} loading={busy} data-testid="focus-manual-ok" onClick={async () => { setBusy(true); const r = await a.addManual({ task_id: task?.id, started_at: localToInstant(start), ended_at: localToInstant(end), note: note.trim() || undefined }); setBusy(false); if (r) onClose(); }}>Thêm</Button></div>
      </div>
    </Modal>
  );
}

function SessionRow({ s }: { s: FocusSession }) {
  const a = useFocusActions();
  const [sure, setSure] = useState(false);
  return (
    <li className="flex min-h-12 items-center gap-3 border-b border-border-soft px-3 py-1.5 last:border-b-0" data-testid="focus-session">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{s.task_name ?? (s.task_id ? "Việc không còn xem được" : "Không gắn việc")}</div>
        <div className="truncate text-xs text-muted-foreground">{vnTime(s.started_at)}{s.ended_at ? ` – ${vnTime(s.ended_at)}` : " – đang chạy"} · {SESSION_LABEL[s.kind]}{s.note ? ` · ${s.note}` : ""}</div>
      </div>
      <span className="shrink-0 text-sm tabular-nums" data-testid="focus-session-time">{clockText(s.focus_sec)}</span>
      {s.state === "ended" && (sure
        ? <><Button variant="ghost" className="text-bad !px-2" data-testid="focus-session-delete-ok" onClick={() => { setSure(false); void a.cancel(s.id); }}>Xoá</Button><Button variant="ghost" className="!px-2" onClick={() => setSure(false)}>Giữ</Button></>
        : <Button variant="ghost" className="!px-2 text-muted-foreground" aria-label="Xoá phiên" data-testid="focus-session-delete" onClick={() => setSure(true)}><X size={14} aria-hidden /></Button>)}
    </li>
  );
}

/** "Focus": the clock (or the way to start one), the Pomodoro settings, a session added by hand, and my sessions of the last two weeks. */
export function FocusScreen({ me }: { me: string }) {
  const { session, brk } = useFocusView();
  const today = vnToday();
  const from = addDays(today, -13);
  const list = useFocusList(from, today);
  const [manual, setManual] = useState(false);
  const days = useMemo(() => {
    const g = new Map<string, FocusSession[]>();
    for (const s of list.data ?? []) { const d = vnDateOf(s.started_at); g.set(d, [...(g.get(d) ?? []), s]); }
    return [...g.entries()].sort((x, y) => (x[0] < y[0] ? 1 : -1));
  }, [list.data]);
  const ended = (list.data ?? []).filter((s) => s.state === "ended");
  const todayRows = ended.filter((s) => vnDateOf(s.started_at) === today);
  const sum = (rows: FocusSession[]) => rows.reduce((n, r) => n + r.focus_sec, 0);
  return (
    <div className="contain-scroll-y grid min-h-0 flex-1 content-start items-start gap-4 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_380px]" data-testid="screen-focus">
      <section className="rounded-card border border-border-soft bg-card p-6">
        {session || brk ? (
          <div className="mx-auto flex max-w-md flex-col gap-3">
            <FocusPanel variant="page" />
            {canFloat() && <Button variant="ghost" className="self-center" data-testid="focus-float" onClick={() => openFloat({ key: "focus", kind: "focus" })}>Cửa sổ nổi</Button>}
          </div>
        ) : <div className="mx-auto w-full max-w-md"><StartForm me={me} /></div>}
        <div className="mt-6 flex justify-center border-t border-border-soft pt-4"><PomodoroSettings /></div>
      </section>
      <section className="rounded-card border border-border-soft bg-card">
        <div className="flex items-center gap-2 px-4 py-3"><h3 className="flex-1 text-[15px] font-semibold">Phiên của tôi <span className="text-xs font-normal text-faint">14 ngày</span></h3><Button variant="secondary" onClick={() => setManual(true)} data-testid="focus-manual-open"><Plus size={14} aria-hidden /> Thêm phiên bù</Button></div>
        <div className="grid grid-cols-2 divide-x divide-border-soft border-y border-border-soft text-center" data-testid="focus-summary">
          <div className="px-3 py-2"><div className="text-xs text-muted-foreground">Hôm nay</div><div className="num text-lg font-semibold tabular-nums">{hoursText(sum(todayRows))}</div><div className="text-xs text-faint">{todayRows.length} phiên</div></div>
          <div className="px-3 py-2"><div className="text-xs text-muted-foreground">14 ngày</div><div className="num text-lg font-semibold tabular-nums">{hoursText(sum(ended))}</div><div className="text-xs text-faint">{ended.length} phiên</div></div>
        </div>
        {list.isLoading ? <div className="p-3"><Skeleton className="h-10 w-full" /></div>
          : list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          : days.length === 0 ? <EmptyState title="Chưa có phiên Focus nào" />
          : days.map(([d, rows]) => {
            const total = rows.filter((r) => r.state === "ended").reduce((n, r) => n + r.focus_sec, 0);
            return (
              <div key={d} data-testid="focus-day">
                <div className={cn("flex items-center justify-between bg-muted px-4 py-1 text-xs font-medium text-muted-foreground")}><span>{d === today ? `Hôm nay · ${d}` : d}</span><span className="tabular-nums" data-testid="focus-day-total">{hoursText(total)}</span></div>
                <ul>{rows.map((s) => <SessionRow key={s.id} s={s} />)}</ul>
              </div>
            );
          })}
      </section>
      {manual && <ManualDialog me={me} onClose={() => setManual(false)} />}
    </div>
  );
}
