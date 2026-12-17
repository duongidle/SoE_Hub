import type { Flow, FlowNode } from "@soe/shared";
import { ChevronUp, Sparkles } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { Catalog } from "./api";
import { conditionSegs, describeNode, Describe, plain, type Lookups, type Seg } from "./describe";
import { HANDLE_LABEL, kidsOf, NO_HANDLE, slotsOf, triggerOf } from "./model";

const t = (s: string): Seg => ({ k: "t", s });
const v = (s: string): Seg => ({ k: "v", s });
/** A sentence's first letter in lower case (it follows "thì", ", rồi" or "Nếu không,"). */
const lower = (segs: Seg[]): Seg[] => segs.map((s, i) => (i === 0 && s.k === "t" ? { ...s, s: s.s.charAt(0).toLowerCase() + s.s.slice(1) } : s));
const lowerAny = (segs: Seg[]): Seg[] => segs.map((s, i) => (i === 0 && s.k !== "chip" ? { ...s, s: s.s.charAt(0).toLowerCase() + s.s.slice(1) } : s));
const isCondition = (n: FlowNode) => n.type === "logic.condition";

/**
 * What the flow does, as one short paragraph: the trigger's sentence, then the steps joined with ", rồi"; a condition reads "nếu … thì …. Nếu không, …".
 * A ladder of conditions (each "Nếu không" leading to another condition: the date-offset reminders) is folded into one sentence ("Xét lần lượt 3 điều kiện: …"),
 * and branches that do the same thing are said once. Sentences come from `describeNode` (brief), the one place that turns a step into Vietnamese, so the story
 * changes as the cards change (no model writes it).
 */
export function storyBrief(flow: Flow, catalog: Catalog | undefined, lk: Lookups): Seg[] {
  return tidy(build(flow, catalog, lk));
}

/** A sentence that ends in a part not filled in ("…") takes no full stop after it: "gửi thông báo cho …", not "….". */
function tidy(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const s of segs) {
    const prev = out[out.length - 1];
    if (s.k === "t" && s.s.startsWith(".") && prev && prev.s.endsWith("…")) {
      const rest = s.s.slice(1);
      if (rest) out.push({ ...s, s: rest });
    } else out.push(s);
  }
  return out;
}

function build(flow: Flow, catalog: Catalog | undefined, lk: Lookups): Seg[] {
  const trig = triggerOf(flow);
  if (!trig) return [];
  const kids = kidsOf(flow);
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const sent = (n: FlowNode) => describeNode(n, flow, lk, { brief: true });
  const chain = (id: string): Seg[] => {
    const n = byId.get(id);
    if (!n || seen.has(id)) return [];
    seen.add(id);
    const slots = slotsOf(catalog, n.type);
    const mine = kids.get(id);
    if (slots.length === 1 && slots[0] === NO_HANDLE) {
      const next = mine?.get(NO_HANDLE);
      const rest = next ? chain(next) : [];
      return rest.length ? [...sent(n), t(", rồi "), ...lower(rest)] : sent(n);
    }
    if (isCondition(n)) return condition(n);
    const parts = slots.flatMap((s) => {
      const c = mine?.get(s);
      const body = c ? chain(c) : [];
      return body.length ? [t(`. ${HANDLE_LABEL[s] ?? "Nhánh"}: `), ...body] : [];
    });
    return [...sent(n), ...parts];
  };
  const condition = (first: FlowNode): Seg[] => {
    const rungs: { cond: Seg[]; yes: string | undefined }[] = [];
    let cur: FlowNode = first;
    let otherwise: string | undefined;
    for (;;) {
      seen.add(cur.id);
      const m = kids.get(cur.id);
      rungs.push({ cond: conditionSegs((cur.config as { condition?: unknown }).condition, flow, lk, true, true), yes: m?.get("true") });
      const no = m?.get("false");
      const nn = no ? byId.get(no) : undefined;
      if (nn && isCondition(nn) && !seen.has(nn.id)) cur = nn;
      else { otherwise = no; break; }
    }
    const no = otherwise ? chain(otherwise) : [];
    const tail = no.length ? [t(". Nếu không"), ...(rungs.length > 1 ? [t(" điều kiện nào đúng")] : []), t(", "), ...lower(no)] : [];
    if (rungs.length === 1) {
      const yes = rungs[0]!.yes ? chain(rungs[0]!.yes) : [];
      return [t("Nếu "), ...lowerAny(rungs[0]!.cond), t(" thì "), ...(yes.length ? lower(yes) : [t("không làm gì")]), ...tail];
    }
    const groups = new Map<string, { segs: Seg[]; n: number }>();
    for (const r of rungs) {
      const segs = r.yes ? chain(r.yes) : [];
      if (!segs.length) continue;
      const g = groups.get(plain(segs));
      if (g) g.n++; else groups.set(plain(segs), { segs, n: 1 });
    }
    const all = [...groups.values()];
    if (all.length === 1) return [t("Nếu một trong "), v(String(rungs.length)), t(" điều kiện đúng thì "), ...lower(all[0]!.segs), ...tail];
    return [t("Xét lần lượt "), v(String(rungs.length)), t(" điều kiện: "), ...all.flatMap((g, i) => [...(i ? [t("; ")] : []), ...lower(g.segs), ...(g.n > 1 ? [t(` (${g.n} nhánh)`)] : [])]), ...tail];
  };
  seen.add(trig.id);
  const first = kids.get(trig.id)?.get(NO_HANDLE);
  const body = first ? chain(first) : [];
  return [...sent(trig), ...(body.length ? [t(": "), ...lower(body)] : []), t(".")];
}

/**
 * "Tóm tắt": a card of fixed width over the canvas (the canvas keeps its picture to the right of it): the story as one paragraph of at most six lines
 * ("Xem thêm" opens the rest), a line, and the state under it: the failing runs (with "Xem").
 */
export const STORY_W = 260;
const SHOWN_KEY = "soe.automation.story";
/** Whether the card is open: collapsed to a small pill by default, remembered per browser like the folded branches. */
function useShown(): [boolean, (v: boolean) => void] {
  const [shown, setShown] = useState(() => { try { return localStorage.getItem(SHOWN_KEY) === "1"; } catch { return false; } });
  return [shown, (v) => { setShown(v); try { localStorage.setItem(SHOWN_KEY, v ? "1" : "0"); } catch { /* the choice is only not remembered */ } }];
}
export function StoryCard({ flow, catalog, lk, failStreak, onSeeRuns }: { flow: Flow; catalog: Catalog | undefined; lk: Lookups; failStreak: number; onSeeRuns: () => void }) {
  const segs = storyBrief(flow, catalog, lk);
  const text = plain(segs);
  const ref = useRef<HTMLParagraphElement>(null);
  const [shown, setShown] = useShown();
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !open) setClipped(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);
  if (segs.length === 0) return null;
  if (!shown) {
    return (
      <button type="button" onClick={() => setShown(true)} aria-expanded={false} className="absolute left-4 top-4 z-10 inline-flex h-9 items-center gap-1.5 rounded-full bg-card px-3 text-sm font-medium text-foreground shadow-surface hover:bg-muted" data-testid="flow-story-open">
        <Sparkles size={15} aria-hidden className="text-primary" /> Tóm tắt
        {failStreak > 0 && <span aria-hidden className="size-1.5 rounded-full bg-bad-dot" />}
      </button>
    );
  }
  return (
    <section className="absolute left-4 top-4 z-10 flex max-h-[calc(100%-32px)] flex-col overflow-y-auto rounded-card bg-card p-4 shadow-surface" style={{ width: STORY_W }} aria-label="Tóm tắt" data-testid="flow-story">
      <div className="flex items-center gap-1.5"><h2 className="flex flex-1 items-center gap-1.5 text-sm font-medium text-foreground"><Sparkles size={16} aria-hidden className="text-primary" /> Tóm tắt</h2><button type="button" onClick={() => setShown(false)} aria-label="Thu gọn Tóm tắt" className="inline-flex size-6 items-center justify-center rounded-md text-faint hover:bg-muted hover:text-foreground" data-testid="flow-story-close"><ChevronUp size={15} aria-hidden /></button></div>
      <p ref={ref} className={open ? "mt-2 text-sm leading-5 text-muted-foreground" : "mt-2 line-clamp-6 text-sm leading-5 text-muted-foreground"} data-testid="flow-story-text"><Describe segs={segs} /></p>
      {(clipped || open) && <button type="button" onClick={() => setOpen((x) => !x)} className="mt-1 self-start text-xs font-medium text-primary hover:underline" data-testid="flow-story-more" aria-expanded={open}>{open ? "Thu gọn" : "Xem thêm"}</button>}
      {failStreak > 0 && (
        <div className="mt-3 flex items-center gap-1.5 border-t border-border-soft pt-3 text-xs">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-bad-dot" /><span className="text-bad" data-testid="flow-story-fails">{failStreak} lượt gần nhất bị lỗi</span><button type="button" onClick={onSeeRuns} className="ml-auto font-medium text-primary hover:underline" data-testid="flow-story-see">Xem</button>
        </div>
      )}
    </section>
  );
}
