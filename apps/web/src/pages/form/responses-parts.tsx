// Pieces shared by the three tabs of the Responses step (summary, one question, one person): the shapes of the summary endpoints and the small charts.
// Every number comes from the server (form.response.summary / question / get, grade.ts questionStats); the charts here only draw them.
import { formatDate, formatDateTime } from "@soe/shared";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar } from "@/components/ui/person";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import { PALETTE } from "@/lib/dashboard/echart-options";
import { cn } from "@/lib/utils";
import { questions, type FormConfig } from "./model";

export interface Opt { label: string; count: number; percent: number; correct?: boolean; respondents?: { row_id: string; name: string | null }[]; respondent_total?: number }
export interface Level { value: number; count: number; percent: number }
export interface QSum {
  question_id: string; label: string; input: string; index: number; section: string | null; answered: number;
  options?: Opt[]; number?: { avg: number; min: number; max: number }; latest?: string[]; correct_rate?: number | null; expected?: unknown;
  /** Added in V1.2-F (optional: an older server leaves them out and the card falls back to the count of answers). */
  levels?: Level[]; yes_no?: { yes: number; no: number }; range?: { min: string; max: string }; files?: number;
  people?: { top: { label: string; count: number; percent: number }[]; others: number };
  /** Top of the configured scale of a rating/scale question, read on the web from the form config the server counted with (`withLevelMax`). */
  level_max?: number;
}
export interface QuizSum { graded: number; pending: number; avg_score: number | null; max_score: number | null; pass_rate: number | null }
export interface Summary { total: number; today: number; last_at: string | null; question_count: number; quiz: QuizSum | null; questions: QSum[] }

export const fmtNum = (n: number) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(n);
/** "Q07" padded to the digits of the total, so codes line up. */
export const codeOf = (index: number, total: number) => `Q${String(index).padStart(String(Math.max(total, 1)).length, "0")}`;
/** An unknown or missing name is an anonymous filler. */
export const nameOf = (n: string | null | undefined) => n || "Ẩn danh";
/** Green from 80%, amber below (text class, token colors; module 12 V1). */
export const rateTone = (p: number) => (p >= 80 ? "text-ok" : "text-warn");
/** The API answered 403: the region shows "Không có quyền" instead of an error. */
export const isNoAccess = (e: unknown) => e instanceof ApiError && (e.status === 403 || e.code === "forbidden");

/** The name of each question kind, as the editor calls it. */
export const KIND_LABEL: Record<string, string> = {
  text: "Văn bản ngắn", long_text: "Văn bản dài", number: "Số", currency: "Tiền", percent: "Phần trăm", date: "Ngày", datetime: "Ngày giờ", checkbox: "Hộp tích",
  rating: "Đánh giá sao", scale: "Thang điểm", single_select: "Một lựa chọn", multi_select: "Nhiều lựa chọn", email: "Email", phone: "Điện thoại", url: "Đường dẫn",
  attachment: "Đính kèm", user: "Người dùng", relation: "Liên kết dòng",
};
export const kindLabel = (input: string) => KIND_LABEL[input] ?? input;
/** Kinds the summary grid leaves out: a linked row has no figure to show (its stats are deferred, V1.2-F). */
export const NO_TILE = new Set(["relation"]);
/** Share of a total, as the chart rule says: a ring for one choice with at most 5 options, bars otherwise (a multi choice can pass 100%, so never a ring). */
export const asPie = (q: QSum) => q.input === "single_select" && !!q.options && q.options.length > 0 && q.options.length <= 5;
export const colorOf = (i: number) => PALETTE[i % PALETTE.length]!;

/** One stored answer as text. Checkbox reads Có/Không, a percent gets its sign, files read as names or a count. */
export function showValue(v: unknown, input?: string): string {
  if (v === undefined || v === null || v === "") return "";
  if (input === "checkbox") return v === true || v === "true" ? "Có" : "Không";
  if (input === "date" && typeof v === "string") return formatDate(v);
  if (input === "datetime" && typeof v === "string") return formatDateTime(v);
  if ((input === "number" || input === "currency") && typeof v === "number") return fmtNum(v);
  if (input === "percent" && typeof v === "number") return `${fmtNum(v)}%`;
  if (input === "attachment" && Array.isArray(v)) {
    const names = v.map((f) => (f && typeof f === "object" && "name" in f ? String((f as { name: unknown }).name) : "")).filter(Boolean);
    return names.length && names.length === v.length ? names.join(", ") : `${v.length} tệp`;
  }
  return Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v);
}
/** A number of a question in its unit (percent gets its sign). */
export const numIn = (q: Pick<QSum, "input">, n: number) => (q.input === "percent" ? `${fmtNum(n)}%` : fmtNum(n));
const dateIn = (input: string, s: string) => (input === "datetime" ? formatDateTime(s) : formatDate(s));

/** A ring split by option, the number of answers in the middle. */
export function Donut({ options, size, center }: { options: Opt[]; size: number; center: number }) {
  const r = 40, c = 2 * Math.PI * r;
  const tot = options.reduce((a, o) => a + o.count, 0);
  let off = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
        <circle r={r} cx="50" cy="50" fill="none" strokeWidth="14" stroke="currentColor" className="text-muted" />
        {tot > 0 && options.map((o, i) => {
          const len = (o.count / tot) * c;
          const el = <circle key={i} r={r} cx="50" cy="50" fill="none" stroke={colorOf(i)} strokeWidth="14" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-off}><title>{`${o.label}: ${o.count} (${fmtNum(o.percent)}%)`}</title></circle>;
          off += len;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <b className={cn("font-semibold tabular-nums leading-tight", size > 120 ? "text-[28px]" : "text-lg")}>{center}</b>
        <span className="text-xs text-muted-foreground">phản hồi</span>
      </div>
    </div>
  );
}

/** The legend of a ring: color, option, percent and count. */
export function Legend({ options, quiz, big }: { options: Opt[]; quiz: boolean; big?: boolean }) {
  return (
    <ul className={cn("flex min-w-0 flex-1 flex-col gap-0.5", big && "w-full sm:max-w-[360px]")}>
      {options.map((o, i) => (
        <li key={i} title={`${o.label}: ${o.count} (${fmtNum(o.percent)}%)`} className={cn("flex min-w-0 items-center gap-2", big ? "h-[30px] text-[13px]" : "h-6 text-xs")}>
          <i aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: colorOf(i) }} />
          <span className="min-w-0 flex-1 truncate">{o.label}</span>
          {quiz && o.correct && <Check size={14} className="shrink-0 text-ok" aria-label="Đáp án đúng" />}
          <b className="min-w-11 shrink-0 text-right font-semibold tabular-nums">{fmtNum(o.percent)}%</b>
          <span className="min-w-7 shrink-0 text-right tabular-nums text-muted-foreground">{o.count}</span>
        </li>
      ))}
    </ul>
  );
}

/** Horizontal bars of the options. `max` keeps the most chosen ones (in the order of the form). The longest bar fills the track. */
export function Bars({ options, quiz, max }: { options: Opt[]; quiz: boolean; max?: number }) {
  const all = options.map((o, i) => [o, i] as const);
  const shown = max ? [...all].sort((a, b) => b[0].count - a[0].count || a[1] - b[1]).slice(0, max).sort((a, b) => a[1] - b[1]) : all;
  const top = Math.max(1, ...options.map((o) => o.percent));
  return (
    <ul className="flex flex-col gap-2">
      {shown.map(([o, i]) => (
        <li key={i} className={cn(o.count === 0 && "opacity-60")} title={`${o.label}: ${o.count} (${fmtNum(o.percent)}%)`}>
          <div className="flex min-w-0 items-center gap-1.5 text-xs">
            <span className="min-w-0 flex-1 truncate">{o.label}</span>
            {quiz && o.correct && <Check size={14} className="shrink-0 text-ok" aria-label="Đáp án đúng" />}
            <span className="shrink-0 tabular-nums text-muted-foreground">{o.count} · {fmtNum(o.percent)}%</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", quiz && o.correct ? "bg-ok-dot" : "bg-primary")} style={{ width: `${(o.percent / top) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** Average, then a track from the smallest to the largest answer with a dot at the average. */
export function NumberStat({ q, n, big }: { q: Pick<QSum, "input">; n: { avg: number; min: number; max: number }; big?: boolean }) {
  const span = n.max - n.min;
  const pos = span ? ((n.avg - n.min) / span) * 100 : 50;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-0.5"><span className="text-xs text-muted-foreground">Trung bình</span><b className={cn("font-semibold leading-tight tabular-nums", big ? "text-[40px]" : "text-[32px]")}>{numIn(q, n.avg)}</b></div>
      <div title={`Nhỏ nhất ${numIn(q, n.min)}, trung bình ${numIn(q, n.avg)}, lớn nhất ${numIn(q, n.max)}`}>
        <div className="relative h-2 rounded-full bg-primary-soft"><i className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-primary" style={{ left: `${pos}%` }} /></div>
        <div className="mt-2 flex justify-between gap-3 text-[13px]"><span><span className="text-xs text-muted-foreground">Nhỏ nhất</span> <b className="font-semibold tabular-nums">{numIn(q, n.min)}</b></span><span><span className="text-xs text-muted-foreground">Lớn nhất</span> <b className="font-semibold tabular-nums">{numIn(q, n.max)}</b></span></div>
      </div>
    </div>
  );
}

/**
 * Top of the scale when the form config is not at hand: the server sends every configured step in order (lo..hi), then the odd stored
 * values it found after them, so the last step of the first unbroken run is the top (an odd value right after hi would still join it).
 */
const scaleTop = (levels: Level[]) => {
  let j = 0;
  while (j + 1 < levels.length && levels[j + 1]!.value === levels[j]!.value + 1) j++;
  return levels[j]?.value ?? 0;
};

/** The top step of every rating/scale question, from the form config the summary was counted with (rating 1–5, scale its own max). */
export function withLevelMax(sum: Summary, cfg: FormConfig | null | undefined): Summary {
  if (!cfg) return sum;
  const top = new Map(questions(cfg).filter((q) => q.input === "rating" || q.input === "scale").map((q) => [q.id, q.input === "rating" ? 5 : (q.scale?.max ?? 5)] as const));
  return { ...sum, questions: sum.questions.map((q) => (top.has(q.question_id) ? { ...q, level_max: top.get(q.question_id) } : q)) };
}

/** Columns by level (stars or scale steps) and the average out of the top level. */
export function LevelBars({ levels, avg, big, max }: { levels: { value: number; count: number; percent: number }[]; avg?: number; big?: boolean; max?: number }) {
  const top = Math.max(1, ...levels.map((l) => l.count));
  const hi = max ?? scaleTop(levels);
  const every = levels.length <= 6 || big ? 1 : Math.ceil(levels.length / 6);
  return (
    <div className={cn("flex items-end gap-5", big && "flex-col items-stretch")}>
      <ul className={cn("flex min-w-0 flex-1 items-end gap-1", big ? "h-40" : "h-24")} aria-label="Số người theo từng mức">
        {levels.map((l, j) => (
          <li key={l.value} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`Mức ${fmtNum(l.value)}: ${l.count} (${fmtNum(l.percent)}%)`}>
            {big && <span className="text-xs tabular-nums text-muted-foreground">{l.count}</span>}
            <i className={cn("w-full max-w-10 rounded-t-md", l.count ? "bg-primary" : "bg-muted")} style={{ height: `${Math.max(4, (l.count / top) * 100)}%` }} />
            <span className="text-xs tabular-nums text-muted-foreground">{j % every === 0 || j === levels.length - 1 ? fmtNum(l.value) : " "}</span>
          </li>
        ))}
      </ul>
      {avg != null && (
        <div className={cn("flex shrink-0 flex-col", big && "flex-row items-baseline gap-2")}>
          <b className={cn("font-semibold leading-tight tabular-nums", big ? "text-[32px]" : "text-2xl")}>{fmtNum(avg)}</b>
          <span className="text-xs text-muted-foreground">trung bình / {fmtNum(hi)}</span>
        </div>
      )}
    </div>
  );
}

/** Có / Không of a checkbox: one split bar (width only, the counts are the server's). */
export function YesNo({ yes, no, big }: { yes: number; no: number; big?: boolean }) {
  const tot = yes + no;
  return (
    <div className="flex flex-col gap-2">
      <div className={cn("flex overflow-hidden rounded-full bg-muted", big ? "h-4" : "h-3")}>
        {tot > 0 && <i className="h-full bg-primary" style={{ width: `${(yes / tot) * 100}%` }} />}
      </div>
      <div className="flex justify-between gap-3 text-[13px]">
        <span className="flex items-center gap-1.5"><i aria-hidden className="size-2.5 rounded-[3px] bg-primary" /><b className="font-semibold tabular-nums">{yes}</b> Có</span>
        <span className="flex items-center gap-1.5"><i aria-hidden className="size-2.5 rounded-[3px] bg-muted-foreground/30" /><b className="font-semibold tabular-nums">{no}</b> Không</span>
      </div>
    </div>
  );
}

/** The earliest and the latest date answered. */
export function DateRange({ input, range, big }: { input: string; range: { min: string; max: string }; big?: boolean }) {
  if (big) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {([["Sớm nhất", range.min], ["Muộn nhất", range.max]] as const).map(([l, v]) => <div key={l} className="rounded-xl bg-muted/50 p-3"><div className="text-xs text-muted-foreground">{l}</div><div className="text-lg font-semibold tabular-nums">{dateIn(input, v)}</div></div>)}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <b className="text-base font-semibold tabular-nums [overflow-wrap:anywhere]">{dateIn(input, range.min)} → {dateIn(input, range.max)}</b>
      <span className="text-xs text-muted-foreground">sớm nhất và muộn nhất</span>
    </div>
  );
}

/** How many files came in. */
export const FilesCount = ({ files, answered }: { files: number; answered: number }) => (
  <div className="flex flex-col gap-1"><b className="text-[32px] font-semibold leading-tight tabular-nums">{files}</b><span className="text-xs text-muted-foreground">tệp từ {answered} phản hồi</span></div>
);

/** The people chosen most (top of the server, `others` = people beyond the top). `max` cuts the list for a card. */
export function PeopleTop({ people, max }: { people: NonNullable<QSum["people"]>; max?: number }) {
  const shown = max ? people.top.slice(0, max) : people.top;
  const rest = people.top.length - shown.length + people.others;
  return (
    <div className="flex flex-col gap-1.5">
      {shown.map((p, j) => (
        <div key={j} className="flex min-w-0 items-center gap-2 text-[13px]">
          <Avatar name={p.label} className="size-6" />
          <span className="min-w-0 flex-1 truncate">{p.label}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">{p.count} · {fmtNum(p.percent)}%</span>
        </div>
      ))}
      {rest > 0 && <span className="text-xs text-muted-foreground">+{rest} người khác</span>}
    </div>
  );
}

const None = ({ children }: { children: ReactNode }) => <p className="text-xs text-muted-foreground">{children}</p>;

/** The chart of one question by its kind (null when the server sent no figure for it). `big` is the Câu hỏi view. */
export function QuestionChart({ q, quiz, big, onMore }: { q: QSum; quiz: boolean; big?: boolean; onMore?: () => void }) {
  if (q.options) {
    if (q.options.every((o) => o.count === 0)) return <None>Chưa có lựa chọn nào được chọn.</None>;
    if (asPie(q)) return <div className={cn("flex items-center gap-5", big && "flex-col gap-6 sm:flex-row sm:justify-center sm:gap-10")}><Donut options={q.options} size={big ? 168 : 104} center={q.answered} /><Legend options={q.options} quiz={quiz} big={big} /></div>;
    const cut = !big && q.options.length > 5;
    return (
      <div className="flex flex-col gap-2">
        <Bars options={q.options} quiz={quiz} max={cut ? 4 : undefined} />
        {cut && onMore && <button type="button" onClick={onMore} className="self-start text-xs font-medium text-primary hover:underline">+{q.options.length - 4} lựa chọn khác</button>}
        {big && q.input === "multi_select" && <p className="text-xs text-muted-foreground">Mỗi người chọn được nhiều lựa chọn, nên tổng phần trăm có thể quá 100%.</p>}
      </div>
    );
  }
  if (q.levels?.length) return q.answered ? <LevelBars levels={q.levels} avg={q.number?.avg} big={big} max={q.level_max} /> : <None>Chưa có câu trả lời.</None>;
  if (q.number) return <NumberStat q={q} n={q.number} big={big} />;
  if (q.latest) {
    if (big) return null; // the Câu hỏi view lists every answer below
    return q.latest.length ? <ul className="flex flex-col gap-1.5">{q.latest.map((t, i) => <li key={i} title={t} className="truncate rounded-lg bg-muted/50 px-3 py-2 text-[13px]">{t}</li>)}</ul> : <None>Chưa có câu trả lời.</None>;
  }
  if (q.yes_no) return <YesNo yes={q.yes_no.yes} no={q.yes_no.no} big={big} />;
  if (q.range) return <DateRange input={q.input} range={q.range} big={big} />;
  if (q.files != null) return <FilesCount files={q.files} answered={q.answered} />;
  if (q.people) return q.people.top.length ? <PeopleTop people={q.people} max={big ? undefined : 3} /> : <None>Chưa có câu trả lời.</None>;
  return null;
}

/** Skeleton of a grid of summary cards. */
export function TileSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Đang tải">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-card bg-card p-5 shadow-surface">
          <Skeleton className="h-3.5 w-4/5" /><Skeleton className="h-2.5 w-2/5" />
          <div className="mt-4 flex items-center gap-4"><Skeleton className="size-[104px] rounded-full" /><div className="flex flex-1 flex-col gap-2.5"><Skeleton className="h-2.5" /><Skeleton className="h-2.5 w-4/5" /><Skeleton className="h-2.5 w-3/5" /></div></div>
        </div>
      ))}
    </div>
  );
}

export const GradeLink = ({ children }: { children: ReactNode }) => <Link to="/form/cham-bai" className="font-medium text-primary hover:underline">{children}</Link>;

/** A square icon button of a pager (‹ ›). */
export const iconBtn = "inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 sm:size-9";
