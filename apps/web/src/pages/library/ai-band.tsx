import { Bot, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/form";
import { cn } from "@/lib/utils";

/** What the hub knows about a draft that an AI connection wrote (`ai` of skill.package.get): the fields it filled and where from. */
export interface AiInfo {
  fields: string[];
  source: { connection: string; at: string; files?: string[] } | null;
}

/** The small "AI" mark beside a field the AI filled in (it disappears when a person edits the field). Shared by the article editor and the skill send page. */
export function AiBadge({ className }: { className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-md bg-ai-bg px-1.5 py-px text-xs font-medium text-ai", className)} data-testid="ai-mark"><Sparkles size={12} aria-hidden />AI</span>;
}

/** How many sections are in each state; the band draws them as a bar and a line. */
export interface AiTally { ok: number; review: number; fix: number; empty: number }
const SEG = { ok: "bg-ok-dot", review: "bg-ai-dot", fix: "bg-warn-dot", empty: "bg-border" } as const;

/**
 * "Claude đã soạn sẵn bản nháp, cậu chỉ cần xem lại": the band at the top of the authoring pages, shown only when an AI connection wrote the draft.
 * The hub itself never calls a model; "Nhờ Claude soạn lại" only asks the page to open its dialog with a sentence to copy.
 */
export function AiBand({ description, tally, onRedo, redoTestid, countsTestid, label = "Bản nháp do Claude soạn" }: { description: ReactNode; tally: AiTally; onRedo: () => void; redoTestid: string; countsTestid?: string; label?: string }) {
  const parts = [
    tally.ok > 0 && `${tally.ok} phần ổn`,
    tally.review > 0 && `${tally.review} phần AI soạn cần xem`,
    tally.fix > 0 && `${tally.fix} phần nên sửa`,
    tally.empty > 0 && `${tally.empty} phần để trống`,
  ].filter(Boolean);
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-card border border-ai-border bg-ai-bg px-5 py-4" aria-label={label} data-testid="ai-band">
      <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-card text-ai shadow-surface"><Bot size={20} /></span>
      <div className="min-w-0 flex-1 basis-80">
        <h2 className="text-base font-semibold">Claude đã soạn sẵn bản nháp, cậu chỉ cần xem lại</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
        <div className="mt-3 flex h-1 gap-1 overflow-hidden rounded-full" role="img" aria-label={parts.join(", ")}>
          {(["ok", "review", "fix", "empty"] as const).filter((k) => tally[k] > 0).map((k) => <span key={k} className={SEG[k]} style={{ flexGrow: tally[k] }} />)}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground" data-testid={countsTestid}>{parts.join(" · ")}</p>
      </div>
      <Button variant="secondary" onClick={onRedo} data-testid={redoTestid}><Sparkles size={14} aria-hidden />Nhờ Claude soạn lại</Button>
    </section>
  );
}
