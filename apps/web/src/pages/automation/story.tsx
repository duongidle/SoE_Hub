import type { Flow } from "@soe/shared";
import { BookOpenText, ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { Catalog } from "./api";
import { describeNode, Describe, type Lookups, type Seg } from "./describe";
import { HANDLE_LABEL, kidsOf, NO_HANDLE, slotsOf, triggerOf } from "./model";

/** One line of the story: a step's sentence, or the heading of a branch ("Nếu đúng", "Với mỗi phần tử"); `depth` indents it under the step it belongs to. */
export type StoryLine = { key: string; depth: number; node: string | null; branch: string | null; segs: Seg[] };

/**
 * What the flow does, as lines a person reads top to bottom: the trigger's sentence, then each step's sentence in order; a step with
 * branches puts each branch on its own line, with its steps indented under it. Sentences come from `describeNode`, the one place that
 * turns a step into Vietnamese, so the story changes as the cards change (no model writes it).
 */
export function storyOf(flow: Flow, catalog: Catalog | undefined, lk: Lookups): StoryLine[] {
  const trig = triggerOf(flow);
  if (!trig) return [];
  const kids = kidsOf(flow);
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const out: StoryLine[] = [];
  const seen = new Set<string>();
  const walk = (id: string, depth: number) => {
    const n = byId.get(id);
    if (!n || seen.has(id)) return;
    seen.add(id);
    out.push({ key: id, depth, node: id, branch: null, segs: describeNode(n, flow, lk) });
    const slots = slotsOf(catalog, n.type);
    const mine = kids.get(id);
    if (slots.length === 1 && slots[0] === NO_HANDLE) {
      const next = mine?.get(NO_HANDLE);
      if (next) walk(next, depth);
      return;
    }
    for (const s of slots) {
      const child = mine?.get(s);
      out.push({ key: `${id}:${s}`, depth: depth + 1, node: null, branch: HANDLE_LABEL[s] ?? "Nhánh", segs: child ? [] : [{ k: "t", s: "không làm gì" }] });
      if (child) walk(child, depth + 2);
    }
  };
  walk(trig.id, 0);
  return out;
}

/** "Luồng này làm gì": the story of the flow on a card over the canvas; a line opens its step. Folds to one row so it never hides the cards. */
/** `roomy` is false while a side panel takes part of the canvas: the card then starts folded, so it does not cover the first step. A press decides from then on. */
export function StoryCard({ flow, catalog, lk, selected, onOpen, roomy = true }: { flow: Flow; catalog: Catalog | undefined; lk: Lookups; selected: string | null; onOpen: (id: string) => void; roomy?: boolean }) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? roomy;
  const setOpen = (f: (v: boolean) => boolean) => setChosen(f(open));
  const lines = storyOf(flow, catalog, lk);
  if (lines.length === 0) return null;
  return (
    <section className="absolute left-3 top-3 z-10 flex max-h-[calc(100%-24px)] w-[340px] max-w-[calc(100%-24px)] flex-col rounded-card bg-card shadow-surface" aria-label="Luồng này làm gì" data-testid="flow-story">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left" data-testid="flow-story-toggle">
        <BookOpenText size={16} aria-hidden className="shrink-0 text-primary" />
        <span className="flex-1 text-[13px] font-semibold">Luồng này làm gì</span>
        {open ? <ChevronUp size={16} aria-hidden className="text-muted-foreground" /> : <ChevronDown size={16} aria-hidden className="text-muted-foreground" />}
      </button>
      {open && (
        <ol className="flex min-h-0 flex-col gap-0.5 overflow-y-auto border-t border-border-soft px-2 py-2 text-[13px] leading-5" data-testid="flow-story-lines">
          {lines.map((l) => (
            <li key={l.key} style={{ paddingLeft: l.depth * 16 }} data-depth={l.depth}>
              {l.node ? (
                <button type="button" onClick={() => onOpen(l.node!)} className={cn("w-full rounded-md px-1.5 py-1 text-left text-muted-foreground hover:bg-primary-soft/60", selected === l.node && "bg-primary-soft/60")} data-testid="flow-story-line">
                  <Describe segs={l.segs} />
                </button>
              ) : (
                <span className="block px-1.5 py-1 text-xs font-semibold text-foreground" data-testid="flow-story-branch">{l.branch}{l.segs.length > 0 && <span className="font-normal text-muted-foreground">: <Describe segs={l.segs} /></span>}</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
