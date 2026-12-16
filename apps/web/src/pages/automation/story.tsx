import type { Flow } from "@soe/shared";
import { FlaskConical, Sparkles } from "lucide-react";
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

/** A sentence's first letter in lower case (it follows "Nếu đúng:" or ", rồi"). */
const lower = (segs: Seg[]): Seg[] => segs.map((s, i) => (i === 0 && s.k === "t" ? { ...s, s: s.s.charAt(0).toLowerCase() + s.s.slice(1) } : s));

/** The lines as one short paragraph: the trigger's sentence, then the steps joined with ", rồi", each branch as "Nếu đúng: …". Same sentences as `storyOf`. */
export function storyParagraph(lines: StoryLine[]): Seg[] {
  const out: Seg[] = [];
  let open = false;
  let afterHeading = false;
  const end = () => { if (open) { out.push({ k: "t", s: ". " }); open = false; } };
  lines.forEach((l, i) => {
    if (l.node && i === 0) { out.push(...l.segs, { k: "t", s: ". " }); return; }
    if (!l.node) {
      end();
      out.push({ k: "t", s: `${l.branch}: ` });
      if (l.segs.length) out.push(...l.segs, { k: "t", s: ". " });
      else afterHeading = true;
      return;
    }
    if (open) out.push({ k: "t", s: ", rồi " }, ...lower(l.segs));
    else out.push(...(afterHeading ? lower(l.segs) : l.segs));
    afterHeading = false;
    open = true;
  });
  end();
  const last = out[out.length - 1];
  if (last?.k === "t") out[out.length - 1] = { k: "t", s: last.s.trimEnd() };
  return out;
}

/**
 * "Luồng này làm gì": a small card over the canvas with the story as one paragraph, a line, and the state under it: the failing runs (with "Xem") or, during a
 * trial run, "Đang xem kết quả chạy thử".
 */
export function StoryCard({ flow, catalog, lk, failStreak, trialing, onSeeRuns }: { flow: Flow; catalog: Catalog | undefined; lk: Lookups; failStreak: number; trialing: boolean; onSeeRuns: () => void }) {
  const lines = storyOf(flow, catalog, lk);
  if (lines.length === 0) return null;
  return (
    <section className="absolute left-4 top-4 z-10 flex max-h-[calc(100%-32px)] w-[260px] max-w-[calc(100%-32px)] flex-col overflow-y-auto rounded-card bg-card p-4 shadow-surface" aria-label="Luồng này làm gì" data-testid="flow-story">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold text-foreground"><Sparkles size={16} aria-hidden className="text-primary" /> Luồng này làm gì</h2>
      <p className="mt-2 text-xs leading-5 text-muted-foreground" data-testid="flow-story-text"><Describe segs={storyParagraph(lines)} /></p>
      {(trialing || failStreak > 0) && (
        <div className="mt-3 flex items-center gap-1.5 border-t border-border-soft pt-3 text-xs">
          {trialing ? (
            <><FlaskConical size={16} aria-hidden className="shrink-0 text-primary" /><span className="text-muted-foreground" data-testid="flow-story-trial">Đang xem kết quả chạy thử</span></>
          ) : (
            <><span aria-hidden className="size-1.5 shrink-0 rounded-full bg-bad-dot" /><span className="text-bad" data-testid="flow-story-fails">{failStreak} lượt gần nhất bị lỗi</span><button type="button" onClick={onSeeRuns} className="ml-auto font-medium text-primary hover:underline" data-testid="flow-story-see">Xem</button></>
          )}
        </div>
      )}
    </section>
  );
}
