import { Link } from "@tanstack/react-router";
import { ArrowRight, Bot, Check, ChevronRight, Clock, Copy, Zap } from "lucide-react";
import { useState } from "react";
import { notify } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { SkillIcon } from "../aihub/skill-icon";

/** The structured blocks of an article (redesign 16/12). Each one is optional: an empty block is not drawn. Same shape as the server (knowledge/kind.ts). */
export interface KeyFact { value: string; label: string; sub: string }
export interface ArticleExample { title: string; intro: string; lines: { label: string; value: string }[]; result: { label: string; value: string } }
export interface FaqItem { q: string; a: string }
export interface ArticleBlocks { key_facts: KeyFact[]; facts_note: string; examples: ArticleExample[]; faq: FaqItem[]; ai_prompt: string }
export const NO_BLOCKS: ArticleBlocks = { key_facts: [], facts_note: "", examples: [], faq: [], ai_prompt: "" };
/** Content saved before the blocks existed has none of their fields. */
export const blocksOf = (c: Partial<ArticleBlocks> | null | undefined): ArticleBlocks => ({
  key_facts: c?.key_facts ?? [], facts_note: c?.facts_note ?? "", examples: c?.examples ?? [], faq: c?.faq ?? [], ai_prompt: c?.ai_prompt ?? "",
});
/** Limits, same as the server. */
export const LIMITS = { facts: 3, factValue: 12, factLabel: 60, factSub: 80, factsNote: 300, examples: 5, exampleLines: 8, faq: 10, aiPrompt: 200 };

/** Headings the blocks add to the table of contents, in reading order around the body. */
export const BLOCK_HEADS = { facts: "Nắm nhanh", examples: "Ví dụ tính từng bước", faq: "Câu hỏi thường gặp" } as const;
export const blockAnchor = { facts: "nam-nhanh", examples: "vi-du", faq: "hoi-dap" } as const;

/** "Nắm nhanh trong 30 giây": up to three figures, and one note under them. */
export function KeyFactsView({ facts, note }: { facts: KeyFact[]; note: string }) {
  if (!facts.length && !note) return null;
  return (
    <section id={blockAnchor.facts} aria-label={BLOCK_HEADS.facts} className="mt-6 scroll-mt-4 rounded-card border border-border-soft bg-card p-5 shadow-surface" data-testid="key-facts">
      <h2 data-toc={BLOCK_HEADS.facts} className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><Zap size={16} aria-hidden className="text-warn" />Nắm nhanh trong 30 giây</h2>
      {facts.length > 0 && (
        <div className={cn("mt-3 grid gap-3", facts.length === 1 ? "sm:grid-cols-1" : facts.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
          {facts.map((f, n) => (
            <div key={n} className="min-w-0 rounded-[12px] border border-border-soft px-4 py-3">
              <div className="text-2xl leading-8 font-semibold tracking-tight text-primary tabular-nums [overflow-wrap:anywhere]">{f.value}</div>
              <div className="mt-1 text-sm font-semibold [overflow-wrap:anywhere]">{f.label}</div>
              {f.sub && <div className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{f.sub}</div>}
            </div>
          ))}
        </div>
      )}
      {note && <p className="mt-3 flex items-start gap-2 rounded-[10px] bg-warn-bg px-3 py-2.5 text-sm leading-5 text-foreground [overflow-wrap:anywhere]"><Clock size={16} aria-hidden className="mt-0.5 shrink-0 text-warn" />{note}</p>}
    </section>
  );
}

function Calc({ e }: { e: ArticleExample }) {
  return (
    <div className="rounded-[12px] bg-workspace px-4 py-3 text-sm">
      {e.lines.map((l, n) => <div key={n} className="flex items-baseline justify-between gap-4 py-1"><span className="text-muted-foreground [overflow-wrap:anywhere]">{l.label}</span><span className="shrink-0 tabular-nums">{l.value}</span></div>)}
      {(e.result.label || e.result.value) && (
        <div className={cn("flex items-baseline justify-between gap-4", e.lines.length > 0 && "mt-1.5 border-t border-dashed border-border pt-2.5")}>
          <span className="font-semibold [overflow-wrap:anywhere]">{e.result.label}</span><span className="shrink-0 text-base font-semibold text-primary tabular-nums">{e.result.value}</span>
        </div>
      )}
    </div>
  );
}

/** "Ví dụ tính từng bước": the first two open, the rest folded. */
export function ExamplesView({ items }: { items: ArticleExample[] }) {
  if (!items.length) return null;
  return (
    <section id={blockAnchor.examples} aria-labelledby="vi-du-h" className="mt-9 scroll-mt-4" data-testid="examples">
      <h2 id="vi-du-h" data-toc={BLOCK_HEADS.examples} className="mb-3 text-xl leading-8 font-semibold">{BLOCK_HEADS.examples}</h2>
      <div className="flex flex-col gap-4">
        {items.map((e, n) => (
          <details key={n} open={n < 2} className="group rounded-card border border-border-soft bg-card">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]"><span className="font-semibold text-foreground group-open:text-xs group-open:text-primary">Ví dụ {n + 1} · {e.title}</span></span>
              <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
            </summary>
            <div className="px-5 pb-5">
              {e.intro && <p className="mb-3 text-base leading-6 [overflow-wrap:anywhere]">{e.intro}</p>}
              <Calc e={e} />
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

/** "Câu hỏi thường gặp": question and answer, the first one open. */
export function FaqView({ items }: { items: FaqItem[] }) {
  if (!items.length) return null;
  return (
    <section id={blockAnchor.faq} aria-labelledby="hoi-dap-h" className="mt-9 scroll-mt-4" data-testid="faq">
      <h2 id="hoi-dap-h" data-toc={BLOCK_HEADS.faq} className="mb-3 text-xl leading-8 font-semibold">{BLOCK_HEADS.faq}</h2>
      <div className="divide-y divide-border-soft rounded-card border border-border-soft bg-card">
        {items.map((f, n) => (
          <details key={n} open={n === 0} className="group">
            <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-5 py-3 text-base font-medium [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{f.q}</span>
              <ChevronRight size={16} aria-hidden className="shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
            </summary>
            <p className="px-5 pb-4 text-base leading-6 whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** "Hỏi AI của bạn": the question the author suggests, to copy into one's own AI (connected through Kết nối AI). The hub itself does not answer. */
export function AskAiCard({ prompt }: { prompt: string }) {
  const [done, setDone] = useState(false);
  if (!prompt) return null;
  const copy = () => {
    void navigator.clipboard?.writeText(prompt).then(() => { notify.ok("Đã sao chép câu hỏi"); setDone(true); setTimeout(() => setDone(false), 1500); }, () => notify.error("Không sao chép được, chọn và chép tay"));
  };
  return (
    <section className="rounded-card border border-ai-border bg-ai-bg p-4" data-testid="ask-ai">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ai"><Bot size={16} aria-hidden />Hỏi AI của bạn</h2>
      <p className="mt-1 text-sm leading-5 text-muted-foreground">Claude đọc được bài này qua <Link to="/tai-khoan/token" className="text-ai underline-offset-2 hover:underline">Kết nối AI</Link>. Thử hỏi:</p>
      <button type="button" onClick={copy} className="mt-2.5 flex w-full cursor-pointer items-start gap-2 rounded-[10px] bg-card px-3 py-2.5 text-left text-sm leading-5 shadow-surface hover:text-primary" aria-label={`Sao chép câu hỏi: ${prompt}`}>
        <span className="flex-1 [overflow-wrap:anywhere]">“{prompt}”</span>
        {done ? <Check size={16} aria-hidden className="mt-0.5 shrink-0 text-ok" /> : <Copy size={16} aria-hidden className="mt-0.5 shrink-0 text-muted-foreground" />}
      </button>
    </section>
  );
}

export interface UsedBySkill { id: string; name: string; display_name: string | null; icon: string | null }

/** "Skill dùng bài này": live skills that name this article as a source; one link to the first of them in the AI Hub. */
export function UsedBySkills({ items, plain }: { items: UsedBySkill[]; /** Inside another card: a top rule instead of a card of its own. */ plain?: boolean }) {
  if (!items.length) return null;
  return (
    <section className={cn("flex flex-col gap-2.5", plain ? "border-t border-border-soft pt-5" : "rounded-card bg-card p-4 shadow-surface")} data-testid="used-by-skills">
      <h2 className="text-xs font-semibold text-muted-foreground">Skill dùng bài này</h2>
      <ul className="flex flex-col gap-2">
        {items.map((s) => (
          <li key={s.id}>
            <Link to="/ai-hub/$id" params={{ id: s.id }} className="group flex items-center gap-3 rounded-[10px] py-1">
              <SkillIcon icon={s.icon} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium group-hover:text-primary">{s.display_name || s.name}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">{s.name}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Link to="/ai-hub/$id" params={{ id: items[0]!.id }} className="inline-flex min-h-8 items-center justify-center gap-1.5 rounded-[10px] bg-primary-soft px-3 text-sm font-medium text-primary hover:bg-primary-border" data-testid="used-by-open">Xem trong AI Hub<ArrowRight size={14} aria-hidden /></Link>
    </section>
  );
}
