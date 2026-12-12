// Responses, tab "Tóm tắt": every question as a card that folds (bars of the options, a ring, numbers or the latest texts).
import { Check, ChevronDown, ChevronUp, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, Input, Select } from "@/components/ui/form";
import { FilteredEmptyState } from "@/components/ui/states";
import { cn } from "@/lib/utils";
import { codeOf, fmtNum, optLetter, OptionBar, rateTone, Ring, smallBtn, topOption, type QSum, type Summary } from "./responses-parts";

const PAGE = 25;
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");

/** "15", "Q15", "câu 15" match the question number; any text matches the question or one of its options. */
function matches(q: QSum, term: string): boolean {
  const t = fold(term.trim());
  if (!t) return true;
  const m = /^(?:q|cau)?\s*0*(\d+)$/.exec(t);
  if (m && Number(m[1]) === q.index) return true;
  return fold(q.label).includes(t) || !!q.options?.some((o) => fold(o.label).includes(t));
}

function ChipRate({ q, quiz }: { q: QSum; quiz: boolean }) {
  if (quiz) return q.correct_rate == null ? null : <span className={cn("num inline-flex shrink-0 items-center gap-1 text-xs font-semibold", rateTone(q.correct_rate))}>{q.correct_rate >= 80 && <Check size={13} aria-hidden />}{fmtNum(q.correct_rate)}% đúng</span>;
  const top = topOption(q);
  return top ? <span className="max-w-[40%] shrink-0 truncate rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">{fmtNum(top.percent)}% {top.label}</span> : null;
}

function Body({ q, quiz, onOpen }: { q: QSum; quiz: boolean; onOpen: () => void }) {
  const top = topOption(q);
  const ring = q.options && (quiz ? (q.correct_rate == null ? null : { p: q.correct_rate, tone: rateTone(q.correct_rate), label: "đúng" }) : top ? { p: top.percent, tone: "text-primary", label: top.label } : null);
  return (
    <div className="flex flex-col gap-5 border-t border-border px-4 py-4 sm:flex-row sm:items-start sm:px-5">
      <div className="min-w-0 flex-1">
        {q.options && (q.options.length === 0 ? <p className="text-xs text-muted-foreground">Chưa có lựa chọn nào được chọn.</p> : (
          <div className="flex flex-col gap-3">{q.options.map((o, i) => <OptionBar key={o.label} label={o.label} count={o.count} percent={o.percent} correct={quiz && o.correct} dim={o.count === 0} prefix={<span className="mt-px w-4 shrink-0 text-xs text-muted-foreground">{optLetter(i)}</span>} />)}</div>
        ))}
        {q.number && (
          <div className="grid grid-cols-3 gap-3 text-center">
            {([["Trung bình", q.number.avg], ["Nhỏ nhất", q.number.min], ["Lớn nhất", q.number.max]] as const).map(([l, v]) => <div key={l} className="rounded-xl bg-muted/50 p-3"><div className="text-xs text-muted-foreground">{l}</div><div className="text-lg font-semibold tabular-nums">{fmtNum(v)}</div></div>)}
          </div>
        )}
        {q.latest && (q.latest.length === 0 ? <p className="text-xs text-muted-foreground">Chưa có câu trả lời.</p> : (
          <>
            <ul className="flex flex-col gap-1.5">{q.latest.map((t, i) => <li key={i} className="rounded-lg bg-muted/50 px-3 py-2 text-[13px] [overflow-wrap:anywhere]">{t}</li>)}</ul>
            <button type="button" onClick={onOpen} className="mt-2 text-xs font-medium text-primary hover:underline">Xem tất cả</button>
          </>
        ))}
              </div>
      {ring && <div className="flex justify-center sm:justify-end"><Ring percent={ring.p} tone={ring.tone} label={ring.label} /></div>}
    </div>
  );
}

export function SummaryTab({ sum, onOpenQuestion }: { sum: Summary; onOpenQuestion: (index: number) => void }) {
  const quiz = !!sum.quiz;
  const qs = sum.questions;
  const total = sum.question_count || qs.length;
  const [term, setTerm] = useState("");
  const [section, setSection] = useState("");
  const [sort, setSort] = useState<"order" | "wrong">("order");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [limit, setLimit] = useState(PAGE);
  const sections = useMemo(() => [...new Set(qs.map((q) => q.section).filter((s): s is string => !!s))], [qs]);
  const list = useMemo(() => {
    const f = qs.filter((q) => (!section || q.section === section) && matches(q, term));
    return sort === "wrong" ? [...f].sort((a, b) => (a.correct_rate ?? 101) - (b.correct_rate ?? 101)) : f;
  }, [qs, section, term, sort]);
  const isOpen = (q: QSum) => open[q.question_id] ?? (total <= 10 || q.index <= 4);
  const shown = list.slice(0, limit);
  const allOpen = list.length > 0 && list.every(isOpen);
  const toggleAll = () => setOpen(Object.fromEntries(list.map((q) => [q.question_id, !allOpen])));
  const clear = () => { setTerm(""); setSection(""); };
  return (
    <div className="flex flex-col gap-3" data-testid="resp-summary">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 sm:max-w-sm">
          <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" value={term} onChange={(e) => { setTerm(e.target.value); setLimit(PAGE); }} placeholder={`Tìm trong ${total} câu`} aria-label="Tìm câu hỏi" data-testid="resp-search" />
        </div>
        {sections.length >= 2 && (
          <Select value={section} onChange={(e) => { setSection(e.target.value); setLimit(PAGE); }} aria-label="Lọc theo phần" className="w-full sm:w-56" data-testid="resp-section">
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
        <Button variant="secondary" onClick={toggleAll} disabled={!list.length} data-testid="resp-toggle-all">{allOpen ? "Thu gọn tất cả" : "Mở rộng tất cả"}</Button>
      </div>

      {list.length === 0 ? <FilteredEmptyState onClear={clear} /> : (
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          {shown.map((q) => {
            const bare = !q.options && !q.number && !q.latest;
            const o = isOpen(q) && !bare;
            return (
              <section key={q.question_id} className="rounded-card border border-border bg-card" data-testid="question-summary">
                <div className="flex items-start gap-3 px-4 py-3 sm:px-5">
                  <button type="button" className="flex min-w-0 flex-1 items-start gap-3 text-left" aria-expanded={o} onClick={() => setOpen((s) => ({ ...s, [q.question_id]: !o }))}>
                    <span className="num mt-0.5 shrink-0 whitespace-nowrap text-xs text-muted-foreground" title={codeOf(q.index, total)}>Câu {q.index}</span>
                    <span className="min-w-0 flex-1">
                      {(o || bare) && <span className="mb-0.5 block text-xs text-muted-foreground">{q.section ? `${q.section} · ` : ""}<span className="tabular-nums">{q.answered} trả lời</span></span>}
                      <span className={cn("block text-sm font-medium [overflow-wrap:anywhere]", !o && !bare && "truncate")}>{q.label}</span>
                    </span>
                  </button>
                  {!o && !bare && <ChipRate q={q} quiz={quiz} />}
                  {(o || bare) && <button type="button" className={smallBtn} onClick={() => onOpenQuestion(q.index)}>Xem chi tiết</button>}
                  {!bare && (<button type="button" className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted" aria-label={o ? "Thu gọn câu" : "Mở câu"} onClick={() => setOpen((s) => ({ ...s, [q.question_id]: !o }))}>{o ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>)}
                </div>
                {o && <Body q={q} quiz={quiz} onOpen={() => onOpenQuestion(q.index)} />}
              </section>
            );
          })}
          {list.length > shown.length && <div className="flex justify-center xl:col-span-2"><Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)} data-testid="resp-more">Tải thêm {PAGE} câu (còn {list.length - shown.length})</Button></div>}
        </div>
      )}
    </div>
  );
}
