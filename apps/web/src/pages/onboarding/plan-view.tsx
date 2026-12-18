import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { createPortal } from "react-dom";
import { ArrowLeft, Ban, CalendarDays, CheckCircle2, ChevronDown, CircleStop, ListChecks } from "lucide-react";
import { idToPath } from "@soe/shared";
import { lazy, Suspense, useId, useLayoutEffect, useState } from "react";
import { Button, ErrorText, Field, Input, Modal, Select, Textarea } from "@/components/ui/form";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { PeopleField } from "@/components/ui/people-field";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useUrlState } from "@/lib/use-url-state";
import { useMe } from "@/lib/session";
import { cn } from "@/lib/utils";
import { SubBarTabs } from "@/components/ui/sub-bar";
import { PageActionBar } from "@/components/ui/page-actions";
import { usePageChrome } from "@/lib/page-chrome";
import type { PageAction } from "@/lib/page-actions";
import { CP_TONE, OPS, OpenTaskContext, PLAN_STATUS, Pill, buildWeeks, flatten, fmtDate, fmtNum, isPassed, planKey, progressKey, todayVn, usePlan, useProgress, useJustPassed, type CondResult, type FlatOcc, type Item, type PlanFull, type Progress, type ProgressCp, type Tone } from "./common";
import { JourneyTab } from "./journey";
import { SubmissionsTab } from "./submissions";
import { FormRequiredDialog, formNeededOf, type FormNeeded } from "../workhub/form-required";
// The Workhub task drawer: the same component Workhub opens (module10 5.2). Loaded when a task is opened.
const TaskPanel = lazy(() => import("../workhub/task-panel").then((m) => ({ default: m.TaskPanel })));
import { ProgressBar, TaskRow, condLabel, cpLinks, metOf } from "./parts";
import { ScrollFrame, useCap } from "./scroll-list";

function useRefresh(planId: string) {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: planKey(planId) }), qc.invalidateQueries({ queryKey: progressKey(planId) }), qc.invalidateQueries({ queryKey: ["onb"] })]);
}

function CondLine({ c }: { c: CondResult }) {
  if (c.type === "manual") return <li className="text-sm">{c.label}: {c.met ? "đã xác nhận" : "chờ Leader xác nhận"}</li>;
  const bar = c.threshold !== null && c.threshold > 0 && c.value !== null && (c.op === "gte" || c.op === "gt");
  return (
    <li className="text-sm [overflow-wrap:anywhere]">
      <span className={c.met ? "text-ok" : ""}>{condLabel(c)}: <b>{fmtNum(c.value)}</b> {c.type === "metric" || c.type === "weighted" || c.type === "vs_items" ? `${OPS[c.op] ?? "≥"} ${fmtNum(c.threshold)}` : ""}</span>
      {c.note && <span className="text-bad"> ({c.note})</span>}
      {bar && <ProgressBar className="mt-1 !h-1.5" ratio={c.value! / c.threshold!} tone={c.met ? "ok" : "primary"} />}
      {c.columns && <ul className="ml-4 mt-1 list-disc text-xs text-muted-foreground">{c.columns.map((k) => <li key={k.field}>{k.field}: {fmtNum(k.avg)}{k.floor !== null ? ` (sàn ${fmtNum(k.floor)})` : ""}</li>)}</ul>}
    </li>
  );
}

function CpCard({ cp, plan, manual, canConfirm, onConfirm, busy }: { cp: ProgressCp; plan: PlanFull; manual: boolean; canConfirm: boolean; onConfirm: () => void; busy: boolean }) {
  const pop = useJustPassed(cp.status);
  const links = cpLinks(plan, cp.id);
  return (
    <li className={cn("rounded-card bg-card p-4 shadow-surface", pop && "onb-pop")} data-testid="onb-cp">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium [overflow-wrap:anywhere]">{cp.name}</span>
        <Pill tone={CP_TONE[cp.status] ?? "neutral"}>{cp.status === "passed" ? "Đạt" : cp.status === "passed_late" ? "Đạt muộn" : cp.status === "failed" ? "Chưa đạt" : cp.status === "running" ? "Đang chạy" : "Chưa tới"}</Pill>
        {cp.week_no && <span className="text-xs text-muted-foreground">Tuần {cp.week_no}</span>}
      </div>
      <ul className="mt-2 flex flex-col gap-2">
        {cp.conditions.length === 0 && <li className="text-sm text-muted-foreground">Chưa tới tuần này.</li>}
        {cp.conditions.map((c, i) => <CondLine key={i} c={c} />)}
      </ul>
      {manual && cp.confirmed_at && <p className="mt-1 text-sm text-ok">Leader đã xác nhận.</p>}
      {links.length > 0 && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">{links.map((l) => <a key={l.code} href={`/f/${l.code}`} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center text-sm font-medium text-primary">{l.label}: {l.name}</a>)}</div>}
      {manual && canConfirm && (
        <Button className="mt-2" variant="secondary" loading={busy} onClick={onConfirm} data-testid="cp-confirm">{cp.confirmed_at ? "Bỏ xác nhận" : "Xác nhận"}</Button>
      )}
    </li>
  );
}

/** A checkpoint as a compact row: name (2 lines at most), week, "đạt x/y điều kiện", status and, for a manual one, the confirm button on the row itself; a click opens the conditions and the links. */
function CpRow({ cp, plan, manual, canConfirm, onConfirm, busy }: { cp: ProgressCp; plan: PlanFull; manual: boolean; canConfirm: boolean; onConfirm: () => void; busy: boolean }) {
  const pop = useJustPassed(cp.status);
  const links = cpLinks(plan, cp.id);
  const [open, setOpen] = useState(false);
  const body = useId();
  return (
    <li className={cn("rounded-lg border border-border-soft bg-workspace", pop && "onb-pop")} data-testid="onb-cp">
      <div className="flex flex-wrap items-start gap-2 px-3 py-2">
        <button type="button" aria-expanded={open} aria-controls={body} onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 basis-60 items-start gap-2 text-left" data-testid="onb-cp-toggle">
          <ChevronDown size={14} aria-hidden className={cn("mt-1 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]" title={cp.name}>{cp.name}</span>
            <span className="num block text-[11px] text-muted-foreground">{[cp.week_no ? `Tuần ${cp.week_no}` : "", cp.conditions.length > 0 ? metOf(cp) : ""].filter(Boolean).join(" · ")}</span>
          </span>
          <Pill tone={CP_TONE[cp.status] ?? "neutral"} className="shrink-0">{cp.status === "passed" ? "Đạt" : cp.status === "passed_late" ? "Đạt muộn" : cp.status === "failed" ? "Chưa đạt" : cp.status === "running" ? "Đang chạy" : "Chưa tới"}</Pill>
        </button>
        {manual && canConfirm && <Button variant="secondary" className="shrink-0" loading={busy} onClick={onConfirm} data-testid="cp-confirm">{cp.confirmed_at ? "Bỏ xác nhận" : "Xác nhận"}</Button>}
      </div>
      <div id={body} hidden={!open} className="border-t border-border-soft px-3 py-2.5">
        <ul className="flex flex-col gap-2">
          {cp.conditions.length === 0 && <li className="text-sm text-muted-foreground">Chưa tới tuần này.</li>}
          {cp.conditions.map((c, i) => <CondLine key={i} c={c} />)}
        </ul>
        {manual && cp.confirmed_at && <p className="mt-1 text-sm text-ok">Leader đã xác nhận.</p>}
        {links.length > 0 && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">{links.map((l) => <a key={l.code} href={`/f/${l.code}`} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center text-sm font-medium text-primary">{l.label}: {l.name}</a>)}</div>}
      </div>
    </li>
  );
}

interface StageRow { si: number | null; name: string; from: number | null; to: number | null; score: number | null; status: { tone: Tone; label: string } | null; cps: ProgressCp[] }

/** The checkpoints of a stage: rows in a box that scrolls inside (below lg: five, then "Xem tất cả"). */
function StageBody({ cps, render }: { cps: ProgressCp[]; render: (c: ProgressCp) => React.ReactNode }) {
  const { shown, button } = useCap(cps);
  return (
    <>
      <ScrollFrame max={360} label="Checkpoint của giai đoạn"><ul className="flex flex-col gap-2">{shown.map(render)}</ul></ScrollFrame>
      {button}
    </>
  );
}

/** A stage as a folding row: name, weeks, average score, status, "đạt x/y mốc", and a mark when a checkpoint waits for the person who confirms. */
function StageFold({ s, open, onToggle, pending, render }: { s: StageRow; open: boolean; onToggle: () => void; pending: number; render: (c: ProgressCp) => React.ReactNode }) {
  const body = useId();
  const passed = s.cps.filter((c) => isPassed(c.status)).length;
  return (
    <li className="rounded-lg border border-border-soft" data-testid="onb-stage">
      <button type="button" aria-expanded={open} aria-controls={body} onClick={onToggle} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left text-[13px]" data-testid="onb-stage-toggle">
        <ChevronDown size={14} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
        <span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
          <b className="font-semibold">{s.si === null ? "Khác" : `Giai đoạn ${s.si + 1}`}</b>{s.from !== null && <span className="num text-muted-foreground"> (Tuần {s.from} – Tuần {s.to})</span>}{s.name && <span className="text-muted-foreground">: {s.name}</span>}
        </span>
        {pending > 0 && !open && <Pill tone="warn" className="num">Chờ xác nhận {pending}</Pill>}
        <span className="num text-xs text-muted-foreground">đạt {passed}/{s.cps.length} mốc</span>
        {s.status && <Pill tone={s.status.tone} className="num">{s.score !== null ? `${fmtNum(s.score)} / 100 · ` : ""}{s.status.label}</Pill>}
      </button>
      <div id={body} hidden={!open} className="border-t border-border-soft p-2.5">
        {s.cps.length === 0 ? <p className="px-1 py-1 text-sm text-muted-foreground">Giai đoạn này chưa có checkpoint.</p> : <StageBody cps={s.cps} render={render} />}
      </div>
    </li>
  );
}

/** The two cards of "Hôm nay" fit what is left of the screen (never less than about 6 rows). */
const TODAY_MAX = "max(15rem, calc(100dvh - 17rem))";

function TodayTab({ plan, canTick, onTick, goJourney, self }: { plan: PlanFull; canTick: boolean; onTick: (id: string, done: boolean) => void; goJourney: () => void; self: boolean }) {
  const today = todayVn();
  const all = flatten(plan);
  const byDue = (a: FlatOcc, b: FlatOcc) => (a.item.due_time ?? "99").localeCompare(b.item.due_time ?? "99");
  const todayAll = all.filter((f) => f.occ.on_date === today).sort(byDue);
  // Not done first, done after; the order is fixed when the tab opens, so a tick never moves the row from under the pointer.
  const [order] = useState(() => new Map([...todayAll].sort((a, b) => Number(!!a.occ.done_at) - Number(!!b.occ.done_at) || byDue(a, b)).map((f, i) => [f.occ.id, i])));
  const now = [...todayAll].sort((a, b) => (order.get(a.occ.id) ?? 1e6) - (order.get(b.occ.id) ?? 1e6) || byDue(a, b));
  const late = all.filter((f) => f.occ.on_date < today && !f.occ.done_at).sort((a, b) => a.occ.on_date.localeCompare(b.occ.on_date));
  const doneNow = now.filter((f) => f.occ.done_at).length;
  const capNow = useCap(now);
  const capLate = useCap(late);
  if (now.length === 0 && late.length === 0) {
    const done = all.filter((f) => f.occ.done_at).length;
    return (
      <div className="flex flex-col items-start justify-between gap-4 rounded-card bg-card p-5 sm:flex-row sm:items-center sm:p-6 shadow-surface" data-testid="onb-today">
        <div className="flex items-center gap-4">
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-ok-bg text-ok"><CheckCircle2 size={24} /></span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold">{self ? "Hôm nay bạn không có đầu việc tồn đọng!" : "Hôm nay không có đầu việc tồn đọng."}</h2>
            <p className="num mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{plan.staff_name ?? (self ? "Bạn" : "Nhân sự")} đã hoàn thành <b className="font-semibold text-foreground">{done}/{all.length}</b> đầu việc của {plan.name}.</p>
          </div>
        </div>
        <button type="button" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] bg-primary-soft px-4 text-xs font-semibold text-primary transition-colors hover:bg-primary-soft/70" onClick={goJourney}><ArrowLeft size={14} aria-hidden />Quay lại Hành trình</button>
      </div>
    );
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr] lg:items-start" data-testid="onb-today">
      <section className="rounded-card bg-card p-4 sm:p-5 shadow-surface">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold">Hôm nay ({fmtDate(today)})</h2>
          {now.length > 0 && <Pill tone={doneNow === now.length ? "ok" : "info"} className="num">{doneNow}/{now.length} xong</Pill>}
        </div>
        {now.length === 0 ? (
          <div className="mt-3 flex flex-col items-start gap-2 rounded-lg border border-border-soft bg-workspace px-3 py-4 text-sm text-muted-foreground"><p>Hôm nay không có việc.</p><button type="button" className="font-medium text-primary" onClick={goJourney}>Xem hành trình để biết việc tuần này</button></div>
        ) : <div className="mt-3"><ScrollFrame max={TODAY_MAX} label="Việc hôm nay"><ul className="divide-y divide-border-soft rounded-lg border border-border-soft bg-workspace px-3">{capNow.shown.map((f) => <TaskRow key={f.occ.id} f={f} canTick={canTick} onTick={(done) => onTick(f.occ.id, done)} />)}</ul></ScrollFrame>{capNow.button}</div>}
      </section>
      <section className={cn("rounded-card bg-card p-4 shadow-surface sm:p-5", late.length && "ring-1 ring-bad-border")} data-testid={late.length ? "onb-late" : undefined}>
        <h2 className={cn("text-[15px] font-semibold", late.length > 0 && "text-bad")}>Việc trễ ({late.length})</h2>
        {late.length === 0 ? <p className="mt-3 rounded-lg border border-border-soft bg-workspace px-3 py-4 text-sm text-muted-foreground">Không có việc trễ.</p> : <div className="mt-3"><ScrollFrame max={TODAY_MAX} label="Việc trễ"><ul className="divide-y divide-border-soft rounded-lg border border-border-soft bg-workspace px-3">{capLate.shown.map((f) => <TaskRow key={f.occ.id} f={f} showDate canTick={canTick} onTick={(done) => onTick(f.occ.id, done)} />)}</ul></ScrollFrame>{capLate.button}</div>}
      </section>
    </div>
  );
}

/** The tables of the person: at most about six rows in view, the rest scrolls inside. */
function TableLinks({ tables }: { tables: { name: string; table: string }[] }) {
  const { shown, button } = useCap(tables);
  return (
    <>
      <ScrollFrame max={6 * 30} label="Bảng"><ul className="flex flex-col text-sm">{shown.map((t) => <li key={t.table} className="flex h-[30px] items-center"><Link className="truncate text-primary underline" to="/datahub/bang/$tableId" params={{ tableId: t.table }}>{t.name}</Link></li>)}</ul></ScrollFrame>
      {button}
    </>
  );
}

function MockupLinks({ plan }: { plan: PlanFull }) {
  const items = plan.stages.flatMap((s) => s.weeks.flatMap((w, wi) => w.items.filter((i) => i.kind === "mockup" && i.form_code).map((i) => ({ w, i, no: w.week_no ?? wi + 1 }))));
  const { shown, button } = useCap(items);
  if (items.length === 0 || !plan.staff_id) return null;
  const url = (it: Item) => `${window.location.origin}/f/${it.form_code}?nguoi_duoc_cham=${plan.staff_id}&buoi=${encodeURIComponent(it.name)}`;
  return (
    <section data-testid="onb-mockup-links">
      <h2 className="mb-2 text-[15px] font-semibold">Link chấm mockup</h2>
      <ScrollFrame max={6 * 56} label="Link chấm mockup">
        <ul className="flex flex-col gap-2">
          {shown.map(({ i, no }) => (
            <li key={i.id} className="flex flex-wrap items-center gap-2 rounded-card bg-card p-3 text-sm shadow-surface">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">Tuần {no}: {i.name}</span>
              <Button variant="secondary" onClick={() => void navigator.clipboard.writeText(url(i)).then(() => notify.ok("Đã sao chép link chấm."), () => notify.error("Không sao chép được."))}>Sao chép link</Button>
              <a className="text-primary underline" href={url(i)} target="_blank" rel="noreferrer">Mở</a>
            </li>
          ))}
        </ul>
      </ScrollFrame>
      {button}
    </section>
  );
}

function ResultsTab({ plan, prog, manage, refresh }: { plan: PlanFull; prog: Progress | undefined; manage: boolean; refresh: () => Promise<unknown> }) {
  const manualIds = new Set(plan.checkpoints.filter((c) => c.conditions.some((k) => k.type === "manual")).map((c) => c.id));
  const [busyId, setBusyId] = useState<string | null>(null);
  const confirm = useMutation({
    mutationFn: (v: { id: string; confirmed: boolean }) => api("POST", `/onboarding/checkpoints/${v.id}/confirm`, { confirmed: v.confirmed }),
    onSuccess: refresh, onSettled: () => setBusyId(null), onError: (e) => notify.error(e instanceof Error ? e.message : "Không lưu được."),
  });
  const all = plan.stages.flatMap((s) => s.weeks.flatMap((w) => w.items));
  const tables = new Map<string, { name: string; dh: string; table: string }>();
  for (const it of all) if (it.share_table && it.form_table_id && it.form_datahub_id) tables.set(it.form_table_id, { name: it.form_name ?? "Bảng", dh: it.form_datahub_id, table: it.form_table_id });
  const final = prog?.final ?? { result: plan.final_result, note: plan.final_note };
  const regular = (prog?.checkpoints ?? []).filter((c) => !c.is_final);
  const finals = (prog?.checkpoints ?? []).filter((c) => c.is_final);
  const passedN = (prog?.checkpoints ?? []).filter((c) => isPassed(c.status)).length;
  const kinds = Object.values(prog?.items_by_kind ?? {});
  const total = kinds.reduce((a, k) => a + k.total, 0), done = kinds.reduce((a, k) => a + k.done, 0);
  const renderFinal = (c: ProgressCp) => <CpCard key={c.id} cp={c} plan={plan} manual={manualIds.has(c.id)} canConfirm={manage && plan.can_edit && plan.status === "active"} busy={busyId === c.id && confirm.isPending} onConfirm={() => { setBusyId(c.id); confirm.mutate({ id: c.id, confirmed: !c.confirmed_at }); }} />;
  const tests = (prog?.checkpoints ?? []).filter((c) => c.group === "test" && !c.is_final).map((c) => ({ week: c.week_no, v: c.conditions[0]?.type === "metric" ? c.conditions[0].value : null })).filter((t): t is { week: number | null; v: number } => t.v !== null);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const testAvg = avg(tests.map((t) => t.v));
  const stageRows = buildWeeks(plan, todayVn()).reduce<{ si: number; from: number; to: number }[]>((acc, w) => { const last = acc[acc.length - 1]; if (last && last.si === w.stage) last.to = w.no; else acc.push({ si: w.stage, from: w.no, to: w.no }); return acc; }, []).map((s) => {
    const cps = regular.filter((c) => c.week_no !== null && c.week_no >= s.from && c.week_no <= s.to);
    const score = avg(tests.filter((t) => t.week !== null && t.week >= s.from && t.week <= s.to).map((t) => t.v));
    const weeks = buildWeeks(plan, todayVn()).filter((w) => w.no >= s.from && w.no <= s.to);
    const status: { tone: Tone; label: string } = cps.length === 0 ? (weeks.every((w) => w.state === "done") ? { tone: "ok", label: "Hoàn thành" } : weeks.some((w) => w.state === "future") && weeks.every((w) => w.state === "future") ? { tone: "neutral", label: "Chưa tới" } : { tone: "info", label: "Đang chạy" }) : cps.every((c) => isPassed(c.status)) ? { tone: "ok", label: "Đạt" } : cps.some((c) => c.status === "failed") ? { tone: "bad", label: "Chưa đạt" } : cps.some((c) => c.status === "running" || isPassed(c.status)) ? { tone: "info", label: "Đang chạy" } : { tone: "neutral", label: "Chưa tới" };
    return { si: s.si as number | null, from: s.from as number | null, to: s.to as number | null, name: plan.stages[s.si]?.name ?? "", score, status: status as StageRow["status"], cps };
  });
  const placed = new Set(stageRows.flatMap((s) => s.cps.map((c) => c.id)));
  const rest = regular.filter((c) => !placed.has(c.id));
  const rows: StageRow[] = rest.length > 0 ? [...stageRows, { si: null, from: null, to: null, name: "", score: null, status: null, cps: rest }] : stageRows;
  // Open by default: the stage that is running, else the first one with a checkpoint not passed; all passed: all folded.
  const firstOpen = rows.findIndex((s) => s.status?.label === "Đang chạy");
  const firstTodo = rows.findIndex((s) => s.cps.some((c) => !isPassed(c.status)));
  const [opened, setOpened] = useState<Set<number> | null>(null);
  const openSet = opened ?? new Set(firstOpen >= 0 ? [firstOpen] : firstTodo >= 0 ? [firstTodo] : []);
  const toggleStage = (i: number) => { const n = new Set(openSet); if (n.has(i)) n.delete(i); else n.add(i); setOpened(n); };
  const canConfirm = manage && plan.can_edit && plan.status === "active";
  const pendingOf = (s: StageRow) => (canConfirm ? s.cps.filter((c) => manualIds.has(c.id) && !c.confirmed_at && !isPassed(c.status)).length : 0);
  const renderRow = (c: ProgressCp) => <CpRow key={c.id} cp={c} plan={plan} manual={manualIds.has(c.id)} canConfirm={canConfirm} busy={busyId === c.id && confirm.isPending} onConfirm={() => { setBusyId(c.id); confirm.mutate({ id: c.id, confirmed: !c.confirmed_at }); }} />;
  const stat = (label: string, value: string, unit: string, tone?: string) => <div className="rounded-card bg-card p-4 shadow-surface"><div className="text-xs font-medium text-muted-foreground">{label}</div><div className={cn("num mt-1 text-2xl font-bold", tone)}>{value} <span className="text-xs font-medium text-muted-foreground">{unit}</span></div></div>;
  return (
    <div className="flex flex-col gap-5" data-testid="onb-results">
      <section className="grid gap-4 sm:grid-cols-3">
        {stat("Tỷ lệ hoàn thành đầu việc", `${total ? Math.round((done / total) * 100) : 0}%`, `(${done}/${total})`, "text-primary")}
        {stat("Checkpoint vượt qua", `${passedN} / ${prog?.checkpoints.length ?? 0}`, "mốc đạt", "text-ok")}
        {stat("Điểm trung bình các bài Test", testAvg === null ? "-" : fmtNum(testAvg), testAvg === null ? "chưa có bài test" : "/ 100 điểm")}
      </section>
      <section className="rounded-card bg-card p-4 sm:p-5 shadow-surface" data-testid="onb-stage-scores">
        <h2 className="text-[15px] font-semibold">Bảng điểm và checkpoint theo giai đoạn</h2>
        {regular.length === 0 && rows.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Lộ trình chưa có checkpoint.</p> : (
          <ul className="mt-3 flex flex-col gap-2">{rows.map((s, i) => <StageFold key={s.si ?? "x"} s={s} open={openSet.has(i)} onToggle={() => toggleStage(i)} pending={pendingOf(s)} render={renderRow} />)}</ul>
        )}
      </section>
      <section data-testid="onb-final">
        <h2 className="mb-2 text-[15px] font-semibold">Đánh giá cuối</h2>
        <div className="rounded-card bg-card p-4 text-sm sm:p-5 shadow-surface">
          <p>{final.result === "passed" ? <Pill tone="ok" className="h-7 text-sm">Đạt</Pill> : final.result === "failed" ? <Pill tone="bad" className="h-7 text-sm">Không đạt</Pill> : <span className="text-muted-foreground">Chưa chốt. Leader chốt sau khi qua các mốc.</span>}</p>
          {final.result && final.note && <p className="mt-2 [overflow-wrap:anywhere]">{final.note}</p>}
        </div>
        {finals.length > 0 && <ul className="mt-3 grid gap-3 lg:grid-cols-2">{finals.map(renderFinal)}</ul>}
      </section>
      {tables.size > 0 && (
        <section data-testid="onb-tables">
          <h2 className="mb-2 text-[15px] font-semibold">{manage ? "Bảng của nhân sự" : "Bảng của tôi"}</h2>
          <TableLinks tables={[...tables.values()]} />
        </section>
      )}
      {manage && <MockupLinks plan={plan} />}
    </div>
  );
}

function FinishDialog({ plan, onClose, refresh }: { plan: PlanFull; onClose: () => void; refresh: () => Promise<unknown> }) {
  const [result, setResult] = useState<"passed" | "failed">("passed");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const m = useMutation({ mutationFn: () => api("POST", `/onboarding/plans/${plan.id}/finish`, { result, ...(note.trim() ? { note: note.trim() } : {}) }), onSuccess: async () => { await refresh(); notify.ok("Đã chốt đánh giá cuối."); onClose(); }, onError: (e) => setErr(e instanceof Error ? e.message : "Không lưu được.") });
  const [sure, setSure] = useState(false);
  return (
    <Modal title="Chốt đánh giá cuối" open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="Kết quả"><Select value={result} onChange={(e) => setResult(e.target.value as "passed" | "failed")} data-testid="finish-result"><option value="passed">Đạt</option><option value="failed">Không đạt</option></Select></Field>
        <Field label="Ghi chú" required={result === "failed"} error={err && result === "failed" && !note.trim() ? err : null}><Textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} data-testid="finish-note" /></Field>
        {err && !(result === "failed" && !note.trim()) && <p className="text-sm text-bad" role="alert">{err}</p>}
        {sure && <p className="rounded-md bg-muted p-2 text-sm">Chốt rồi lộ trình chuyển Hoàn thành và không sửa được nữa. Chắc chắn?</p>}
        <div className="flex justify-between gap-2">
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          {!sure
            ? <Button onClick={() => { if (result === "failed" && !note.trim()) { setErr("Không đạt cần ghi chú lý do."); return; } setErr(null); setSure(true); }} data-testid="finish-next">Tiếp tục</Button>
            : <Button variant="danger" loading={m.isPending} onClick={() => m.mutate()} data-testid="finish-confirm">Chốt</Button>}
        </div>
      </div>
    </Modal>
  );
}

function StopDialog({ plan, onClose, refresh }: { plan: PlanFull; onClose: () => void; refresh: () => Promise<unknown> }) {
  const [reason, setReason] = useState("");
  const m = useMutation({ mutationFn: () => api("POST", `/onboarding/plans/${plan.id}/stop`, { reason: reason.trim() }), onSuccess: async () => { await refresh(); notify.ok("Đã dừng lộ trình."); onClose(); } });
  return (
    <Modal title="Dừng lộ trình" open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Field label="Lý do dừng" required><Input value={reason} onChange={(e) => setReason(e.target.value)} data-testid="stop-reason" /></Field>
        <ErrorText error={m.error} />
        <div className="flex justify-between gap-2"><Button variant="secondary" onClick={onClose}>Giữ lại</Button><Button variant="danger" disabled={!reason.trim()} loading={m.isPending} onClick={() => m.mutate()} data-testid="stop-confirm">Dừng</Button></div>
      </div>
    </Modal>
  );
}



const MAX_FOLLOWERS = 20;

/** "Chia sẻ" (design module9 7): the followers of the plan, added or removed at any time. The server checks each person and updates the Workhub list. */
function ShareDialog({ plan, onClose, refresh }: { plan: PlanFull; onClose: () => void; refresh: () => Promise<unknown> }) {
  const [followers, setFollowers] = useState<string[]>(plan.followers);
  const over = followers.length > MAX_FOLLOWERS;
  const dirty = followers.length !== plan.followers.length || followers.some((f) => !plan.followers.includes(f));
  const m = useMutation({ mutationFn: () => api("PUT", `/onboarding/plans/${plan.id}/followers`, { followers }), onSuccess: async () => { await refresh(); notify.ok("Đã lưu người theo dõi."); onClose(); } });
  return (
    <Modal title="Chia sẻ lộ trình" open onClose={onClose} dirty={dirty && !m.isPending}>
      <div className="flex flex-col gap-3" data-testid="plan-share-dialog">
        <p className="text-sm text-muted-foreground">Người theo dõi xem được lộ trình này và list việc của nhân sự trong Workhub. Gỡ thì họ mất quyền xem ngay.</p>
        <Field label="Người theo dõi">
          <PeopleField label="Người theo dõi" value={followers} onChange={setFollowers} teams={false} excludeIds={plan.staff_id ? [plan.staff_id] : []} accept={(x) => !x.roles || x.roles.some((r) => r === "leader" || r === "manager")} testid="plan-share-followers" />
        </Field>
        <p className={cn("num text-xs", over ? "text-bad" : "text-muted-foreground")} data-testid="plan-share-count" role={over ? "alert" : undefined}>
          {followers.length === 0 ? "Chưa có ai theo dõi." : `${followers.length}/${MAX_FOLLOWERS} người`}{over ? `: tối đa ${MAX_FOLLOWERS} người, bỏ bớt ${followers.length - MAX_FOLLOWERS} người.` : ""}
        </p>
        <ErrorText error={m.error} />
        <div className="flex justify-between gap-2">
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button loading={m.isPending} disabled={over || !dirty} onClick={() => m.mutate()} data-testid="plan-share-save">Lưu</Button>
        </div>
      </div>
    </Modal>
  );
}

const VIEWS = { muc: "journey" };

/** The plan ended with Workhub tasks still open: the Leader may cancel them all (the default is to keep them). */
/** The actions of the plan in the top bar (V1.2-U20): the page's own slot, or inline when the page has no shell. */
function PlanTopActions({ items }: { items: readonly PageAction[] }) {
  const chrome = usePageChrome();
  const add = chrome?.addActions;
  const has = items.length > 0;
  useLayoutEffect(() => {
    if (!add || !has) return;
    add(1);
    return () => add(-1);
  }, [add, has]);
  if (!has) return null;
  const node = <PageActionBar items={items} />;
  return chrome?.actionsEl ? createPortal(node, chrome.actionsEl) : <div className="flex flex-wrap items-center justify-end gap-2">{node}</div>;
}

/** One person's plan: Journey, Today, My results (a segmented control kept in the URL). `manage` adds what a Leader/Manager does on the same page. */
export function PlanView({ planId, manage = false }: { planId: string; manage?: boolean }) {
  const me = useMe().data;
  const plan = usePlan(planId);
  const prog = useProgress(planId, plan.data?.status !== "draft" && !!plan.data?.staff_id);
  const refresh = useRefresh(planId);
  const [{ muc }, setUrl] = useUrlState(VIEWS);
  // "Bài nộp" is for the Manager, the direct Leader and the followers (design module9 7, 8), so a tab of the staff page only, and never for the person
  // on the plan who opened that page's URL (the server refuses them like a stranger unless they may edit the plan).
  const isStaff = !!plan.data?.staff_id && plan.data.staff_id === me?.user.id && !plan.data.can_edit;
  const showSubmissions = manage && !isStaff;
  const tabs = showSubmissions ? ["journey", "today", "results", "submissions"] : ["journey", "today", "results"];
  const tab = (tabs.includes(muc) ? muc : "journey") as "journey" | "today" | "results" | "submissions";
  const [dlg, setDlg] = useState<"finish" | "stop" | "share" | null>(null);
  const [openTask, setOpenTask] = useState<string | null>(null);
  // A task with a form is finished by handing in the form (design 5.2): the server refuses the tick and names the form, so the person is sent there.
  const [formNeed, setFormNeed] = useState<FormNeeded | null>(null);
  const tick = useMutation({ mutationFn: (v: { id: string; done: boolean }) => api("POST", `/onboarding/occurrences/${v.id}/tick`, { done: v.done }), onSuccess: refresh, onError: (e) => { const f = formNeededOf(e); if (f) setFormNeed(f); else notify.error(e instanceof Error ? e.message : "Không lưu được."); } });
  const brk = useMutation({ mutationFn: (v: { week_no: number; is_break: boolean }) => api("POST", `/onboarding/plans/${planId}/week-break`, v), onSuccess: refresh, onError: (e) => notify.error(e instanceof Error ? e.message : "Không lưu được.") });
  const navigate = useNavigate();
  const cancelOpen = useMutation({ mutationFn: () => api<{ cancelled: number }>("POST", `/onboarding/plans/${planId}/cancel-open-tasks`, {}), onSuccess: async (r) => { await refresh(); notify.ok(r.cancelled > 0 ? `Đã huỷ ${r.cancelled} việc còn mở.` : "Không còn việc mở."); }, onError: (e) => notify.error(e instanceof Error ? e.message : "Không huỷ được.") });
  if (plan.isLoading) return <div className="flex flex-col gap-4" aria-busy="true"><Skeleton className="h-9 w-72" /><Skeleton className="h-40 w-full" /><Skeleton className="h-72 w-full" /><p className="sr-only">Đang tải...</p></div>;
  if (plan.error) return <ErrorState error={plan.error} onRetry={() => void plan.refetch()} />;
  const p = plan.data;
  if (!p) return <EmptyState title="Không có lộ trình" />;
  const active = p.status === "active";
  const canTick = !manage && active;
  const onTick = (id: string, done: boolean) => tick.mutate({ id, done });
  // Top bar (V1.2-U20): one primary, the list link icon-only, the rest in the "..." menu (Dừng is danger there).
  const actions: PageAction[] = [];
  if (p.list_id) actions.push({ key: "list", label: "Mở list trong Workhub", icon: ListChecks, priority: "secondary", testid: "plan-list-link", onClick: () => void navigate({ to: "/workhub", search: { list: idToPath(p.list_id!) } }) });
  // Followers can be added or removed at any time, ended plans included (design module9 7).
  if (manage && p.can_edit) actions.push({ key: "share", label: "Chia sẻ", op: "share", priority: "secondary", testid: "plan-share", onClick: () => setDlg("share") });
  if (manage && p.can_edit && !active && (p.status === "stopped" || p.status === "completed")) actions.push({ key: "cancel-open", label: "Huỷ việc còn mở", icon: Ban, priority: "menu", testid: "plan-cancel-open", loading: cancelOpen.isPending, onClick: () => cancelOpen.mutate() });
  if (manage && p.can_edit && active) {
    actions.push({ key: "stop", label: "Dừng", icon: CircleStop, priority: "menu", danger: true, testid: "plan-stop", onClick: () => setDlg("stop") });
    actions.push({ key: "finish", label: "Chốt đánh giá cuối", priority: "primary", testid: "plan-finish", onClick: () => setDlg("finish") });
  }
  return (
    <OpenTaskContext.Provider value={setOpenTask}>
    <div data-testid="onb-plan-view" className="flex flex-col gap-4">
      {formNeed && <FormRequiredDialog form={formNeed} onClose={() => setFormNeed(null)} onReturn={refresh} />}
      <SubBarTabs label="Mục của lộ trình" value={tab} onChange={(v) => setUrl({ muc: v })} items={[{ value: "journey", label: "Hành trình" }, { value: "today", label: "Hôm nay" }, { value: "results", label: manage ? "Kết quả" : "Kết quả của tôi" }, ...(showSubmissions ? [{ value: "submissions" as const, label: "Bài nộp" }] : [])]} />
      <PlanTopActions items={actions} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="min-w-0 text-lg font-bold [overflow-wrap:anywhere]">{p.name}</h2>
          <Pill tone={p.status === "completed" ? "ok" : p.status === "active" ? "info" : p.status === "stopped" ? "bad" : "neutral"}><span aria-hidden className="size-1.5 rounded-full bg-current" />{PLAN_STATUS[p.status] ?? p.status}</Pill>
          {p.start_date && <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarDays size={14} aria-hidden />Bắt đầu {fmtDate(p.start_date)}/{p.start_date.slice(0, 4)}</span>}
        </div>
      </div>
      {p.status === "stopped" && p.stop_reason && <p className="text-sm text-muted-foreground">Lý do dừng: {p.stop_reason}</p>}
      {prog.error && <ErrorText error={prog.error} />}
      {tab === "journey" && <JourneyTab plan={p} prog={prog.data} manage={manage} canTick={canTick} canBreak={manage && p.can_edit && active} breakBusy={brk.isPending} onBreak={(no, isBreak) => brk.mutate({ week_no: no, is_break: isBreak })} onTick={onTick} goToday={() => setUrl({ muc: "today" })} who={me?.user.full_name ?? ""} />}
      {tab === "today" && <TodayTab plan={p} canTick={canTick} onTick={onTick} goJourney={() => setUrl({ muc: "journey" })} self={!manage} />}
      {tab === "results" && <ResultsTab plan={p} prog={prog.data} manage={manage} refresh={refresh} />}
      {tab === "submissions" && <SubmissionsTab planId={p.id} />}
      {dlg === "finish" && <FinishDialog plan={p} onClose={() => setDlg(null)} refresh={refresh} />}
      {dlg === "stop" && <StopDialog plan={p} onClose={() => setDlg(null)} refresh={refresh} />}
      {dlg === "share" && <ShareDialog plan={p} onClose={() => setDlg(null)} refresh={refresh} />}
      {openTask && me && (
        <Suspense fallback={null}>
          <TaskPanel key={openTask} id={openTask} me={me.user.id} onClose={() => { setOpenTask(null); void refresh(); }} onOpenTask={setOpenTask} />
        </Suspense>
      )}
    </div>
    </OpenTaskContext.Provider>
  );
}
