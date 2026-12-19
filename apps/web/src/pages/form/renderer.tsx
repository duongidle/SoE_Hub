// The filler: one renderer for the editor preview and (7B2) the public page and the internal fill page.
// It shows the form from a `soe-form/1` config and a map of answers (question id -> value). The server decides what is kept (design module7 2.4).
import { ArrowRight, Check, Circle, Flag, LayoutGrid, Star } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { Button, Input, Select, Textarea } from "@/components/ui/form";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { ACCENTS, type Block, childLists, type FormConfig, type ResultBlock, isEmptyAnswer, isSelect, type Question, ratioOf, rowColumns, rowTemplate, visibleIds } from "./model";
import { NO_TITLE } from "./names";
import { ResultView, SourceChoice, type SourceCtx, SourcesContext } from "./result-block";
import { lookupOnly } from "./source-model";

export interface RendererProps {
  config: FormConfig;
  answers: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  /** Called on the last page's button. Without it the button is shown disabled (preview). */
  onSubmit?: () => void;
  submitting?: boolean;
  submitLabel?: string;
  /** The form has no place to save answers: no Send button at all. */
  noSubmit?: boolean;
  /** Errors by question id (from the server), shown under the question. */
  errors?: Record<string, string>;
  /** Replaces the file box of an `attachment` question (7B2 uploads). */
  renderAttachment?: (q: Question, value: unknown, set: (v: unknown) => void) => React.ReactNode;
  /** Shown above the first page, under the title. */
  banner?: React.ReactNode;
  /** The form's name when the config has no title. */
  fallbackTitle?: string;
  /** Rows of columns stay one column whatever the width of the window (the editor's phone preview: the frame is narrow, the window is not). */
  stack?: boolean;
  /** "fill" is the real page (aside with the question map and the submit button, pinned to the bottom on a phone); "preview" is the editor's frame. */
  mode?: "fill" | "preview";
  /** "Đã lưu nháp lúc …" (fill): shown beside the submit row (a plain form) or in the navigator (a quiz). */
  draftNote?: string | null;
  /** Card under the description: who is filling. */
  filler?: React.ReactNode;
  /** The page is a quiz. The public config has no `quiz` part (the server strips it), so the fill page says it here; the editor preview reads `config.quiz`. */
  quizMode?: boolean;
  /** Quiz only (fill): when the person started (ms), and the questions they marked "Xem lại". Both live on their own device. */
  startedAt?: number;
  flags?: ReadonlySet<string>;
  onFlag?: (id: string) => void;
  /** The lookups of the data sources (7S-3): their results, the chosen ones. Without it a block of results shows nothing. */
  sources?: SourceCtx | null;
}

/** `mm:ss` (or `h:mm:ss`) of a time span. */
export function fmtElapsed(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`;
}
/** Counts up from `since`, once a second. */
export function Elapsed({ since, className, testid }: { since: number; className?: string; testid?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return <span className={cn("tabular-nums", className)} data-testid={testid}>{fmtElapsed(now - since)}</span>;
}

/** The accent color of a form (a fixed palette, design module7 2). */
export const accentOf = (config: FormConfig): string => ACCENTS[config.appearance?.accent ?? "blue"]?.hex ?? ACCENTS.blue!.hex;

/** Visible, non-hidden questions in order, and how many are answered: the number the top bar and the question map show. */
export function formProgress(config: FormConfig, answers: Record<string, unknown>): { done: number; total: number } {
  const visible = visibleIds(config, answers);
  const qs = questionsIn(config.blocks).filter((q) => !q.hidden && visible.has(q.id));
  return { done: qs.filter((q) => !isEmptyAnswer(answers[q.id])).length, total: qs.length };
}

/** Wide, tappable row of a choice (the whole row is the label; the real input covers it, invisible). The letter at the right is a keyboard shortcut. */
const OPT = "group relative flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-[11px] border border-border bg-card px-3.5 py-2.5 text-[13px] font-medium leading-snug transition-colors hover:border-primary-border hover:bg-sidebar has-[:checked]:border-(--form-accent) has-[:checked]:bg-[color-mix(in_srgb,var(--form-accent)_8%,var(--card))] has-[:checked]:font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--form-accent)";
const HIDDEN_INPUT = "absolute inset-0 size-full cursor-pointer opacity-0";
const mark = (round: boolean) => cn("flex size-4 shrink-0 items-center justify-center border border-faint bg-card text-white transition-colors group-has-[:checked]:border-(--form-accent) group-has-[:checked]:bg-(--form-accent)", round ? "rounded-full" : "rounded-[5px]");
const KEY = "shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground group-has-[:checked]:border-(--form-accent) group-has-[:checked]:bg-(--form-accent) group-has-[:checked]:text-white";
const TICK = "size-5 shrink-0 accent-(--form-accent)";
const LETTERS = "ABCDEFGH";
/** The number of choices that get a letter (a choice list longer than this is a drop-down). */
const LETTERED_MAX = 6;

/** `dd/mm/yyyy` <-> `YYYY-MM-DD` (the filler never uses the browser's date box, design module7 2.3). */
function DateText({ value, onChange, withTime, id }: { value: unknown; onChange: (v: string) => void; withTime: boolean; id: string }) {
  const [text, setText] = useState(() => {
    const m = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value) : null;
    return m ? `${m[3]}/${m[2]}/${m[1]}${withTime && m[4] ? ` ${m[4]}:${m[5]}` : ""}` : "";
  });
  const parse = (t: string): string => {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2}))?$/.exec(t.trim());
    if (!m) return "";
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return "";
    const day = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (!withTime) return day;
    // Vietnam time (UTC+7)
    const h = Number(m[4] ?? 0), mi = Number(m[5] ?? 0);
    return new Date(Date.UTC(y, mo - 1, d, h - 7, mi)).toISOString();
  };
  const bad = text.trim() !== "" && parse(text) === "";
  return (
    <>
      <Input id={id} inputMode="numeric" placeholder={withTime ? "dd/mm/yyyy hh:mm" : "dd/mm/yyyy"} value={text} aria-invalid={bad} onChange={(e) => { setText(e.target.value); onChange(parse(e.target.value)); }} />
      {bad && <span className="text-xs text-bad">Nhập theo dạng {withTime ? "dd/mm/yyyy hh:mm" : "dd/mm/yyyy"}.</span>}
    </>
  );
}

function QuestionInput({ q, value, set, renderAttachment }: { q: Question; value: unknown; set: (v: unknown) => void; renderAttachment?: RendererProps["renderAttachment"] }) {
  const id = `q-${q.id}`;
  const opts = q.options ?? [];
  // a question the chosen result fills and nobody may change
  if (q.autofill?.locked) return <Input id={id} readOnly data-testid={"locked-" + q.id} className="bg-muted" value={value === undefined || value === null ? "" : Array.isArray(value) ? value.join(", ") : String(value)} placeholder="Tự điền khi chọn kết quả" />;
  if (q.options_from) return <SourceChoice id={id} value={value} set={set} sid={q.options_from.source_id} fieldKey={q.options_from.key} label={q.label || NO_TITLE} />;
  switch (q.input) {
    case "long_text": return <Textarea id={id} rows={4} className="rounded-[12px] border-border bg-sidebar p-3.5 text-[13px] leading-relaxed focus:bg-card" value={(value as string) ?? ""} placeholder={q.hint} onChange={(e) => set(e.target.value)} />;
    case "number": case "currency": case "percent":
      return <Input id={id} inputMode="decimal" value={value === undefined || value === null ? "" : String(value)} placeholder={q.hint} onChange={(e) => { const t = e.target.value.replace(",", "."); set(t === "" ? "" : Number.isFinite(Number(t)) ? Number(t) : t); }} />;
    case "date": return <DateText id={id} value={value} onChange={set} withTime={false} />;
    case "datetime": return <DateText id={id} value={value} onChange={set} withTime />;
    case "checkbox": return <input id={id} type="checkbox" className={cn(TICK, "self-start")} checked={value === true} onChange={(e) => set(e.target.checked)} />;
    case "rating": case "scale": {
      const min = q.input === "rating" ? 1 : (q.scale?.min ?? 1);
      const max = q.input === "rating" ? 5 : (q.scale?.max ?? 5);
      const items = Array.from({ length: max - min + 1 }, (_, i) => min + i);
      const on = (n: number) => (q.input === "rating" ? typeof value === "number" && n <= value : value === n);
      const rating = q.input === "rating";
      return (
        <div className={rating ? undefined : "w-fit max-w-full"}>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={q.label}>
            {items.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={value === n} data-testid={`${q.id}-${n}`} onClick={() => set(value === n ? "" : n)} className={cn("flex min-h-11 cursor-pointer items-center justify-center rounded-[11px] border text-[13px] font-semibold tabular-nums transition-colors", rating ? "min-w-[54px] flex-1 flex-col gap-1 py-2" : "min-w-11 flex-1 sm:w-16 sm:flex-none", on(n) ? (rating ? "border-warn-border bg-warn-bg text-warn" : "border-(--form-accent) bg-(--form-accent) text-white") : "border-border bg-card text-muted-foreground hover:border-primary-border hover:bg-sidebar")}>
                {rating ? <><Star size={20} aria-label={`${n} sao`} className={on(n) ? "fill-warn-dot text-warn-dot" : "text-faint"} /><span className="text-[11px]">{n} sao</span></> : n}
              </button>
            ))}
          </div>
          {q.input === "scale" && (q.scale?.min_label || q.scale?.max_label) && <div className="mt-1.5 flex justify-between gap-3 text-[11px] text-muted-foreground"><span>{q.scale?.min_label}</span><span>{q.scale?.max_label}</span></div>}
        </div>
      );
    }
    case "single_select":
      return opts.length <= LETTERED_MAX ? (
        <div className="flex flex-col gap-2" role="radiogroup" aria-label={q.label}>
          {opts.map((o, i) => (
            <label key={o.id ?? o.label} className={OPT}><input type="radio" className={HIDDEN_INPUT} name={id} checked={value === (o.id ?? o.label)} onChange={() => set(o.id ?? o.label)} /><span className="flex min-w-0 items-center gap-3"><span aria-hidden className={mark(true)}><i className="hidden size-1.5 rounded-full bg-white group-has-[:checked]:block" /></span><span className="min-w-0 [overflow-wrap:anywhere]">{o.label}</span></span><kbd aria-hidden className={KEY}>{LETTERS[i]}</kbd></label>
          ))}
        </div>
      ) : (
        <Select id={id} value={(value as string) ?? ""} onChange={(e) => set(e.target.value)}><option value="">Chọn…</option>{opts.map((o) => <option key={o.id ?? o.label} value={o.id ?? o.label}>{o.label}</option>)}</Select>
      );
    case "multi_select": {
      const cur = Array.isArray(value) ? (value as string[]) : [];
      const toggle = (key: string) => set(cur.includes(key) ? cur.filter((x) => x !== key) : [...cur, key]);
      return (
        <div className="flex flex-col gap-2">
          {opts.map((o, i) => (
            <label key={o.id ?? o.label} className={OPT}><input type="checkbox" className={HIDDEN_INPUT} checked={cur.includes(o.id ?? o.label)} onChange={() => toggle(o.id ?? o.label)} /><span className="flex min-w-0 items-center gap-3"><span aria-hidden className={mark(false)}><Check size={11} strokeWidth={3} className="hidden group-has-[:checked]:block" /></span><span className="min-w-0 [overflow-wrap:anywhere]">{o.label}</span></span>{i < LETTERS.length && <kbd aria-hidden className={KEY}>{LETTERS[i]}</kbd>}</label>
          ))}
        </div>
      );
    }
    case "email": return <Input id={id} type="email" autoComplete="email" value={(value as string) ?? ""} placeholder={q.hint} onChange={(e) => set(e.target.value)} />;
    case "phone": return <Input id={id} type="tel" inputMode="tel" value={(value as string) ?? ""} placeholder={q.hint} onChange={(e) => set(e.target.value)} />;
    case "url": return <Input id={id} type="url" inputMode="url" value={(value as string) ?? ""} placeholder={q.hint ?? "https://"} onChange={(e) => set(e.target.value)} />;
    case "attachment": return renderAttachment ? <>{renderAttachment(q, value, set)}</> : <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">Ô tải file (hiện khi điền thật).</p>;
    case "user": case "relation": return <Input id={id} disabled placeholder={q.input === "user" ? "Chọn người trong hệ thống" : "Chọn dòng của bảng"} />;
    default: return <Input id={id} value={(value as string) ?? ""} placeholder={q.hint} maxLength={2000} onChange={(e) => set(e.target.value)} />;
  }
}

interface Ctx extends RendererProps {
  /** Quiz forms show the question tools row (review flag, required); questions are never numbered. */
  quiz: boolean;
  active: string | null;
  setActive: (id: string) => void;
  groups: Map<string, number>;
  groupTotal: number;
  /** The block sits in a column of a row: a tighter card. */
  inRow?: boolean;
}

/** Whether a block puts something on the page now: a hidden field, a block its condition hides and an image without an address show nothing. A row shows when a column does. */
function shows(b: Block, visible: Set<string>): boolean {
  if (!visible.has(b.id)) return false;
  switch (b.type) {
    case "question": return !(b as Question).hidden;
    case "image": return !!b.url;
    case "heading": case "text": case "divider": case "group": case "result": return true;
    case "row": return childLists(b).some((l) => l.some((x) => shows(x, visible)));
    default: return false;
  }
}

const mix = (pct: number, to = "var(--card)") => `color-mix(in srgb, var(--form-accent) ${pct}%, ${to})`;
/** The card look of the page (card, soft border, light shadow). */
const CARD = "rounded-card bg-card shadow-surface";

function Render({ b, p, visible }: { b: Block; p: Ctx; visible: Set<string> }) {
  if (!visible.has(b.id)) return null;
  switch (b.type) {
    case "heading": return <h2 className="mt-2 px-1 text-lg font-semibold [overflow-wrap:anywhere]">{String(b.text ?? "")}</h2>;
    case "text": return <p className="whitespace-pre-line px-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{String(b.text ?? "")}</p>;
    case "image": return b.url ? <img src={String(b.url)} alt={String(b.alt ?? "")} className="max-h-72 w-full rounded-card object-contain" /> : null;
    case "divider": return <hr className="border-border" />;
    case "result": return <ResultView block={b as ResultBlock} />;
    case "row": {
      // A column with nothing to show goes, the others fill its place: two columns keep their ratio, a lone column is a plain stack.
      const all = rowColumns(b);
      const cols = all.filter((c) => c.blocks.some((x) => shows(x, visible)));
      if (cols.length === 0) return null;
      const inner: Ctx = { ...p, inRow: true };
      const stream = (list: Block[]) => list.map((c) => <Render key={c.id} b={c} p={inner} visible={visible} />);
      if (cols.length === 1 || p.stack) return <div className="flex flex-col gap-4" data-row={b.id}>{cols.flatMap((c) => stream(c.blocks))}</div>;
      const template = rowTemplate(cols.length, cols.length === 2 && all.length === 2 ? ratioOf(b) : "1-1");
      return (
        <div className="grid grid-cols-1 items-start gap-4 md:[grid-template-columns:var(--row-cols)]" style={{ ["--row-cols" as string]: template }} data-row={b.id}>
          {cols.map((c) => <div key={c.id} className="flex min-w-0 flex-col gap-4" data-column={c.id}>{stream(c.blocks)}</div>)}
        </div>
      );
    }
    case "group": {
      const kids = (b.blocks as Block[]) ?? [];
      const idx = p.groups.get(b.id);
      const n = questionsIn(kids).filter((q) => !q.hidden && visible.has(q.id)).length;
      return (
        <section className="flex flex-col gap-4" data-group={b.id}>
          <div className="relative flex items-center justify-between gap-2 overflow-hidden rounded-[13px] border border-border80 bg-card/85 px-4 py-3">
            <span className="absolute inset-y-0 left-0 w-1" style={{ background: "var(--form-accent)" }} aria-hidden />
            <div className="min-w-0 pl-1">
              {idx !== undefined && <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--form-accent)" }}>Phần {idx} / {p.groupTotal}</div>}
              {b.title ? <h3 className="text-[14.5px] font-bold [overflow-wrap:anywhere]">{String(b.title)}</h3> : null}
            </div>
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">{n} câu</span>
          </div>
          {kids.map((c) => <Render key={c.id} b={c} p={p} visible={visible} />)}
        </section>
      );
    }
    case "question": {
      const q = b as Question;
      if (q.hidden) return null;
      const err = p.errors?.[q.id];
      const flagged = p.flags?.has(q.id) ?? false;
      const focus = p.active === q.id && !err;
      return (
        <article
          className={cn(CARD, "relative flex min-w-0 scroll-mb-28 scroll-mt-24 flex-col transition-[border-color,box-shadow]", p.inRow ? "p-4" : "p-5 sm:p-6", err && "border-bad-border")}
          style={focus ? { borderColor: mix(45, "transparent"), boxShadow: `0 10px 28px -6px ${mix(12, "transparent")}, 0 0 0 3px ${mix(8, "transparent")}` } : undefined}
          data-question={q.id}
          onFocusCapture={() => p.setActive(q.id)}
          onClick={() => p.setActive(q.id)}
        >
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <label htmlFor={"q-" + q.id} className="min-w-0 flex-1 basis-24 text-[15px] font-bold leading-snug [overflow-wrap:anywhere]">{q.label.trim() || NO_TITLE}{!p.quiz && q.required && <span className="ml-0.5 text-bad" aria-label="bắt buộc">*</span>}</label>
            {p.quiz && (
              <div className="-mt-1 flex shrink-0 items-center gap-2">
                {p.onFlag && (
                  <button type="button" aria-pressed={flagged} data-testid={`flag-${q.id}`} onClick={() => p.onFlag?.(q.id)} className={cn("inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors", flagged ? "bg-warn-bg text-warn" : "text-muted-foreground hover:bg-muted")}><Flag size={12} aria-hidden />Xem lại</button>
                )}
                {q.required ? <span className="text-[11px] font-semibold text-bad">Bắt buộc *</span> : <span className="text-[11px] font-medium text-muted-foreground">Tùy chọn</span>}
              </div>
            )}
          </div>
          {q.description && <span className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{q.description}</span>}
          <div className="mt-3.5 flex flex-col gap-2">
            <QuestionInput q={q} value={p.answers[q.id]} set={(v) => p.onChange({ ...p.answers, [q.id]: v })} renderAttachment={p.renderAttachment} />
          </div>
          {err && <span role="alert" className="mt-2 text-sm text-bad">{err}</span>}
        </article>
      );
    }
    default: return null;
  }
}

/** Top-level blocks cut into pages at each page break. */
function pagesOf(blocks: Block[]): Block[][] {
  const pages: Block[][] = [[]];
  for (const b of blocks) {
    if (b.type === "page_break") pages.push([]);
    else pages[pages.length - 1]!.push(b);
  }
  return pages;
}
const questionsIn = (list: Block[]): Question[] => list.flatMap((b) => (b.type === "question" ? [b as Question] : childLists(b).flatMap(questionsIn)));

/** Container widths of the real page (the main column plus the aside); the editor preview keeps the narrow frame. */
const FILL_WIDTHS = { narrow: "lg:max-w-[880px]", medium: "lg:max-w-[960px]", wide: "lg:max-w-[1080px]" } as const;
const PLAIN_WIDTHS = { narrow: "max-w-[560px]", medium: "max-w-[680px]", wide: "max-w-[860px]" } as const;
const PREVIEW_WIDTHS = { narrow: "max-w-md", medium: "max-w-2xl", wide: "max-w-4xl" } as const;

/** The questions on show as a list of titles: answered (check) or not (empty circle), the one being viewed highlighted, a flag dot for review; a tap goes to the question. */
function QuestionMap({ qs, answers, active, flags, onGo }: { qs: Question[]; answers: Record<string, unknown>; active: string | null; flags?: ReadonlySet<string>; onGo: (id: string) => void }) {
  return (
    <>
      <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto overscroll-contain" data-testid="question-map">
        {qs.map((q) => {
          const answered = !isEmptyAnswer(answers[q.id]);
          const cur = active === q.id;
          const title = q.label.trim() || NO_TITLE;
          return (
            <li key={q.id}>
              <Tip label={title} side="left">
                <button type="button" onClick={() => onGo(q.id)} aria-current={cur ? "true" : undefined} data-state={cur ? "current" : answered ? "done" : "empty"}
                  className={cn("relative flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-[8px] border px-2 py-1.5 text-left text-xs transition-colors", cur ? "border-2 border-(--form-accent) bg-[color-mix(in_srgb,var(--form-accent)_8%,var(--card))] font-semibold text-foreground" : "border-transparent text-muted-foreground hover:bg-muted")}>
                  {answered ? <Check size={14} aria-hidden className="shrink-0" style={{ color: "var(--form-accent)" }} /> : <Circle size={14} aria-hidden className="shrink-0 text-faint" />}
                  <span className="min-w-0 flex-1 truncate">{title}</span>
                  <span className="sr-only">{answered ? "đã làm" : "chưa làm"}{flags?.has(q.id) ? ", xem lại" : ""}</span>
                  {flags?.has(q.id) && <i aria-hidden className="size-1.5 shrink-0 rounded-full bg-warn-dot" />}
                </button>
              </Tip>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex items-center justify-between gap-1 border-t border-border-soft pt-2 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1"><Check size={12} aria-hidden style={{ color: "var(--form-accent)" }} />Đã làm</span>
        <span className="flex items-center gap-1"><i className="inline-block size-2.5 rounded-[4px] border-2 border-(--form-accent)" />Đang xem</span>
        <span className="flex items-center gap-1"><Circle size={12} aria-hidden className="text-faint" />Trống</span>
      </div>
    </>
  );
}

export function FormRenderer(p: RendererProps) {
  const { config } = p;
  const fill = p.mode === "fill";
  const visible = useMemo(() => visibleIds(config, p.answers), [config, p.answers]);
  const pages = useMemo(() => pagesOf(config.blocks), [config.blocks]);
  const [page, setPage] = useState(0);
  const [pageErr, setPageErr] = useState<Record<string, string>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [jump, setJump] = useState<{ id: string } | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const handled = useRef<object | null>(null);
  const cur = Math.min(page, pages.length - 1);
  const last = cur === pages.length - 1;
  const ap = config.appearance ?? {};
  const accent = accentOf(config);
  const quiz = p.quizMode ?? !!config.quiz?.enabled;
  const qs = useMemo(() => questionsIn(config.blocks).filter((q) => !q.hidden && visible.has(q.id)), [config.blocks, visible]);
  const groupIds = useMemo(() => config.blocks.filter((b) => b.type === "group"), [config.blocks]);
  const groups = useMemo(() => new Map(groupIds.map((g, i) => [g.id, i + 1] as const)), [groupIds]);
  const active = activeId ?? qs[0]?.id ?? null;
  const done = qs.filter((q) => !isEmptyAnswer(p.answers[q.id])).length;
  const flagged = qs.filter((q) => p.flags?.has(q.id)).length;
  const pageOf = (id: string) => pages.findIndex((pg) => questionsIn(pg).some((q) => q.id === id));

  // A tap on the question map (or a missing answer) shows the page of that question, scrolls to it and puts the cursor in it.
  useEffect(() => {
    if (!jump || handled.current === jump) return;
    const el = document.querySelector<HTMLElement>('[data-question="' + CSS.escape(jump.id) + '"]');
    if (!el) return;
    handled.current = jump;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
    el.querySelector<HTMLElement>("input,textarea,select,button[role=radio]")?.focus({ preventScroll: true });
  }, [jump, cur]);
  const jumpTo = (id: string) => setJump({ id });
  const goTo = (id: string) => {
    const pg = pageOf(id);
    if (pg >= 0) setPage(pg);
    jumpTo(id);
  };
  const missing = (list: Block[]) => {
    const e: Record<string, string> = {};
    for (const q of questionsIn(list)) if (q.required && !q.hidden && visible.has(q.id) && isEmptyAnswer(p.answers[q.id]) && q.input !== "checkbox") e[q.id] = "Câu này bắt buộc.";
    return e;
  };
  const next = () => {
    const e = missing(pages[cur]!);
    setPageErr(e);
    if (Object.keys(e).length === 0) setPage(cur + 1);
    else jumpTo(Object.keys(e)[0]!);
  };
  const submit = () => {
    const e = missing(config.blocks);
    setPageErr(e);
    if (Object.keys(e).length === 0) p.onSubmit?.();
    else {
      // jump to the first page that holds a missing answer
      const idx = pages.findIndex((pg) => Object.keys(missing(pg)).length > 0);
      if (idx >= 0) setPage(idx);
      const first = Object.keys(missing(pages[idx >= 0 ? idx : 0]!))[0];
      if (first) jumpTo(first);
    }
  };
  // Keyboard shortcut (fill): a letter picks that choice of the question being worked on, unless the person is typing.
  const { answers: curAnswers, onChange: setAnswers } = p;
  useEffect(() => {
    if (!fill) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && !["radio", "checkbox"].includes((t as HTMLInputElement).type)))) return;
      const i = LETTERS.indexOf(e.key.toUpperCase());
      const q = qs.find((x) => x.id === (activeId ?? qs[0]?.id));
      const o = i >= 0 && q ? (q.options ?? [])[i] : undefined;
      if (!q || !o || !questionsIn(pages[cur]!).some((x) => x.id === q.id)) return;
      const key = o.id ?? o.label;
      const now = curAnswers;
      if (q.input === "single_select" && (q.options ?? []).length <= LETTERED_MAX) setAnswers({ ...now, [q.id]: key });
      else if (q.input === "multi_select") {
        const c = Array.isArray(now[q.id]) ? (now[q.id] as string[]) : [];
        setAnswers({ ...now, [q.id]: c.includes(key) ? c.filter((x) => x !== key) : [...c, key] });
      } else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fill, qs, activeId, pages, cur, curAnswers, setAnswers]);
  const errors = { ...pageErr, ...(p.errors ?? {}) };
  const ctx: Ctx = { ...p, errors, quiz, active: activeId, setActive: setActiveId, groups, groupTotal: groupIds.length };

  const submitText = p.submitLabel ?? "Gửi";
  const actions = (
    <div className="flex items-center gap-2">
      {cur > 0 && <Button variant="secondary" className="rounded-[10px]" onClick={() => setPage(cur - 1)} data-testid="form-back">Quay lại</Button>}
      {last ? (
        p.noSubmit || lookupOnly(config) ? null : <Button className="flex-1 rounded-[10px] font-semibold lg:flex-none" onClick={submit} loading={p.submitting} disabled={!p.onSubmit} style={{ background: accent }} data-testid="form-submit">{submitText}{fill && <ArrowRight size={16} aria-hidden />}</Button>
      ) : (
        <Button className="flex-1 rounded-[10px] font-semibold lg:flex-none" onClick={next} style={{ background: accent }} data-testid="form-next">Tiếp<ArrowRight size={16} aria-hidden /></Button>
      )}
    </div>
  );

  // The cover card: a 72px strip in the accent color, or the cover image at a fixed 4:1, title, description, who is filling.
  const hero = (
    <section className={cn(CARD, "overflow-hidden")}>
      {ap.cover ? <img src={ap.cover} alt="" className="aspect-[4/1] w-full object-cover" /> : (
        <div className="relative h-[72px] overflow-hidden" style={{ background: `linear-gradient(125deg, ${accent} 0%, color-mix(in srgb, ${accent} 80%, #6366f1) 48%, color-mix(in srgb, ${accent} 45%, #0ea5e9) 100%)` }} aria-hidden>
          <div className="absolute inset-0 [background-image:linear-gradient(to_right,rgba(255,255,255,.12)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,.12)_1px,transparent_1px)] [background-size:22px_22px]" />
        </div>
      )}
      <div className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          {ap.logo && <img src={ap.logo} alt="" className="size-12 shrink-0 rounded object-contain" />}
          <div className="min-w-0">
            <h1 className="text-[21px] font-extrabold leading-snug tracking-tight [overflow-wrap:anywhere] sm:text-[23px]">{config.title || p.fallbackTitle || "Form chưa có tiêu đề"}</h1>
            {config.description && <p className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">{config.description}</p>}
          </div>
        </div>
        {p.filler}
        {p.banner}
      </div>
    </section>
  );

  const onlyLookup = !!p.noSubmit || lookupOnly(config);
  const count = <>Đã trả lời <b className="font-semibold tabular-nums text-foreground" data-testid="form-foot-count">{done}/{qs.length}</b> câu hỏi.</>;
  const body = (
    <div className="flex min-w-0 flex-col gap-4">
      {hero}
      {pages.length > 1 && (
        <div aria-label={"Trang " + (cur + 1) + " trên " + pages.length} data-testid="form-progress" className="px-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-border-soft"><div className="h-full rounded-full" style={{ width: ((cur + 1) / pages.length) * 100 + "%", background: accent }} /></div>
          <p className="mt-1 text-xs text-muted-foreground">Trang {cur + 1} / {pages.length}</p>
        </div>
      )}
      <div className="flex flex-col gap-4">{pages[cur]!.map((b) => <Render key={b.id} b={b} p={ctx} visible={visible} />)}</div>
      {onlyLookup && last ? null : !fill ? <div className="flex justify-end">{actions}</div> : (
        // the submit card: pinned to the bottom on a phone, the last card of the stream from lg
        <aside className={cn("fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card/90 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur", "lg:static lg:rounded-[16px] lg:border lg:border-border lg:bg-card lg:p-5 lg:shadow-card lg:backdrop-blur-none")} data-testid="form-aside">
          <div className="flex items-center gap-3">
            <div className="hidden min-w-0 flex-1 text-[12.5px] text-muted-foreground lg:block">
              <p>{count}</p>
              {!quiz && p.draftNote && <p className="mt-0.5 flex items-center gap-1 text-xs text-ok" data-testid="draft-note"><Check size={13} aria-hidden />{p.draftNote}</p>}
            </div>
            {quiz && <Button variant="secondary" className="lg:hidden" onClick={() => setMapOpen(true)} aria-label="Bản đồ câu hỏi" data-testid="map-open"><LayoutGrid size={16} aria-hidden />Bản đồ</Button>}
            <div className="flex-1 lg:flex-none">{actions}</div>
          </div>
        </aside>
      )}
    </div>
  );

  if (!fill) {
    return (
      <SourcesContext.Provider value={p.sources ?? null}><div className={cn("mx-auto w-full", PREVIEW_WIDTHS[ap.width ?? "medium"])} style={{ ["--form-accent" as string]: accent }} data-testid="form-renderer">{body}</div></SourcesContext.Provider>
    );
  }
  const map = <QuestionMap qs={qs} answers={p.answers} active={active} flags={p.flags} onGo={(id) => { setMapOpen(false); goTo(id); }} />;
  return (
    <SourcesContext.Provider value={p.sources ?? null}>
    <div className={cn("mx-auto grid w-full items-start gap-6 pb-28 lg:pb-8", quiz ? ["lg:grid-cols-[minmax(0,1fr)_240px]", FILL_WIDTHS[ap.width ?? "medium"]] : PLAIN_WIDTHS[ap.width ?? "medium"])} style={{ ["--form-accent" as string]: accent }} data-testid="form-renderer">
      {body}
      {quiz && (
        <>
          <aside className="hidden lg:sticky lg:top-[74px] lg:block" data-testid="quiz-side">
            <div className={cn(CARD, "flex flex-col gap-3.5 p-4")}>
              {p.draftNote && <p className="flex items-center gap-1 rounded-[9px] border border-ok-border bg-ok-bg px-2.5 py-1.5 text-[11.5px] font-medium text-ok" data-testid="draft-note"><Check size={13} aria-hidden />{p.draftNote}</p>}
              <div>
                <div className="mb-2 flex items-center justify-between"><h2 className="text-[12.5px] font-bold">Bản đồ câu hỏi</h2><span className="text-[11.5px] font-semibold tabular-nums" style={{ color: "var(--form-accent)" }} data-testid="quiz-done">{done}/{qs.length}</span></div>
                {map}
              </div>
              <p className="text-[11.5px] text-muted-foreground">Cần xem lại: <b className="font-semibold tabular-nums text-foreground" data-testid="quiz-flagged">{flagged}</b></p>
              <Button className="w-full rounded-[10px] font-semibold" onClick={submit} loading={p.submitting} disabled={!p.onSubmit} style={{ background: accent }} data-testid="form-submit-side">{submitText}<ArrowRight size={16} aria-hidden /></Button>
            </div>
          </aside>
          <Drawer title="Bản đồ câu hỏi" open={mapOpen} onClose={() => setMapOpen(false)}>
            <div data-testid="map-drawer" style={{ ["--form-accent" as string]: accent }}>{map}</div>
          </Drawer>
        </>
      )}
    </div>
    </SourcesContext.Provider>
  );
}
export { isSelect };
