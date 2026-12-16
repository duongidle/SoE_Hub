// Responses, tab "Tóm tắt": a 3-column grid of cards grouped by the parts of the form; each card draws its question by kind (QuestionChart).
import { Check, ChevronRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, Input, Select } from "@/components/ui/form";
import { fold } from "@/components/command-palette/match";
import { FilteredEmptyState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { fmtNum, kindLabel, NO_TILE, QuestionChart, rateTone, type QSum, type Summary } from "./responses-parts";

const PAGE = 25;

/** "15", "Q15", "câu 15" match the question number; any text matches the question or one of its options. */
function matches(q: QSum, term: string): boolean {
  const t = fold(term.trim());
  if (!t) return true;
  const m = /^(?:q|cau)?\s*0*(\d+)$/.exec(t);
  if (m && Number(m[1]) === q.index) return true;
  return fold(q.label).includes(t) || !!q.options?.some((o) => fold(o.label).includes(t));
}

const Dot = () => <span aria-hidden className="mx-1.5 text-faint">·</span>;

function Rate({ q }: { q: QSum }) {
  if (q.correct_rate == null) return null;
  return <span className={cn("inline-flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums", rateTone(q.correct_rate))}>{q.correct_rate >= 80 && <Check size={13} aria-hidden />}{fmtNum(q.correct_rate)}% đúng</span>;
}

/** One card. `wide` = alone on the last row of its group, so it spans the row (no row left two-thirds empty). */
function Tile({ q, quiz, showSection, wide, onOpen }: { q: QSum; quiz: boolean; showSection: boolean; wide: boolean; onOpen: () => void }) {
  const texts = !!q.latest && q.latest.length > 0;
  let chart: React.ReactNode;
  if (!q.options && q.answered === 0) chart = <p className="text-xs text-muted-foreground">Chưa có câu trả lời.</p>;
  else if (!hasFigure(q)) chart = <p className="text-center text-xs text-muted-foreground">Xem từng câu trả lời ở tab Câu hỏi.</p>;
  else if (wide && texts) chart = <ul className="grid grid-cols-1 gap-2 sm:grid-cols-3">{q.latest!.map((t, i) => <li key={i} title={t} className="truncate rounded-lg bg-muted/50 px-3 py-2 text-[14px]">{t}</li>)}</ul>;
  else chart = <QuestionChart q={q} quiz={quiz} onMore={onOpen} />;
  return (
    <article className={cn("flex min-w-0 flex-col rounded-card bg-card p-5 shadow-surface transition-shadow hover:ring-1 hover:ring-primary-border sm:h-[304px]", wide && "sm:col-span-2 lg:col-span-3")} data-testid="question-summary">
      <header className="flex flex-col gap-1">
        <div className="flex items-start gap-2">
          <h4 className="line-clamp-2 min-w-0 flex-1 text-sm font-semibold [overflow-wrap:anywhere]" title={q.label}>{q.label}</h4>
          {quiz && <Rate q={q} />}
        </div>
        <div className="flex flex-wrap items-center text-xs text-muted-foreground">
          <span className="tabular-nums">Câu {q.index}</span><Dot />{kindLabel(q.input)}<Dot /><span><span className="tabular-nums">{q.answered}</span> phản hồi</span>
          {showSection && q.section && <><Dot /><span className="truncate">{q.section}</span></>}
        </div>
      </header>
      <div className="my-3 flex min-h-0 flex-1 flex-col justify-center overflow-hidden">
        {chart}
      </div>
      <footer className="flex justify-end border-t border-border-soft pt-2.5">
        <button type="button" onClick={onOpen} className="inline-flex min-h-11 items-center gap-0.5 text-xs font-medium text-primary hover:underline sm:min-h-0">
          {texts ? `Xem tất cả ${q.answered} câu trả lời` : "Xem chi tiết"}<ChevronRight size={14} aria-hidden />
        </button>
      </footer>
    </article>
  );
}

/** Whether the server sent a figure for this question (an older server sends none for some kinds). */
const hasFigure = (q: QSum) => !!(q.options || q.levels?.length || q.number || q.latest || q.yes_no || q.range || q.files != null || q.people);

const grid = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";
/** Cards of one run of questions; the last card spans the row when it is alone on it (at 3 columns). */
const tiles = (qs: QSum[], quiz: boolean, showSection: boolean, open: (n: number) => void) =>
  qs.map((q, i) => <Tile key={q.question_id} q={q} quiz={quiz} showSection={showSection} wide={i === qs.length - 1 && qs.length % 3 === 1} onOpen={() => open(q.index)} />);

export function SummaryTab({ sum, onOpenQuestion }: { sum: Summary; onOpenQuestion: (index: number) => void }) {
  const quiz = !!sum.quiz;
  const total = sum.question_count || sum.questions.length;
  const qs = useMemo(() => sum.questions.filter((q) => !NO_TILE.has(q.input)), [sum.questions]);
  const [term, setTerm] = useState("");
  const [section, setSection] = useState("");
  const [sort, setSort] = useState<"order" | "wrong">("order");
  const [limit, setLimit] = useState(PAGE);
  const sections = useMemo(() => [...new Set(qs.map((q) => q.section).filter((s): s is string => !!s))], [qs]);
  const list = useMemo(() => {
    const f = qs.filter((q) => (!section || q.section === section) && matches(q, term));
    return sort === "wrong" ? [...f].sort((a, b) => (a.correct_rate ?? 101) - (b.correct_rate ?? 101)) : f;
  }, [qs, section, term, sort]);
  const shown = list.slice(0, limit);
  const clear = () => { setTerm(""); setSection(""); };
  const grouped = !term.trim() && sort === "order" && sections.length > 0;
  const runs = useMemo(() => {
    const out: { s: string | null; q: QSum[] }[] = [];
    for (const q of shown) { const l = out[out.length - 1]; if (l && l.s === q.section) l.q.push(q); else out.push({ s: q.section, q: [q] }); }
    return out;
  }, [shown]);

  return (
    <div className="flex flex-col gap-3" data-testid="resp-summary">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-80">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="bg-card pl-8" value={term} onChange={(e) => { setTerm(e.target.value); setLimit(PAGE); }} placeholder={`Tìm trong ${total} câu`} aria-label="Tìm câu hỏi" data-testid="resp-search" />
        </div>
        {sections.length >= 2 && (
          <Select value={section} onChange={(e) => { setSection(e.target.value); setLimit(PAGE); }} aria-label="Lọc theo phần" className="w-full sm:w-60" data-testid="resp-section">
            <option value="">Tất cả phần ({sections.length})</option>
            {sections.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        )}
        {quiz && (
          <Select value={sort} onChange={(e) => setSort(e.target.value as "order" | "wrong")} aria-label="Sắp xếp" className="w-full sm:w-44" data-testid="resp-sort">
            <option value="order">Theo thứ tự</option>
            <option value="wrong">Sai nhiều nhất</option>
          </Select>
        )}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground" data-testid="resp-count">{list.length === qs.length ? `${qs.length} câu` : `${list.length} / ${qs.length} câu`}</span>
      </div>

      {qs.length === 0 ? <p className="py-8 text-center text-xs text-muted-foreground">Form chưa có câu hỏi nào có số liệu tóm tắt. Xem từng câu ở tab Câu hỏi.</p>
        : list.length === 0 ? <FilteredEmptyState onClear={clear} title="Không có câu nào khớp" hint="Thử từ khác, hoặc bỏ lọc phần." /> : (
        <>
          {grouped ? runs.map((g, i) => (
            <div key={`${g.s ?? ""}-${i}`} className="flex flex-col">
              {g.s && (
                <div className="mb-3 mt-4 flex items-baseline gap-2 border-b border-border pb-2" data-testid="resp-section-head">
                  <h3 className="text-[16px] font-semibold [overflow-wrap:anywhere]">{g.s}</h3>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">Câu {g.q[0]!.index}{g.q.length > 1 ? `–${g.q[g.q.length - 1]!.index}` : ""}</span>
                </div>
              )}
              <div className={grid}>{tiles(g.q, quiz, false, onOpenQuestion)}</div>
            </div>
          )) : <div className={grid}>{tiles(shown, quiz, true, onOpenQuestion)}</div>}
          {list.length > shown.length && <div className="flex justify-center pt-2"><Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)} data-testid="resp-more">Tải thêm {PAGE} câu (còn {list.length - shown.length})</Button></div>}
        </>
      )}
    </div>
  );
}
