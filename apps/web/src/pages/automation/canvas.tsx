import { Background, BackgroundVariant, BaseEdge, Controls, EdgeLabelRenderer, Handle, getSmoothStepPath, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { CircleAlert, ClipboardPaste, Copy, MoreHorizontal, Plus, Repeat2, Search, Trash2 } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Flow, NodeType } from "@soe/shared";
import { Input } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { Catalog, CatalogNode, FlowIssue } from "./api";
import { defOf, END_H, HANDLE_LABEL, issuesOf, layoutFlow, NODE_H, NODE_W, summarize } from "./model";

/** Colour of each group of nodes: a dot and a soft chip (tokens only). */
export const GROUP_TONE: Record<string, { dot: string; chip: string }> = {
  trigger: { dot: "bg-primary", chip: "bg-primary-soft text-primary" },
  logic: { dot: "bg-gray-dot", chip: "bg-gray-bg text-gray" },
  data: { dot: "bg-info-dot", chip: "bg-info-bg text-info" },
  deal: { dot: "bg-warn-dot", chip: "bg-warn-bg text-warn" },
  workhub: { dot: "bg-ai-dot", chip: "bg-ai-bg text-ai" },
  notify: { dot: "bg-ok-dot", chip: "bg-ok-bg text-ok" },
  operation: { dot: "bg-teal-dot", chip: "bg-teal-bg text-teal" },
  external: { dot: "bg-primary", chip: "bg-primary-soft text-primary" },
  code: { dot: "bg-gray-dot", chip: "bg-gray-bg text-gray" },
};
export const toneOf = (group: string) => GROUP_TONE[group] ?? GROUP_TONE.logic!;

export type RunMark = "succeeded" | "failed" | "skipped" | "running" | string;
export interface CanvasApi {
  catalog: Catalog | undefined;
  flow: Flow;
  selected: string | null;
  issues: FlowIssue[];
  /** The result of a trial run per node. */
  marks: Map<string, RunMark>;
  readOnly: boolean;
  canPaste: boolean;
  tableName: (id: string) => string | null;
  onSelect: (id: string | null) => void;
  onInsert: (parent: string, slot: string, type: NodeType) => void;
  onChange: (id: string) => void;
  onDuplicate: (id: string) => void;
  onPaste: (id: string) => void;
  onRemove: (id: string) => void;
}
const Ctx = createContext<CanvasApi | null>(null);
const useCanvas = (): CanvasApi => {
  const c = useContext(Ctx);
  if (!c) throw new Error("Canvas context");
  return c;
};

/** The list of nodes by group, with a search box: used by the "+" on an edge and by "Đổi node". */
export function NodeList({ catalog, triggers, onPick, exclude }: { catalog: Catalog | undefined; triggers: boolean; onPick: (t: NodeType) => void; exclude?: NodeType }) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const nodes = (catalog?.nodes ?? []).filter((n) => (n.group === "trigger") === triggers && n.type !== exclude && (!needle || (n.label + n.description).toLowerCase().includes(needle)));
  const groups = (catalog?.groups ?? []).filter((g) => nodes.some((n) => n.group === g.key));
  return (
    <div className="flex flex-col gap-2" data-testid="node-list">
      <div className="relative">
        <Search size={14} aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm bước…" aria-label="Tìm bước" className="!min-h-9 !pl-8 !text-[13px]" autoFocus />
      </div>
      <div className="flex max-h-80 flex-col gap-2 overflow-y-auto">
        {groups.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">Không có bước khớp.</p>}
        {groups.map((g) => (
          <section key={g.key}>
            <h4 className="px-2 pb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</h4>
            {nodes.filter((n) => n.group === g.key).map((n) => (
              <button key={n.type} type="button" data-testid={`pick-${n.type}`} onClick={() => onPick(n.type)} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-primary-soft">
                <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", toneOf(n.group).dot)} />
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">{n.label}</span>
                  <span className="line-clamp-2 block text-xs text-muted-foreground">{n.description}</span>
                </span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

function StepCard({ id }: NodeProps) {
  const c = useCanvas();
  const node = c.flow.nodes.find((n) => n.id === id);
  if (!node) return null;
  const def: CatalogNode | undefined = defOf(c.catalog, node.type);
  const tone = toneOf(def?.group ?? "logic");
  const bad = issuesOf(c.issues, id);
  const mark = c.marks.get(id);
  const summary = summarize(node.type, node.config, c.tableName);
  const isTrigger = def?.group === "trigger";
  return (
    <div
      data-testid="flow-node"
      data-node-id={id}
      data-type={node.type}
      data-mark={mark}
      style={{ width: NODE_W, minHeight: NODE_H }}
      className={cn(
        "group relative flex cursor-pointer flex-col justify-center gap-0.5 rounded-[14px] border bg-card px-3 py-2.5 shadow-card transition-[border-color,box-shadow]",
        c.selected === id ? "border-primary ring-2 ring-primary/20" : "border-border hover:border-primary-border",
        mark === "succeeded" && "!border-ok-border bg-ok-bg/40",
        mark === "failed" && "!border-bad-border bg-bad-bg/40",
        (mark === "skipped" || mark === "waiting") && "!border-border-soft opacity-70",
      )}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
      <div className="flex items-center gap-2">
        <span className={cn("inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-medium", tone.chip)}>
          <span aria-hidden className={cn("size-1.5 rounded-full", tone.dot)} />
          {isTrigger ? "Khởi chạy" : (c.catalog?.groups.find((g) => g.key === def?.group)?.label ?? "")}
        </span>
        {bad.length > 0 && (
          <span title={bad[0]!.message} data-testid="node-issue" className="inline-flex items-center gap-1 text-[11px] font-medium text-bad">
            <CircleAlert size={13} aria-hidden /> {bad.length > 1 ? `${bad.length} lỗi` : "Lỗi"}
          </span>
        )}
        {mark && <span className={cn("ml-auto text-[11px] font-medium", mark === "succeeded" ? "text-ok" : mark === "failed" ? "text-bad" : "text-muted-foreground")}>{mark === "succeeded" ? "Xong" : mark === "failed" ? "Lỗi" : mark === "skipped" ? "Bỏ qua" : mark === "running" ? "Đang chạy" : mark === "waiting" ? "Đang chờ" : mark}</span>}
        {!c.readOnly && !mark && (
          <span className="nodrag nopan ml-auto" onClick={(e) => e.stopPropagation()}>
            <Menu trigger={<button type="button" aria-label={`Tuỳ chọn của bước ${node.label || def?.label || id}`} data-testid="node-menu" className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-primary-soft hover:text-foreground"><MoreHorizontal size={16} aria-hidden /></button>}>
              <MenuItem data-testid="node-change" onSelect={() => c.onChange(id)}><Repeat2 size={16} aria-hidden /> Đổi node</MenuItem>
              <MenuItem data-testid="node-duplicate" disabled={isTrigger} onSelect={() => c.onDuplicate(id)}><Copy size={16} aria-hidden /> Nhân bản</MenuItem>
              <MenuItem data-testid="node-paste" disabled={!c.canPaste} onSelect={() => c.onPaste(id)}><ClipboardPaste size={16} aria-hidden /> Dán sau</MenuItem>
              <MenuSeparator />
              <MenuItem danger data-testid="node-remove" disabled={isTrigger} onSelect={() => c.onRemove(id)}><Trash2 size={16} aria-hidden /> Xoá</MenuItem>
            </Menu>
          </span>
        )}
      </div>
      <div className="truncate text-[13px] font-semibold">{node.label || def?.label || node.type}</div>
      {summary ? <div className="truncate text-xs text-muted-foreground">{summary}</div> : null}
      <Handle type="source" position={Position.Bottom} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
    </div>
  );
}

function EndPill() {
  return (
    <div style={{ width: 132, height: END_H }} data-testid="flow-end" className="flex items-center justify-center rounded-full border border-dashed border-border bg-card/70 text-xs text-muted-foreground">
      <Handle type="target" position={Position.Top} isConnectable={false} className="!size-1 !border-0 !bg-transparent" />
      Kết thúc
    </div>
  );
}

/** The "+" on an edge: opens the list of nodes and puts the pick in the slot. */
function PlusEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps<Edge<{ parent: string; slot: string; branch: string | null }>>) {
  const c = useCanvas();
  const [open, setOpen] = useState(false);
  const [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 12 });
  const branch = data?.branch ?? null;
  return (
    <>
      <BaseEdge id={id} path={path} style={{ stroke: "var(--color-border)", strokeWidth: 1.5 }} />
      <EdgeLabelRenderer>
        <div className="nodrag nopan absolute flex items-center gap-1.5" style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, pointerEvents: "all" }}>
          {branch && <span className="rounded-full border border-border bg-card px-2 py-0.5 text-[11px] font-medium text-muted-foreground" data-testid="branch-label">{branch}</span>}
          {!c.readOnly && (
            <Popover
              open={open}
              onOpenChange={setOpen}
              label="Thêm bước"
              width="w-80"
              trigger={<button type="button" aria-label="Thêm bước vào đây" data-testid="edge-plus" className="inline-flex size-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm hover:border-primary-border hover:text-primary"><Plus size={13} aria-hidden /></button>}
            >
              <NodeList catalog={c.catalog} triggers={false} onPick={(t) => { setOpen(false); if (data) c.onInsert(data.parent, data.slot, t); }} />
            </Popover>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

const nodeTypes = { step: StepCard, end: EndPill };
const edgeTypes = { plus: PlusEdge };

function Inner({ api, className, focus }: { api: CanvasApi; className?: string; focus: FocusRequest | null }) {
  const rf = useReactFlow();
  const { placed, links } = useMemo(() => layoutFlow(api.flow, api.catalog), [api.flow, api.catalog]);
  const nodes: Node[] = useMemo(() => placed.map((p) => ({ id: p.id, type: p.kind, position: { x: p.x, y: p.y }, data: {}, draggable: false, selectable: false, connectable: false, ...(p.kind === "step" ? { style: { width: NODE_W } } : {}) })), [placed]);
  const edges: Edge[] = useMemo(() => links.map((l) => ({ id: l.id, source: l.source, target: l.target, type: "plus", selectable: false, data: { parent: l.parent, slot: l.slot, branch: HANDLE_LABEL[l.slot] ?? null } })), [links]);
  const count = api.flow.nodes.length;
  // The panel opens and closes beside the picture: fit again so the whole flow stays in view.
  const panel = api.selected !== null;
  const first = useRef(true);
  useEffect(() => {
    const t = setTimeout(() => void rf.fitView({ duration: first.current ? 0 : 200, maxZoom: 1, padding: 0.2 }), 30);
    first.current = false;
    return () => clearTimeout(t);
  }, [count, panel, rf]);
  useEffect(() => {
    if (focus) void rf.fitView({ nodes: [{ id: focus.id }], duration: 300, maxZoom: 1, padding: 1.4 });
  }, [focus, rf]);
  return (
    <Ctx.Provider value={api}>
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
        zoomOnDoubleClick={false}
        onNodeClick={(_, n) => { if (n.type === "step") api.onSelect(n.id); }}
        onPaneClick={() => api.onSelect(null)}
        proOptions={{ hideAttribution: true }}
        className={className}
        aria-label="Luồng automation"
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="var(--color-border)" />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
    </Ctx.Provider>
  );
}

/** The flow as a picture: tree layout, no free dragging; zoom and pan only. The "+" on every edge adds a step. */
export interface FocusRequest {
  id: string;
  n: number;
}
export function FlowCanvas({ api, focus }: { api: CanvasApi; focus: FocusRequest | null }): ReactNode {
  return (
    <div className="h-full min-h-[420px] w-full" data-testid="flow-canvas">
      <ReactFlowProvider>
        <Inner api={api} focus={focus} />
      </ReactFlowProvider>
    </div>
  );
}
