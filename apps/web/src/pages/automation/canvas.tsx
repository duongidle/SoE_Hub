import { Background, BackgroundVariant, BaseEdge, EdgeLabelRenderer, Handle, getSmoothStepPath, MiniMap, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, useViewport, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Ban, Check, ChevronDown, ChevronsDown, ChevronsUp, Circle, CircleAlert, ClipboardPaste, Copy, CornerDownRight, LayoutGrid, Maximize2, Minus, Move, MoreHorizontal, Plus, Repeat, Repeat2, Trash2, X, type LucideIcon } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Flow } from "@soe/shared";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { Catalog, CatalogNode, FlowIssue } from "./api";
import { cardRows, plain, useLookups, type CardRow, type Seg } from "./describe";
import { NodeIcon, toneOf } from "./meta";
import { ruleProblem, splitIssues } from "./schema-form";
import type { NodeTrial } from "./trial";
import { beginPointerDrag, chooseSlot, DragLayer, getDrag, refreshOver, useCarried, useDrag } from "./drag";
import { boxOf, CARD_BODY_TOP, CARD_FOOT, CARD_HEAD, CARD_LABEL_W, CARD_MAX_ROWS, CARD_PAD, CARD_ROW, CARD_ROW_GAP, cardHeight, defOf, END_H, FOLD_SLOT, FOLD_W, HANDLE_LABEL, issuesOf, layoutFlow, foldScope, loopFrames, NODE_H, NODE_W, slotsOf, stepNumbers, subtreeOf, type Placed, type Slot, type SlotState } from "./model";
import { usePrefersReducedMotion, useFolded, useSlide } from "./canvas-motion";
import { RUN_LABEL } from "./status";

export { GROUP_TONE, toneOf } from "./meta";

export type RunMark = "succeeded" | "failed" | "skipped" | "running" | string;
export interface CanvasApi {
  catalog: Catalog | undefined;
  flow: Flow;
  selected: string | null;
  issues: FlowIssue[];
  /** The result of a trial run (or of a real run) per node. */
  marks: Map<string, RunMark>;
  /** What a trial run did to each step (the line under the card), and the steps it walked (their edges turn green). */
  trial?: Map<string, NodeTrial>;
  walked?: Set<string>;
  readOnly: boolean;
  canPaste: boolean;
  /** The sentence of a step (names come from the lookups; "…" while they load). */
  describe: (id: string, /** the one short line of the card (no chips) */ card?: boolean) => Seg[];
  /** The name of a step (its own name, or the kind's; a new row in a tree's Deals table is "Có deal mới"). */
  title: (id: string) => string;
  /** The "+" being used: it stays lit while the step list is open in the side panel. */
  adding?: { parent: string; slot: string } | null;
  onSelect: (id: string | null) => void;
  onAdd: (parent: string, slot: string) => void;
  onChange: (id: string) => void;
  onDuplicate: (id: string) => void;
  onPaste: (id: string) => void;
  onRemove: (id: string) => void;
  /** Every slot with whether the step may be dropped there (and why not): lit up while a step is carried. */
  slotsFor?: (id: string) => SlotState[];
  /** A step carried and dropped on a slot (or chosen from the menu "Chuyển tới…"). */
  onMoveTo?: (id: string, slot: Slot) => void;
  onPickMove?: (id: string) => void;
  trayOpen?: boolean;
  onToggleTray?: () => void;
}
type CanvasCtx = CanvasApi & { rows: Map<string, CardRow[]>; heights: Map<string, number>; numbers: Map<string, number>; folded: Set<string>; toggleFold: (id: string) => void; remembered: { current: Map<string, Remembered> } };
/** What a removed step looked like, so its card can fade out after the flow forgot it. */
interface Remembered { title: string; type: string; group: string }
const Ctx = createContext<CanvasCtx | null>(null);
const useCanvas = (): CanvasCtx => {
  const c = useContext(Ctx);
  if (!c) throw new Error("Canvas context");
  return c;
};


/** A chip "Step › Field": the step in the soft text, the field heavier. */
function VarChip({ s, bad }: { s: string; bad?: boolean }) {
  const at = s.lastIndexOf(" › ");
  return (
    <span data-testid="desc-chip" title={s} className={cn("inline-block max-w-full truncate rounded-full border px-1.5 align-middle text-xs leading-[18px]", bad ? "border-bad-border bg-bad-bg text-bad" : "border-primary-border bg-primary-soft text-primary/70")}>
      {at < 0 ? s : <>{s.slice(0, at)} › <b className="font-semibold text-primary">{s.slice(at + 3)}</b></>}
    </span>
  );
}
/** The value of a row of a card: words as they are, a variable as a chip. */
function CardValue({ segs }: { segs: Seg[] }) {
  const mixed = segs.some((x) => x.k === "chip") && segs.length > 1;
  // Words and a chip share one line: the words keep their size and the chip gives way (it cuts itself with "…"), never the whole chip vanishing.
  return <>{segs.map((x, i) => (x.k === "chip" ? <VarChip key={i} s={x.s} bad={x.bad} /> : <span key={i} className={cn(x.k === "dim" && "text-faint", mixed && "shrink-0 whitespace-pre")}>{x.s}</span>))}</>;
}

/** What the foot of a card says on the right: the result of a run, or the first thing the step still lacks. */
function FootState({ mark, tr }: { mark: RunMark | undefined; tr: NodeTrial | undefined }) {
  const ok = "text-ok";
  const bad = "text-bad";
  if (tr) {
    const Icon = tr.state === "ok" ? Check : tr.state === "failed" ? X : Circle;
    return <Tip label={tr.line}><span data-testid="node-trial" data-state={tr.state} className={cn("inline-flex min-w-0 items-center gap-1 font-medium", tr.state === "ok" ? ok : tr.state === "failed" ? bad : "text-muted-foreground")}><Icon size={12} aria-hidden className="shrink-0" />{tr.state === "ok" ? "Xong" : tr.state === "failed" ? "Lỗi" : "Không chạy"}</span></Tip>;
  }
  if (mark) {
    const Icon = mark === "succeeded" ? Check : mark === "failed" ? X : Circle;
    return <span data-testid="node-mark" data-mark={mark} className={cn("inline-flex min-w-0 items-center gap-1 font-medium", mark === "succeeded" ? ok : mark === "failed" ? bad : "text-muted-foreground")}><Icon size={12} aria-hidden className="shrink-0" />{RUN_LABEL[mark] ?? String(mark)}</span>;
  }
  return <span className="inline-flex items-center gap-1 text-muted-foreground"><Circle size={12} aria-hidden className="shrink-0" />Chưa thử</span>;
}

function StepCard({ id }: NodeProps) {
  const c = useCanvas();
  const carried = useCarried(id);
  const node = c.flow.nodes.find((n) => n.id === id);
  if (!node) return null;
  const def: CatalogNode | undefined = defOf(c.catalog, node.type);
  const group = def?.group ?? "logic";
  const tone = toneOf(group);
  const bad = issuesOf(c.issues, id);
  const mark = c.marks.get(id);
  const tr = c.trial?.get(id);
  const isTrigger = group === "trigger";
  const number = c.numbers.get(id);
  const full = plain(c.describe(id));
  const title = c.title(id);
  const heading = title;
  const all = c.rows.get(id) ?? [];
  const rows = all.slice(0, CARD_MAX_ROWS);
  const height = c.heights.get(id) ?? NODE_H;
  // The label column is as wide as the longest label of this card (at most CARD_LABEL_W), so a short label does not leave a gap before its value.
  const labelW = Math.min(CARD_LABEL_W, Math.max(28, ...rows.map((r) => Math.ceil(r.label.length * 7.4) + 2)));
  const groupLabel = isTrigger ? "Kích hoạt" : c.catalog?.groups.find((g) => g.key === group)?.label ?? def?.label ?? "";
  const selected = c.selected === id;
  const showIssue = bad.length > 0 && !mark && !tr;
  // The same sentences the panel shows under each field (one place: splitIssues); the card shows the first and counts the rest.
  const sorted = splitIssues(node.type, def?.config_schema ?? null, bad);
  const lines = [...Object.values(sorted.fields), ...Object.values(sorted.rows), ...sorted.rest.map((r) => r.message)];
  // Problems that sit inside the rules of a condition are sorted away by splitIssues (the panel words them from the rule itself, ruleProblem): the card does the same.
  if (lines.length === 0 && (node.type === "logic.condition" || node.type === "logic.filter")) {
    const cond = ((node.config as Record<string, unknown>).condition ?? {}) as { mode?: string; formula?: string; rules?: { left?: unknown }[] };
    const rules = Array.isArray(cond.rules) ? cond.rules : [];
    const own = cond.mode === "formula" ? ((cond.formula ?? "").trim() ? undefined : "Chưa nhập công thức") : rules.length === 0 ? "Chưa có điều kiện" : rules.map((r) => ruleProblem(r, undefined, false)).find(Boolean);
    if (own) lines.push(own);
  }
  const draggable = !c.readOnly && !isTrigger && !!c.onMoveTo && !!c.slotsFor;
  const isLoop = node.type === "logic.loop";
  const canFold = isLoop ? foldScope(c.flow, id).size > 0 : slotsOf(c.catalog, node.type).length > 1 && subtreeOf(c.flow, id).size > 1;
  const isFolded = c.folded.has(id);
  return (
    <div
      data-testid="flow-node"
      data-node-id={id}
      data-type={node.type}
      data-mark={mark}
      style={{ width: NODE_W, height }}
      onPointerDown={draggable ? (e) => {
        if ((e.target as HTMLElement).closest(".nodrag")) return;
        const dim = slotsOf(c.catalog, node.type).length > 1 ? subtreeOf(c.flow, id) : new Set([id]);
        beginPointerDrag(e, { kind: "move", id, title, type: node.type, group, dim }, () => c.slotsFor!(id), (s) => c.onMoveTo!(id, s));
      } : undefined}
      className={cn(
        "group relative cursor-pointer rounded-[14px] border bg-card shadow-surface transition-[border-color,box-shadow,opacity]",
        draggable && "nopan touch-none select-none",
        carried && "opacity-40",
        selected ? "border-primary ring-1 ring-primary" : "border-border-soft hover:border-primary-border hover:shadow-surface-hover",
        showIssue && !selected && "!border-bad-border",
        tr?.state === "ok" && "!border-ok-border ring-1 ring-ok-border",
        tr?.state === "failed" && "!border-bad-border ring-1 ring-bad-border",
        tr?.state === "off" && "opacity-50",
        !tr && mark === "succeeded" && "!border-ok-border",
        !tr && mark === "failed" && "!border-bad-border",
      )}
    >
      {isLoop && (
        <>
          <span aria-hidden className="pointer-events-none absolute inset-x-4 -top-[13px] -z-10 h-full rounded-[14px] border border-border bg-card" />
          <span aria-hidden className="pointer-events-none absolute inset-x-2 -top-[7px] -z-10 h-full rounded-[14px] border border-border bg-card" />
        </>
      )}
      <Handle type="target" position={Position.Top} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
      <div className="flex h-full flex-col">
        <Tip label={(number != null ? `Bước ${number}: ` : "") + full}>
          <div className="flex flex-col px-3" style={{ paddingTop: CARD_PAD }}>
            <div className="flex items-center gap-3" style={{ height: CARD_HEAD }}>
              <span aria-hidden className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-[9px]", tone.tile)}><NodeIcon type={node.type} group={group} size={16} /></span>
              <p data-testid="step-title" className="line-clamp-2 min-w-0 flex-1 pr-5 text-sm font-semibold leading-5 text-foreground">{heading}</p>
            </div>
            {rows.length > 0 && (
              <div className="flex flex-col" style={{ marginTop: CARD_BODY_TOP, gap: CARD_ROW_GAP }}>
                {rows.map((r) => (
                  <div key={r.label} data-testid="card-row" className="flex min-w-0 items-center gap-2 overflow-hidden" style={{ height: CARD_ROW }}>
                    <p className="shrink-0 truncate text-xs text-muted-foreground" style={{ width: labelW }}>{r.label}</p>
                    <p className={cn("min-w-0 flex-1 text-[13px] leading-[18px] text-foreground [&_[data-testid=desc-chip]]:leading-4", r.segs.some((x) => x.k === "chip") && r.segs.length > 1 ? "flex items-center overflow-hidden [&_[data-testid=desc-chip]]:min-w-0" : "truncate")}><CardValue segs={r.segs} /></p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Tip>
        <div className="mt-auto flex items-center justify-between gap-2 rounded-b-[13px] border-t border-border-soft px-3 text-xs" style={{ height: CARD_FOOT }}>
          {showIssue ? (
            // A config error takes the whole foot (the group tag steps aside): the first line is cut with "…", the rest is a "+N".
            <span data-testid="node-issue" title={[...lines, ...(lines.length ? [] : [bad[0]!.message])].join("\n")} className="inline-flex min-w-0 flex-1 items-center gap-1 font-medium text-bad">
              <CircleAlert size={12} aria-hidden className="shrink-0" />
              <span className="min-w-0 truncate">{lines[0] ?? bad[0]!.message}</span>
              {lines.length > 1 && <span className="shrink-0 rounded-full bg-bad-bg px-1.5 text-[11px] leading-[18px]">+{lines.length - 1}</span>}
            </span>
          ) : (
            <>
              <span data-testid="step-group" className={cn("shrink-0 truncate text-xs font-semibold uppercase tracking-wide", tone.text)}>{groupLabel}</span>
              <FootState mark={mark} tr={tr} />
            </>
          )}
        </div>
      </div>
      {!c.readOnly && (
        <span className={cn("nodrag nopan absolute top-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100", isLoop ? "right-9" : "right-2")} onClick={(e) => e.stopPropagation()}>
          <Menu trigger={<button type="button" aria-label={`Tuỳ chọn của bước ${title}`} data-testid="node-menu" className="inline-flex size-6 items-center justify-center rounded-md bg-card text-muted-foreground hover:bg-primary-soft hover:text-foreground"><MoreHorizontal size={16} aria-hidden /></button>}>
            <MenuItem data-testid="node-change" onSelect={() => c.onChange(id)}><Repeat2 size={16} aria-hidden /> Đổi bước</MenuItem>
            <MenuItem data-testid="node-move" disabled={isTrigger || !c.onPickMove} onSelect={() => c.onPickMove?.(id)}><Move size={16} aria-hidden /> Chuyển tới…</MenuItem>
            <MenuItem data-testid="node-duplicate" disabled={isTrigger} onSelect={() => c.onDuplicate(id)}><Copy size={16} aria-hidden /> Nhân bản</MenuItem>
            <MenuItem data-testid="node-paste" disabled={!c.canPaste} onSelect={() => c.onPaste(id)}><ClipboardPaste size={16} aria-hidden /> Dán sau</MenuItem>
            <MenuSeparator />
            <MenuItem danger data-testid="node-remove" disabled={isTrigger} onSelect={() => c.onRemove(id)}><Trash2 size={16} aria-hidden /> Xoá</MenuItem>
          </Menu>
        </span>
      )}
      {canFold && (
        <Tip label={isFolded ? "Mở thân vòng lặp" : "Gập thân vòng lặp"}>
          <button
            type="button"
            data-testid="node-fold"
            aria-expanded={!isFolded}
            aria-label={isFolded ? `Mở nhánh của bước ${title}` : `Gập nhánh của bước ${title}`}
            onClick={(e) => { e.stopPropagation(); c.toggleFold(id); }}
            className={cn("nodrag nopan z-10 inline-flex size-6 items-center justify-center text-muted-foreground hover:text-primary", isLoop ? "absolute right-2 top-2 rounded-md hover:bg-primary-soft" : "absolute left-1/2 top-full mt-1 -translate-x-1/2 rounded-full border border-border bg-card shadow-sm hover:border-primary-border")}
          >
            {isLoop ? (isFolded ? <ChevronsDown size={14} aria-hidden /> : <ChevronsUp size={14} aria-hidden />) : <ChevronDown size={14} aria-hidden className={cn("transition-transform duration-200", isFolded && "-rotate-90")} />}
          </button>
        </Tip>
      )}
      <Handle type="source" position={Position.Bottom} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
    </div>
  );
}

/** A step that was just removed: its card fades out (the flow has already forgotten it, so only its title and kind are drawn). */
function GhostCard({ id }: NodeProps) {
  const c = useCanvas();
  const r = c.remembered.current.get(id);
  if (!r) return null;
  const tone = toneOf(r.group);
  return (
    <div style={{ width: NODE_W, height: NODE_H }} className="pointer-events-none rounded-[14px] border border-border-soft bg-card shadow-surface">
      <Handle type="target" position={Position.Top} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
      <div className="flex h-full items-center gap-3 px-3">
        <span aria-hidden className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-[11px]", tone.tile)}><NodeIcon type={r.type} group={r.group} size={20} /></span>
        <span className="truncate text-sm font-semibold text-foreground">{r.title}</span>
      </div>
      <Handle type="source" position={Position.Bottom} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
    </div>
  );
}

/** "3 bước đã gập": the branches of a folded step; a click opens them again. */
function FoldPill({ data }: NodeProps) {
  const c = useCanvas();
  const d = data as { parent: string; count: number };
  return (
    <button
      type="button"
      data-testid="fold-pill"
      onClick={(e) => { e.stopPropagation(); c.toggleFold(d.parent); }}
      style={{ width: FOLD_W, height: END_H }}
      className="nopan flex items-center justify-center gap-1.5 rounded-full border border-dashed border-border bg-card text-xs font-medium text-muted-foreground shadow-sm hover:border-primary-border hover:text-primary"
    >
      <Handle type="target" position={Position.Top} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
      <ChevronDown size={12} aria-hidden className="-rotate-90" />
      {d.count} bước đã gập
    </button>
  );
}

/** The dashed frame around the body of a loop, with a small tag "Lặp" on its top left corner (nesting loops give frames inside frames). Only drawn: the pointer goes through it. */
function LoopFrameBox({ data }: NodeProps) {
  const c = useCanvas();
  const loop = (data as { loop: string }).loop;
  const type = c.flow.nodes.find((n) => n.id === loop)?.type ?? "logic.loop";
  const tone = toneOf(defOf(c.catalog, type)?.group ?? "logic");
  return (
    <div data-testid="loop-frame" data-loop={loop} className={cn("pointer-events-none relative size-full rounded-[22px] border-[1.5px] border-dashed", tone.line)}>
      <span className={cn("absolute -top-[11px] left-4 inline-flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-xs font-medium", tone.line, tone.text)}>
        <Repeat size={12} aria-hidden /> Lặp
      </span>
    </div>
  );
}

function EndPill({ data }: NodeProps) {
  if ((data as { tail?: boolean }).tail) {
    return (
      <div style={{ width: 2, height: 2 }} data-testid="flow-tail" aria-hidden>
        <Handle type="target" position={Position.Top} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
      </div>
    );
  }
  return (
    <div style={{ width: 96, height: END_H }} data-testid="flow-end" className="flex items-center justify-center rounded-full border border-border bg-card text-xs text-muted-foreground">
      <Handle type="target" position={Position.Top} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
      Kết thúc
    </div>
  );
}

const BRANCH_ICON: Record<string, { Icon: LucideIcon; cls: string }> = {
  true: { Icon: Check, cls: "text-ok" },
  false: { Icon: X, cls: "text-bad" },
  done: { Icon: CornerDownRight, cls: "text-muted-foreground" },
};
/** The name of a branch (Nếu đúng, Nếu không...): a small round tag on the line right under its parent, a little icon and a name cut with "…". */
function BranchPill({ slot, label, x, y }: { slot: string; label: string; x: number; y: number }) {
  const ic = BRANCH_ICON[slot];
  return (
    <div className="nodrag nopan pointer-events-none absolute" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
      <span title={label} data-testid="branch-label" className="inline-flex max-w-[150px] items-center gap-1 rounded-full border border-border-soft bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground shadow-sm">
        {ic && <ic.Icon size={12} aria-hidden className={cn("shrink-0", ic.cls)} />}
        <span className="truncate">{label}</span>
      </span>
    </div>
  );
}

/** The "+" on an edge: asks the builder to open the step list in the side panel for this slot. */
function PlusEdge({ id, sourceX, sourceY: cardY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<Edge<{ parent: string; slot: string; branch: string | null; /** the "+" sits just above the next step (the label of the branch is on the line under the parent) */ low?: boolean; /** the line starts lower than the card (under the frame of a loop) */ fromY?: number; walked?: boolean; dashed?: boolean; toEnd?: boolean }>>) {
  const c = useCanvas();
  const sourceY = data?.fromY ?? cardY;
  const [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 28 });
  const calm = usePrefersReducedMotion();
  // The "+" shows when the pointer is on the line (or the "+" itself), while its step list is open, for keyboard focus, on a touch screen, and at the end of a branch (where the next step goes).
  const [hot, setHot] = useState(false);
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enter = (): void => { if (leave.current) clearTimeout(leave.current); setHot(true); };
  const out = (): void => { leave.current = setTimeout(() => setHot(false), 120); };
  useEffect(() => () => { if (leave.current) clearTimeout(leave.current); }, []);
  const addable = data?.slot !== FOLD_SLOT;
  const branch = data?.branch ?? null;
  const on = !!data && c.adding?.parent === data.parent && c.adding.slot === data.slot;
  const drag = useDrag();
  const zone = drag ? drag.slots.get(id) : undefined;
  const isOver = !!drag && drag.over === id;
  return (
    <>
      <BaseEdge id={id} path={path} style={{ stroke: data?.walked ? "var(--color-ok-dot)" : "var(--color-border)", strokeWidth: data?.walked ? 2 : 1.5, ...(data?.dashed ? { strokeDasharray: "5 4" } : {}) }} />
      {addable && !c.readOnly && !drag && <path d={path} fill="none" stroke="transparent" strokeWidth={28} style={{ pointerEvents: "stroke" }} onMouseEnter={enter} onMouseLeave={out} />}
      {data?.walked && !calm && (
        <circle r={4} fill="var(--color-ok-dot)" data-testid="edge-run-dot" style={{ filter: "drop-shadow(0 0 3px var(--color-ok-dot))" }}>
          <animateMotion dur="1.6s" repeatCount="indefinite" path={path} />
        </circle>
      )}
      <EdgeLabelRenderer>
        {branch && <BranchPill slot={data?.slot ?? ""} label={branch} x={lx} y={ly - 8} />}
        <div className="nodrag nopan absolute flex items-center gap-1.5" onMouseEnter={enter} onMouseLeave={out} style={{ transform: `translate(-50%, -50%) translate(${data?.low ? targetX : lx}px, ${data?.low ? targetY - 18 : ly}px)`, pointerEvents: "all" }}>
          {zone && drag ? (
            <span
              data-slot-id={id}
              data-testid="drop-zone"
              data-ok={zone.ok}
              data-over={isOver}
              title={zone.ok ? undefined : zone.reason}
              onClick={drag.mode === "pick" ? () => chooseSlot(id) : undefined}
              className={cn(
                "inline-flex h-7 items-center gap-1 rounded-full border-2 px-3 text-xs font-medium transition-all duration-150",
                zone.ok ? (isOver ? "scale-110 border-primary bg-primary text-primary-foreground shadow-surface-hover" : "border-dashed border-primary bg-primary-soft text-primary") : isOver ? "border-dashed border-bad-border bg-bad-bg text-bad" : "border-dashed border-border bg-card text-faint opacity-50",
                drag.mode === "pick" && zone.ok && "cursor-pointer hover:scale-110",
              )}
            >
              {zone.ok ? (drag.mode === "pick" ? "Đặt vào đây" : "Thả vào đây") : <Ban size={12} aria-label="Không thả được" />}
            </span>
          ) : !c.readOnly && data && addable && (
            <button type="button" aria-label="Thêm bước vào đây" data-testid="edge-plus" onClick={() => c.onAdd(data.parent, data.slot)} className={cn("inline-flex size-6 items-center justify-center rounded-full border bg-card shadow-sm transition-[opacity,transform] duration-150 hover:border-primary-border hover:text-primary focus-visible:opacity-100 [@media(hover:none)]:opacity-100", hot || on || data.toEnd ? "scale-100 opacity-100" : "scale-75 opacity-0", on ? "border-primary bg-primary text-primary-foreground hover:text-primary-foreground" : "border-border text-muted-foreground")}>
              <Plus size={13} aria-hidden />
            </button>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

/** "− 100% + ⤢": one row at the bottom left of the picture. */
function ZoomBar({ trayOpen, onToggleTray, onFit }: { trayOpen?: boolean; onToggleTray?: () => void; onFit: () => void }) {
  const rf = useReactFlow();
  const { zoom } = useViewport();
  const btn = "inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-foreground";
  return (
    <Panel position="bottom-left" className="!m-4 flex items-center gap-2">
      <div className="flex items-center gap-0.5 rounded-[12px] border border-border-soft bg-card px-1 py-1 shadow-surface" data-testid="zoom-bar">
        <button type="button" className={btn} aria-label="Thu nhỏ" onClick={() => void rf.zoomOut({ duration: 150 })}><Minus size={16} aria-hidden /></button>
        <span className="min-w-12 text-center text-sm tabular-nums text-muted-foreground" data-testid="zoom-percent">{Math.round(zoom * 100)}%</span>
        <button type="button" className={btn} aria-label="Phóng to" onClick={() => void rf.zoomIn({ duration: 150 })}><Plus size={16} aria-hidden /></button>
        <button type="button" className={btn} aria-label="Vừa khung" onClick={onFit}><Maximize2 size={16} aria-hidden /></button>
      </div>
      {onToggleTray && (
        <button type="button" onClick={onToggleTray} aria-pressed={!!trayOpen} data-testid="tray-toggle" className={cn("inline-flex h-10 items-center gap-1.5 rounded-[12px] border bg-card px-3 text-sm font-medium shadow-surface hover:border-primary-border", trayOpen ? "border-primary text-primary" : "border-border-soft text-muted-foreground hover:text-foreground")}>
          <LayoutGrid size={16} aria-hidden /> Khay bước
        </button>
      )}
    </Panel>
  );
}

/** The ghost, the reason a zone refuses, and the scroll of the picture when a step is carried to its edge. */
function DragEffects({ wrap }: { wrap: RefObject<HTMLDivElement | null> }) {
  const rf = useReactFlow();
  const dragging = useDrag()?.mode === "drag";
  useEffect(() => {
    if (!dragging) return;
    let raf = 0;
    const EDGE = 64;
    const tick = () => {
      const s = getDrag();
      const el = wrap.current;
      if (s && el) {
        const r = el.getBoundingClientRect();
        const push = (d: number) => (d < EDGE ? (1 - Math.max(d, 0) / EDGE) * 16 : 0);
        const inside = s.x >= r.left && s.x <= r.right && s.y >= r.top && s.y <= r.bottom;
        const dx = inside ? push(s.x - r.left) - push(r.right - s.x) : 0;
        const dy = inside ? push(s.y - r.top) - push(r.bottom - s.y) : 0;
        if (dx || dy) {
          const v = rf.getViewport();
          void rf.setViewport({ x: v.x + dx, y: v.y + dy, zoom: v.zoom });
          refreshOver();
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [dragging, rf, wrap]);
  return <DragLayer />;
}

/** The text of a step is never smaller than this (a flow that does not fit is scrolled, not shrunk). */
const MIN_ZOOM = 0.8;
/** Width kept free on the left for the zoom buttons. */
const GUTTER = 56;
/** The trigger sits this far under the top edge of the canvas when the picture opens. */
const TOP_MARGIN = 32;
const nodeTypes = { step: StepCard, end: EndPill, fold: FoldPill, ghost: GhostCard, frame: LoopFrameBox };
const edgeTypes = { plus: PlusEdge };

/** The minimap: only when part of the flow is out of the frame. Colours come from the theme tokens. */
function FlowMap({ placed, wrap }: { placed: Placed[]; wrap: RefObject<HTMLDivElement | null> }) {
  const { x: tx, y: ty, zoom } = useViewport();
  const w = wrap.current?.clientWidth ?? 0;
  const h = wrap.current?.clientHeight ?? 0;
  if (!w || !h || placed.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of placed) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x + boxOf(p).w);
    maxY = Math.max(maxY, p.y + boxOf(p).h);
  }
  const out = minX * zoom + tx < 0 || minY * zoom + ty < 0 || maxX * zoom + tx > w || maxY * zoom + ty > h;
  if (!out) return null;
  return (
    <MiniMap
      pannable
      zoomable
      position="bottom-right"
      ariaLabel="Bản đồ thu nhỏ của luồng"
      style={{ width: 168, height: 120, margin: 16, background: "var(--color-card)", border: "1px solid var(--color-border-soft)", borderRadius: 12, boxShadow: "var(--shadow-surface)" }}
      nodeColor={(n) => (n.type === "frame" ? "transparent" : "var(--color-primary-border)")}
      nodeBorderRadius={3}
      maskColor="color-mix(in srgb, var(--color-foreground) 8%, transparent)"
      maskStrokeColor="var(--color-primary)"
      maskStrokeWidth={1}
    />
  );
}

function Inner({ api, focus, fitKey, wrap, inset, foldKey }: { api: CanvasApi; focus: FocusRequest | null; fitKey: string; wrap: RefObject<HTMLDivElement | null>; inset: number; foldKey?: string }) {
  const rf = useReactFlow();
  const { folded, toggle: toggleFold, open: openFolds } = useFolded(foldKey);
  // What each card holds (its label / value pairs come from describe.tsx), and so how tall it is: the layout is told the heights, nothing is measured.
  const lkFlows = useMemo(() => [api.flow], [api.flow]);
  const lk = useLookups(lkFlows, api.catalog);
  const rows = useMemo(() => new Map(api.flow.nodes.map((n) => [n.id, cardRows(n, api.flow, lk)] as const)), [api.flow, lk]);
  const heights = useMemo(() => new Map([...rows].map(([id, r]) => [id, cardHeight(Math.min(r.length, CARD_MAX_ROWS))] as const)), [rows]);
  const { placed, links } = useMemo(() => layoutFlow(api.flow, api.catalog, folded, heights), [api.flow, api.catalog, folded, heights]);
  const placedRef = useRef(placed);
  useEffect(() => { placedRef.current = placed; });
  // A step the person is looking at (chosen, or jumped to) is never left inside a fold.
  const wanted = focus?.id ?? api.selected;
  useEffect(() => {
    if (!wanted || folded.size === 0) return;
    const hide = [...folded].filter((f) => f !== wanted && foldScope(api.flow, f).has(wanted));
    if (hide.length) openFolds(hide);
  }, [wanted, folded, api.flow, openFolds]);
  const remembered = useRef(new Map<string, Remembered>());
  useEffect(() => {
    for (const p of placed) if (p.kind === "step") {
      const n = api.flow.nodes.find((x) => x.id === p.id);
      if (n) remembered.current.set(p.id, { title: api.title(p.id), type: n.type, group: defOf(api.catalog, n.type)?.group ?? "logic" });
    }
  });
  const shown = useSlide(placed);
  const frames = useMemo(() => loopFrames(api.flow, shown.filter((p) => !p.exiting)), [api.flow, shown]);
  const nodes: Node[] = useMemo(() => [...frames.map((f): Node => ({ id: f.id, type: "frame", position: { x: f.x, y: f.y }, data: { loop: f.loop }, style: { width: f.w, height: f.h }, zIndex: -1, draggable: false, selectable: false, connectable: false, focusable: false })), ...shown.map((p) => ({
    id: p.id,
    type: p.exiting && p.kind === "step" ? "ghost" : p.kind,
    position: { x: p.x, y: p.y },
    data: p.kind === "fold" ? { parent: p.parent, count: p.count } : p.kind === "end" ? { tail: !!p.tail } : {},
    draggable: false,
    selectable: false,
    connectable: false,
    ...(p.kind === "step" ? { style: { width: NODE_W, height: p.h ?? NODE_H, ...(p.alpha < 1 ? { opacity: p.alpha } : {}) } } : p.alpha < 1 ? { style: { opacity: p.alpha } } : {}),
  }))], [shown, frames]);
  const frameOf = useMemo(() => new Map(frames.map((f) => [f.loop, f.y + f.h] as const)), [frames]);
  const edges: Edge[] = useMemo(() => links.filter((l) => shown.some((s) => s.id === l.target)).map((l) => ({ id: l.id, source: l.source, target: l.target, type: "plus", selectable: false, data: { parent: l.parent, slot: l.slot, branch: l.slot === "body" || l.slot === "done" ? null : HANDLE_LABEL[l.slot] ?? null, low: l.slot === "true" || l.slot === "false", ...(l.slot === "done" && frameOf.has(l.source) ? { fromY: frameOf.get(l.source)! } : {}), walked: !!api.walked?.has(l.target), dashed: !!api.trial?.size && !api.walked?.has(l.target), toEnd: l.target.startsWith("end:") } })), [links, shown, api.walked, api.trial, frameOf]);
  const numbers = useMemo(() => stepNumbers(api.flow, api.catalog), [api.flow, api.catalog]);
  const count = api.flow.nodes.length;
  const fitted = useRef(false);
  const lastCount = useRef(count);
  // The opening view (also the button ⤢): the flow at the biggest zoom up to 100% (never below 80% to make a long flow fit: a long flow is a scroll away), the trigger
  // 32px under the top edge (not centred in height), centred across the canvas, or across what the "Luồng này làm gì" card leaves free when that card really covers a step.
  // When only the side panel or the window changes size the picture keeps its zoom and height and is centred again in the new width (nothing jumps while the person works);
  // a chosen step is always brought into the frame.
  const selectedRef = useRef(api.selected);
  useEffect(() => { selectedRef.current = api.selected; }, [api.selected]);
  const place = useRef<(reset: boolean, duration: number) => void>(() => undefined);
  useEffect(() => {
    place.current = (reset, duration) => {
      const el = wrap.current;
      // Where the cards are going (they may still be sliding there), without the ones that are fading out.
      const goal = new Map(placedRef.current.map((p) => [p.id, p]));
      const nodesNow = rf.getNodes().filter((n) => goal.has(n.id)).map((n) => ({ ...n, position: { x: goal.get(n.id)!.x, y: goal.get(n.id)!.y } }));
      if (!el || nodesNow.length === 0) { void rf.fitView({ duration, maxZoom: 1, padding: 0.15 }); return; }
      // The bounds come from the layout itself (sizes are known), so they are right before the cards are measured.
      const sizeOf = boxOf;
      const bx0 = Math.min(...placedRef.current.map((p) => p.x));
      const by0 = Math.min(...placedRef.current.map((p) => p.y));
      const bx1 = Math.max(...placedRef.current.map((p) => p.x + sizeOf(p).w));
      const by1 = Math.max(...placedRef.current.map((p) => p.y + sizeOf(p).h));
      const bnd = { x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0 };
      const w = el.clientWidth;
      const h = el.clientHeight;
      const room = w - 2 * GUTTER;
      const whole = Math.min(room / bnd.width, (h - 60) / bnd.height);
      const fitW = room / bnd.width;
      const cur = rf.getViewport();
      let zoom: number;
      let y: number;
      if (!reset) {
        zoom = cur.zoom;
        y = cur.y;
      } else {
        zoom = whole >= MIN_ZOOM ? Math.min(1, whole) : fitW >= MIN_ZOOM ? Math.min(1, fitW) : 1;
        y = TOP_MARGIN - bnd.y * zoom;
      }
      const top = nodesNow.find((n) => n.id === placedRef.current[0]?.id) ?? nodesNow[0]!;
      const centre = (left: number, width: number): number => {
        const cx = bnd.width * zoom <= width - 24 ? bnd.x + bnd.width / 2 : top.position.x + NODE_W / 2;
        return left + width / 2 - cx * zoom;
      };
      let x = centre(0, w);
      // The card laid over the canvas: only when it really covers a step is the flow centred in what is left of the width.
      const rect = el.getBoundingClientRect();
      const card = el.closest("[data-flow-stage]")?.querySelector("[data-testid='flow-story']")?.getBoundingClientRect();
      if (card && inset > 0 && w >= inset + 560) {
        const covered = (px: number) => nodesNow.some((n) => {
          const nw = n.measured?.width ?? NODE_W;
          const nh = n.measured?.height ?? NODE_H;
          const l = rect.left + n.position.x * zoom + px;
          const t = rect.top + n.position.y * zoom + y;
          return l < card.right + 8 && l + nw * zoom > card.left && t < card.bottom + 8 && t + nh * zoom > card.top;
        });
        if (covered(x)) x = centre(inset, w - inset);
      }
      // A flow wider than the frame is never cut on its left (its right is a scroll away): the first step on the left stays whole.
      x = Math.max(x, 24 - bnd.x * zoom);
      const sel = selectedRef.current ? nodesNow.find((n) => n.id === selectedRef.current) : undefined;
      if (sel) {
        const topPx = sel.position.y * zoom + y;
        const bottomPx = topPx + (goal.get(sel.id)?.h ?? NODE_H) * zoom;
        if (topPx < 24) y += 24 - topPx;
        else if (bottomPx > h - 24) y -= bottomPx - (h - 24);
      }
      void rf.setViewport({ x, y, zoom }, { duration });
    };
  });
  useEffect(() => {
    const tm = setTimeout(() => {
      const initial = !fitted.current;
      fitted.current = true;
      const sameSteps = !initial && lastCount.current === count;
      lastCount.current = count;
      place.current(!sameSteps, initial ? 0 : 200);
    }, 30);
    return () => clearTimeout(tm);
  }, [count, fitKey, rf, wrap, inset]);
  // A new window size: centred again, zoom and height kept.
  useEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let tm: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) { first = false; return; }
      clearTimeout(tm);
      tm = setTimeout(() => place.current(false, 0), 150);
    });
    ro.observe(el);
    return () => { clearTimeout(tm); ro.disconnect(); };
  }, [wrap]);
  useEffect(() => {
    if (focus) void rf.fitView({ nodes: [{ id: focus.id }], duration: 300, maxZoom: 1, padding: 1.4 });
  }, [focus, rf]);
  return (
    <Ctx.Provider value={{ ...api, rows, heights, numbers, folded, toggleFold, remembered }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        edgesFocusable={false}
        minZoom={0.3}
        maxZoom={1.5}
        panOnScroll
        zoomOnPinch
        zoomActivationKeyCode={["Control", "Meta"]}
        zoomOnDoubleClick={false}
        onNodeClick={(_, n) => { if (n.type === "step") api.onSelect(n.id); }}
        onPaneClick={() => api.onSelect(null)}
        proOptions={{ hideAttribution: true }}
        aria-label="Luồng automation"
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.4} color="color-mix(in srgb, var(--color-gray-dot) 55%, var(--color-border))" />
        <FlowMap placed={placed} wrap={wrap} />
        <ZoomBar trayOpen={api.trayOpen} onToggleTray={api.onToggleTray} onFit={() => place.current(true, 200)} />
        <DragEffects wrap={wrap} />
      </ReactFlow>
    </Ctx.Provider>
  );
}

/** The flow as a picture: vertical tree, no free dragging; zoom and pan only. The "+" on every edge adds a step. */
export interface FocusRequest {
  id: string;
  n: number;
}
export function FlowCanvas({ api, focus, fitKey = "", inset = 0, foldKey }: { api: CanvasApi; /** The automation (or run) this picture belongs to: what is folded is kept on this machine under it. */ foldKey?: string; focus: FocusRequest | null; /** A change of this value fits the picture again (the side panel opens or closes). */ fitKey?: string; /** Width of a card laid over the left of the canvas; the picture is fitted to the right of it. */ inset?: number }): ReactNode {
  const wrap = useRef<HTMLDivElement>(null);
  return (
    <div ref={wrap} className="h-full min-h-[420px] w-full" data-testid="flow-canvas">
      <ReactFlowProvider>
        <Inner api={api} focus={focus} fitKey={fitKey} wrap={wrap} inset={inset} foldKey={foldKey} />
      </ReactFlowProvider>
    </div>
  );
}
