import { formulaNodeIds } from "@soe/formula";
import type { EdgeHandle, Flow, FlowEdge, FlowNode, NodeType } from "@soe/shared";
import { configReferences, isTriggerType } from "@soe/shared";
import type { Catalog, CatalogNode, FlowIssue } from "./api";

/** The pure part of the builder: the flow is a tree (one trigger, a node has one next step or one per branch). Every edit returns a new flow. */
export const NO_HANDLE = "";
export const key = (h: EdgeHandle | null | undefined): string => h ?? NO_HANDLE;
export const handleOf = (k: string): EdgeHandle | null => (k === NO_HANDLE ? null : (k as EdgeHandle));
export const HANDLE_LABEL: Record<string, string> = { true: "Nếu đúng", false: "Nếu không", body: "Với mỗi phần tử", done: "Sau khi lặp xong" };

export type Kids = Map<string, Map<string, string>>;
/** parent id -> branch key -> child id. */
export function kidsOf(flow: Flow): Kids {
  const m: Kids = new Map();
  for (const e of flow.edges) {
    const slot = m.get(e.source) ?? new Map<string, string>();
    slot.set(key(e.handle), e.target);
    m.set(e.source, slot);
  }
  return m;
}
/** The number each step shows (the trigger has none), in the order the canvas places them: one place, so "Dừng ở bước 3" and the card agree. */
export function stepNumbers(flow: Flow, cat: Catalog | undefined): Map<string, number> {
  const m = new Map<string, number>();
  let n = 0;
  for (const p of layoutFlow(flow, cat).placed) if (p.kind === "step") m.set(p.id, n++);
  return m;
}
export const nodeMap = (flow: Flow): Map<string, FlowNode> => new Map(flow.nodes.map((n) => [n.id, n]));
export const triggerOf = (flow: Flow): FlowNode | undefined => flow.nodes.find((n) => isTriggerType(n.type));

/** The branch keys a node has: its handles, or the single plain slot. */
export const slotsOf = (cat: Catalog | undefined, type: NodeType): string[] => {
  const h = cat?.nodes.find((n) => n.type === type)?.handles ?? [];
  return h.length ? [...h] : [NO_HANDLE];
};
export const defOf = (cat: Catalog | undefined, type: string): CatalogNode | undefined => cat?.nodes.find((n) => n.type === type);

/** The parent of a node and the branch it hangs on. */
export function parentOf(flow: Flow, id: string): { parent: string; slot: string } | null {
  const e = flow.edges.find((x) => x.target === id);
  return e ? { parent: e.source, slot: key(e.handle) } : null;
}

/** Ids above a node (nearest first): what its variables may point at. */
export function ancestorsOf(flow: Flow, id: string): string[] {
  const out: string[] = [];
  let cur = parentOf(flow, id);
  while (cur) {
    out.push(cur.parent);
    cur = parentOf(flow, cur.parent);
  }
  return out;
}

/** The node and everything under it. */
export function subtreeOf(flow: Flow, id: string): Set<string> {
  const kids = kidsOf(flow);
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    for (const c of kids.get(cur)?.values() ?? []) stack.push(c);
  }
  return out;
}

export function newNodeId(flow: Flow, hint = "n"): string {
  const used = new Set(flow.nodes.map((n) => n.id));
  for (let i = flow.nodes.length + 1; i < 10_000; i++) if (!used.has(`${hint}${i}`)) return `${hint}${i}`;
  return `${hint}${Date.now().toString(36)}`;
}

const setEdge = (edges: FlowEdge[], source: string, slot: string, target: string | null): FlowEdge[] => {
  const rest = edges.filter((e) => !(e.source === source && key(e.handle) === slot));
  return target ? [...rest, { source, target, handle: handleOf(slot) }] : rest;
};
const withoutNodes = (flow: Flow, ids: Set<string>): Flow => ({ nodes: flow.nodes.filter((n) => !ids.has(n.id)), edges: flow.edges.filter((e) => !ids.has(e.source) && !ids.has(e.target)) });

/** The first slot of a node: where a step pushed down by an insert is hung again. */
const firstSlot = (cat: Catalog | undefined, type: NodeType): string => slotsOf(cat, type)[0]!;

/** Inserts a node into the slot of a parent: whatever hung there moves under the new node (its first branch). */
export function insertAt(flow: Flow, cat: Catalog | undefined, parent: string, slot: string, node: FlowNode): Flow {
  const old = kidsOf(flow).get(parent)?.get(slot) ?? null;
  let edges = setEdge(flow.edges, parent, slot, node.id);
  if (old) edges = setEdge(edges, node.id, firstSlot(cat, node.type), old);
  return { nodes: [...flow.nodes, node], edges };
}

/** A fresh flow with one trigger. */
export const flowWithTrigger = (node: FlowNode): Flow => ({ nodes: [node], edges: [] });

/** Removes one plain step (its next step takes its place), or a node with its branches when `branches` is true. */
export function removeNode(flow: Flow, id: string, branches: boolean): Flow {
  const up = parentOf(flow, id);
  if (branches) {
    const gone = subtreeOf(flow, id);
    return withoutNodes(flow, gone);
  }
  const kids = kidsOf(flow).get(id);
  const next = kids?.size === 1 ? [...kids.values()][0]! : null;
  const rest = withoutNodes(flow, new Set([id]));
  if (!up) return rest;
  return { nodes: rest.nodes, edges: setEdge(rest.edges, up.parent, up.slot, next) };
}
export const hasBranches = (flow: Flow, id: string): boolean => (kidsOf(flow).get(id)?.size ?? 0) > 1;

/** Changes the type of a node: the config starts empty; branches that no longer exist are cut with what hung under them. */
export function changeType(flow: Flow, cat: Catalog | undefined, id: string, type: NodeType, config: Record<string, unknown> = {}): Flow {
  const slots = new Set(slotsOf(cat, type));
  const kids = kidsOf(flow).get(id) ?? new Map<string, string>();
  let next: Flow = { nodes: flow.nodes.map((n) => (n.id === id ? { ...n, type, config, on_error: undefined } : n)), edges: flow.edges };
  const first = [...slots][0]!;
  const lone = kids.size === 1 && !slots.has([...kids.keys()][0]!) ? [...kids.entries()][0]! : null;
  for (const [slot, child] of kids) {
    if (slots.has(slot)) continue;
    if (lone && lone[1] === child) {
      next = { ...next, edges: setEdge(next.edges, id, slot, null) };
      next = { ...next, edges: setEdge(next.edges, id, first, child) };
    } else next = withoutNodes({ ...next, edges: setEdge(next.edges, id, slot, null) }, subtreeOf(flow, child));
  }
  return next;
}

export const patchNode = (flow: Flow, id: string, patch: Partial<FlowNode>): Flow => ({ ...flow, nodes: flow.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });

/** A copy of a node with a new id (the config is copied as it is; the node is alone, without branches). */
export const cloneNode = (flow: Flow, id: string): FlowNode | null => {
  const n = flow.nodes.find((x) => x.id === id);
  return n ? { ...n, id: newNodeId(flow), config: structuredClone(n.config), ...(n.on_error ? { on_error: { ...n.on_error } } : {}) } : null;
};

// ---- moving a step by hand: the tree changes, the picture is laid out again ----------------------------------------------------------------

/** A place a step can hang: under `parent`, on its branch `slot` (the key of the branch, "" for the single one). `id` is the id of the link drawn there. */
export interface Slot {
  parent: string;
  slot: string;
}
export const slotId = (s: Slot): string => `${s.parent}:${s.slot}`;
export type MoveResult = { ok: true; flow: Flow } | { ok: false; reason: string };
export interface SlotState extends Slot {
  id: string;
  ok: boolean;
  /** Why the step cannot go here (shown as a tooltip). */
  reason?: string;
}

/** Variable and formula references of a step config: the same walker as the publish check on the server. */
const refsOf = (n: FlowNode) => configReferences(n.config, (source) => ({ ids: formulaNodeIds(source) })).filter((r) => r.nodeId && r.nodeId !== n.id);

/** The first sentence that says a move would cut a reference that works now ("A uses the data of B, so B must stay above A"); null when none is cut. */
function brokenReference(before: Flow, after: Flow, name: (id: string) => string): string | null {
  const byId = nodeMap(after);
  for (const n of after.nodes) {
    for (const r of refsOf(n)) {
      if (!byId.has(r.nodeId)) continue;
      if (ancestorsOf(before, n.id).includes(r.nodeId) && !ancestorsOf(after, n.id).includes(r.nodeId)) return `"${name(n.id)}" dùng dữ liệu của "${name(r.nodeId)}", nên bước đó phải đứng trước.`;
    }
  }
  return null;
}

/**
 * Moves a step to another slot. A plain step goes alone (the step under it takes its place); a step with branches (condition, loop) goes with everything under it.
 * What hung on the target slot moves under the moved step (a plain step: its next; a step with branches: its last free branch). The trigger never moves.
 * Refuses a slot inside the moved branches, a place that is where the step already is, and a place that would put a step above one whose data it uses.
 */
export function moveNode(flow: Flow, cat: Catalog | undefined, id: string, to: Slot, name: (id: string) => string = (x) => x): MoveResult {
  const byId = nodeMap(flow);
  const node = byId.get(id);
  const target = byId.get(to.parent);
  if (!node || !target) return { ok: false, reason: "Không tìm thấy bước." };
  if (isTriggerType(node.type)) return { ok: false, reason: "Bước khởi chạy luôn ở đầu luồng." };
  if (!slotsOf(cat, target.type).includes(to.slot)) return { ok: false, reason: "Bước này không có nhánh đó." };
  const slots = slotsOf(cat, node.type);
  const branching = slots.length > 1;
  const up = parentOf(flow, id);
  if (!up) return { ok: false, reason: "Bước này chưa nối vào luồng." };
  if (branching && subtreeOf(flow, id).has(to.parent)) return { ok: false, reason: "Không thả được vào các nhánh của chính bước này." };
  if (to.parent === id || (to.parent === up.parent && to.slot === up.slot)) return { ok: false, reason: "Bước đang ở đúng chỗ này." };

  const own = kidsOf(flow).get(id);
  let edges = flow.edges.filter((e) => e.target !== id && (branching || e.source !== id));
  if (!branching) {
    const next = own?.size === 1 ? [...own.values()][0]! : null;
    if (next) edges = setEdge(edges, up.parent, up.slot, next);
  }
  const old = kidsOf({ nodes: flow.nodes, edges }).get(to.parent)?.get(to.slot) ?? null;
  edges = setEdge(edges, to.parent, to.slot, id);
  if (old) {
    const taken = kidsOf({ nodes: flow.nodes, edges }).get(id);
    const free = branching ? [...slots].reverse().find((s) => !taken?.has(s)) : slots[0];
    if (free === undefined) return { ok: false, reason: "Bước này đã đủ nhánh, không còn chỗ nối bước phía sau." };
    edges = setEdge(edges, id, free, old);
  }
  const next: Flow = { nodes: flow.nodes, edges };
  const broken = brokenReference(flow, next, name);
  return broken ? { ok: false, reason: broken } : { ok: true, flow: next };
}

/** Every place a step can hang in the flow: one per branch of every step (the links drawn on the canvas). */
export const allSlots = (flow: Flow, cat: Catalog | undefined): Slot[] => flow.nodes.flatMap((n) => slotsOf(cat, n.type).map((slot) => ({ parent: n.id, slot })));

/** Every slot of the flow with whether the step can be dropped there (and why not): what the canvas lights up while a step is dragged. */
export function validSlots(flow: Flow, cat: Catalog | undefined, id: string, name?: (id: string) => string): SlotState[] {
  return allSlots(flow, cat).map((s) => {
    const r = moveNode(flow, cat, id, s, name);
    return { ...s, id: slotId(s), ok: r.ok, ...(r.ok ? {} : { reason: r.reason }) };
  });
}

/** A new step from the tray dropped on a slot: the same insert as the "+" button. */
export function insertFromPalette(flow: Flow, cat: Catalog | undefined, type: NodeType, to: Slot, id: string = newNodeId(flow), config: Record<string, unknown> = {}): { flow: Flow; id: string } {
  return { flow: insertAt(flow, cat, to.parent, to.slot, { id, type, label: "", config }), id };
}

// ---- the picture: where each node sits -------------------------------------------------------------------------------------------------

export const NODE_W = 280;
// A card is as tall as what it holds, from numbers only (nothing is measured in the page): the head (icon and a name of up to two lines), the body (0 to 2
// pairs, each one line: label on the left, value on the right) and the foot (a thin line and one line of text).
export const CARD_PAD = 12;
export const CARD_PAD_B = 8;
export const CARD_HEAD = 32;
/** The width of the label column of a body line. */
export const CARD_LABEL_W = 72;
export const CARD_LINE = 20;
export const CARD_ROW = 18;
export const CARD_ROW_GAP = 2;
export const CARD_BODY_TOP = 6;
export const CARD_FOOT = 28;
export const CARD_MAX_ROWS = 2;
/** The height of a card: `rows` pairs shown (0..2), `titleLines` 1 or 2. */
export function cardHeight(rows: number, titleLines = 1): number {
  const shown = Math.max(0, Math.min(CARD_MAX_ROWS, rows));
  const head = Math.max(CARD_HEAD, titleLines * CARD_LINE);
  const body = shown > 0 ? CARD_BODY_TOP + shown * CARD_ROW + (shown - 1) * CARD_ROW_GAP : 0;
  return CARD_PAD + head + body + CARD_PAD_B + CARD_FOOT;
}
/** The height of a card that holds nothing but its head and foot: what a step without a known height is given. */
export const NODE_H = cardHeight(0);
export const COL_GAP = 56;
/** The one vertical rhythm: the room between two cards in a row (the "+" sits in the middle), everywhere (plain flow, in a loop, under a loop frame). */
export const ROW_GAP = 64;
export const END_H = 32;
export const FOLD_W = 148;
/** The slot name of the edge that leads to a fold pill (not a place a step can be added to). */
export const FOLD_SLOT = "fold";
const NONE: ReadonlySet<string> = new Set();
const TOP = 16;

export interface Placed {
  id: string;
  kind: "step" | "end" | "fold";
  x: number;
  y: number;
  /** For an end marker: the slot it closes. */
  parent?: string;
  slot?: string;
  /** For a fold pill: how many steps are hidden under the folded step. */
  count?: number;
  /** The height of a step card (`NODE_H` when the layout was not told). */
  h?: number;
  /** For an end marker inside the body of a loop: drawn as a small dot. */
  tail?: boolean;
}
/** The box of a placed thing. */
export const boxOf = (p: { kind: "step" | "end" | "fold"; h?: number; tail?: boolean }): { w: number; h: number } => (p.kind === "end" && p.tail ? { w: 2, h: 2 } : { w: p.kind === "step" ? NODE_W : p.kind === "fold" ? FOLD_W : 96, h: p.kind === "step" ? p.h ?? NODE_H : END_H });
export interface Link {
  id: string;
  source: string;
  target: string;
  parent: string;
  slot: string;
}

/**
 * The dashed frame of a loop: it holds the loop's own card (on top), the steps of its body in one column under it, and the frames of the loops inside.
 * The steps after the loop ("done" branch) hang under the frame, on the same axis. `FRAME_PAD` is the room around what is inside, `FRAME_TOP` the room above the loop's card (the tag "Lặp" sits on the border).
 */
export const FRAME_PAD = 20;
export const FRAME_TOP = 28;
/** The room between the last card of a loop body and the bottom border of its frame (the "+" sits in the middle; the line ends on the border). */
export const TAIL_GAP = 48;
/** The end of a body is not drawn (a loop does not "end" there): an invisible point on the bottom border of the frame, where the line of the "+" stops. */
export const TAIL = 2;
export interface LoopFrame {
  id: string;
  loop: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Boxed { id: string; kind: "step" | "end" | "fold"; x: number; y: number; parent?: string; h?: number; tail?: boolean }
/**
 * One frame per loop drawn: it wraps the card of the loop and every step of its body (the ones that hang under its "body" branch, with their end and fold markers) and the frames of the loops inside.
 * Pure: it reads the places the layout gave (or the ones the cards are sliding through), so a folded loop (body hidden) is framed around its card alone.
 */
export function loopFrames(flow: Flow, placed: readonly Boxed[]): LoopFrame[] {
  const kids = kidsOf(flow);
  const sizeOf = boxOf;
  const at = new Set(placed.map((p) => p.id));
  const loops = flow.nodes
    .filter((n) => n.type === "logic.loop" && at.has(n.id))
    .map((n) => {
      const first = kids.get(n.id)?.get("body");
      return { id: n.id, body: first ? subtreeOf(flow, first) : new Set<string>() };
    })
    .sort((a, b) => a.body.size - b.body.size);
  const out: LoopFrame[] = [];
  for (const l of loops) {
    const mine = placed.filter((p) => (p.kind === "step" ? p.id === l.id || l.body.has(p.id) : p.id === `end:${l.id}:body` || (p.parent !== undefined && l.body.has(p.parent))));
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const take = (x: number, y: number, w: number, h: number): void => {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x + w);
      y1 = Math.max(y1, y + h);
    };
    // The invisible end of the body sits ON the bottom border, so nothing is added under it.
    const onBorder = (p: Boxed): boolean => p.kind === "end" && !!p.tail;
    for (const p of mine) take(p.x, p.y, sizeOf(p).w, onBorder(p) ? 0 : sizeOf(p).h);
    for (const f of out) if (l.body.has(f.loop)) take(f.x, f.y, f.w, f.h);
    const own = placed.find((p) => p.id === l.id)!;
    out.push({ id: `loop:${l.id}`, loop: l.id, x: x0 - FRAME_PAD, y: own.y - FRAME_TOP, w: x1 - x0 + 2 * FRAME_PAD, h: y1 - own.y + FRAME_TOP + (mine.some((p) => onBorder(p) && p.y === y1) ? 0 : FRAME_PAD) });
  }
  return out;
}

/** The steps a fold of `id` hides: everything under it, but for a loop only its body (the steps after the loop stay). */
export function foldScope(flow: Flow, id: string): Set<string> {
  const n = flow.nodes.find((x) => x.id === id);
  if (n?.type === "logic.loop") {
    const first = kidsOf(flow).get(id)?.get("body");
    return first ? subtreeOf(flow, first) : new Set();
  }
  return subtreeOf(flow, id);
}

/** The width of a subtree in columns: a branching node is as wide as its branches side by side; a loop is as wide as the wider of its body and what follows it (they are stacked). */
function widthOf(flow: Flow, cat: Catalog | undefined, kids: Kids, byId: Map<string, FlowNode>, id: string, folded: ReadonlySet<string>): number {
  const n = byId.get(id);
  if (!n) return 1;
  const of = (c: string | undefined): number => (c ? widthOf(flow, cat, kids, byId, c, folded) : 1);
  if (n.type === "logic.loop") return Math.max(folded.has(id) ? 1 : of(kids.get(id)?.get("body")), of(kids.get(id)?.get("done")));
  if (folded.has(id)) return 1;
  const slots = slotsOf(cat, n.type);
  if (slots.length === 1 && slots[0] === NO_HANDLE) return of(kids.get(id)?.get(NO_HANDLE));
  return slots.reduce((sum, s) => sum + of(kids.get(id)?.get(s)), 0);
}

/**
 * A simple tree layout: the trigger on top, plain steps one under the other, the branches of a condition in side-by-side columns.
 * A loop is different: its body hangs in one column right under its card, all inside its frame, and what follows the loop starts under the frame, on the same axis.
 * `heights`: the height of each step card (`cardHeight`); a step not in it is `NODE_H` tall.
 * `folded`: a condition whose branches are shown as one pill ("N bước đã gập"), or a loop whose body is hidden (its frame holds the card alone); the flow itself is not changed.
 */
export function layoutFlow(flow: Flow, cat: Catalog | undefined, folded: ReadonlySet<string> = NONE, heights?: ReadonlyMap<string, number>): { placed: Placed[]; links: Link[] } {
  const placed: Placed[] = [];
  const links: Link[] = [];
  const trigger = triggerOf(flow);
  if (!trigger) return { placed, links };
  const kids = kidsOf(flow);
  const byId = nodeMap(flow);
  const COL = NODE_W + COL_GAP;
  const seen = new Set<string>();
  const body0 = (id: string): boolean => { const b = kids.get(id)?.get("body"); return !!b && byId.has(b); };
  const wOf = (id: string): number => widthOf(flow, cat, kids, byId, id, folded);
  /** An open end of a slot: "Kết thúc" at the end of the flow, a dot at the end of a loop body. */
  const endAt = (parent: string, slot: string, axis: number, base: number, tail: boolean): number => {
    const top = base + (tail ? TAIL_GAP : ROW_GAP);
    const endId = `end:${parent}:${slot}`;
    const size = tail ? TAIL : 96;
    placed.push({ id: endId, kind: "end", x: axis + (NODE_W - size) / 2, y: top, parent, slot, ...(tail ? { tail: true } : {}) });
    links.push({ id: `${parent}:${slot}`, source: parent, target: endId, parent, slot });
    return top + (tail ? 0 : END_H);
  };
  /** Places a step and everything under it; returns the lowest y of what was placed. `tail`: inside the body of a loop. */
  const put = (id: string, left: number, top: number, tail: boolean): number => {
    const n = byId.get(id);
    if (seen.has(id) || !n) return top;
    seen.add(id);
    const w = wOf(id);
    const own = heights?.get(id) ?? NODE_H;
    const axis = (left + w / 2 - 0.5) * COL;
    placed.push({ id, kind: "step", x: axis, y: top, h: own });
    const childTop = top + own + ROW_GAP;
    if (n.type === "logic.loop") {
      // The body ends on the bottom border of the frame (the "+" in the middle of the last line); a folded loop is framed around its card with the usual padding.
      const open = !folded.has(id) || !body0(id);
      const body = kids.get(id)?.get("body");
      const done = kids.get(id)?.get("done");
      let inner = top + own;
      if (open) {
        if (body && byId.has(body)) {
          links.push({ id: `${id}:body`, source: id, target: body, parent: id, slot: "body" });
          inner = put(body, left + (w - wOf(body)) / 2, childTop, true);
        } else inner = endAt(id, "body", axis, top + own, true);
      }
      const doneTop = inner + (open ? 0 : FRAME_PAD) + ROW_GAP;
      if (done && byId.has(done)) {
        links.push({ id: `${id}:done`, source: id, target: done, parent: id, slot: "done" });
        return put(done, left + (w - wOf(done)) / 2, doneTop, tail);
      }
      return endAt(id, "done", axis, doneTop - ROW_GAP, tail);
    }
    const slots = slotsOf(cat, n.type);
    if (folded.has(id) && slots.length > 1 && kids.get(id)?.size) {
      const pill = `fold:${id}`;
      placed.push({ id: pill, kind: "fold", x: axis + (NODE_W - FOLD_W) / 2, y: childTop, parent: id, count: subtreeOf(flow, id).size - 1 });
      links.push({ id: `${id}:fold`, source: id, target: pill, parent: id, slot: FOLD_SLOT });
      return childTop + END_H;
    }
    let at = left;
    let low = top + own;
    for (const s of slots) {
      const c = kids.get(id)?.get(s);
      const cw = c ? wOf(c) : 1;
      if (c && byId.has(c)) {
        links.push({ id: `${id}:${s}`, source: id, target: c, parent: id, slot: s });
        low = Math.max(low, put(c, at, childTop, tail));
      } else low = Math.max(low, endAt(id, s, (at + cw / 2 - 0.5) * COL, top + own, tail));
      at += cw;
    }
    return low;
  };
  put(trigger.id, 0, TOP, false);
  return { placed, links };
}

// ---- reading the config: one short line for the card --------------------------------------------------------------------------------------

export const issuesOf = (issues: FlowIssue[], id: string): FlowIssue[] => issues.filter((i) => i.node_id === id);

/** A short line that tells what a step does, from its config (names of tables come from `names`). */
export function summarize(type: string, config: Record<string, unknown>, names: (id: string) => string | null): string {
  const s = (k: string): string | null => (typeof config[k] === "string" && config[k] ? (config[k] as string) : null);
  const tbl = s("table_id") ? names(s("table_id")!) : null;
  const pick = [s("title"), s("operation"), s("url") && `${s("method") ?? "GET"} ${s("url")}`, tbl && `Bảng ${tbl}`, s("frequency"), s("name"), s("formula")].find((x) => x);
  if (type === "logic.condition" || type === "logic.filter") {
    const c = config.condition as { mode?: string; rules?: { left: string; op: string; right?: string }[]; formula?: string } | undefined;
    if (c?.mode === "rules" && c.rules?.[0]) return `${c.rules[0].left} ${c.rules[0].op} ${c.rules[0].right ?? ""}${c.rules.length > 1 ? ` +${c.rules.length - 1}` : ""}`.trim();
    if (c?.mode === "formula") return c.formula ?? "";
    return "";
  }
  if (type === "logic.delay") return config.mode === "until" ? "Tới một giờ cụ thể" : config.amount ? `${config.amount} ${({ minute: "phút", hour: "giờ", day: "ngày", week: "tuần", month: "tháng" } as Record<string, string>)[String(config.unit)] ?? ""}` : "";
  if (type === "logic.loop") return config.source === "count" ? `${config.count ?? "?"} lần` : (s("list") ?? "");
  if (type === "notify.send") return s("title") ?? "";
  if (type === "code.js") return (s("code") ?? "").split("\n")[0]!.slice(0, 60);
  return pick ?? "";
}
