// A block of results of a data source (design module7 2.6, 7S-3): table, cards, list, or one result. The editor's preview, the internal page and the
// public page all draw it with this component. States: not asked yet, loading (skeleton), results, none, error (with retry).
import * as Dialog from "@radix-ui/react-dialog";
import { formatCurrency, formatDate, formatDateTime, formatNumber, formatPercent } from "@soe/shared";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { createContext, lazy, Suspense, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { JSONContent } from "@tiptap/react";
import { Badge } from "@/components/ui/badge";
import { OptionChip } from "@/pages/datahub/pickers";
import { Button, Input } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { type ResultBlock, type SourceDef } from "./model";
import { IDLE, type LookupItem, type SourceState } from "./source-model";
import type { SourceRunner } from "./use-source";

/** What a page that shows results needs: the sources (their names), the lookups, the chosen results. */
export interface SourceCtx extends SourceRunner {
  sources: SourceDef[];
  picks: Record<string, LookupItem>;
  onPick: (sid: string, item: LookupItem | null) => void;
  /** A required question of the source is still empty: "Tra cứu" waits. */
  blocked: (sid: string) => boolean;
  /** The editor's preview: the reason of an error is shown too. */
  preview?: boolean;
  /** Whether some question fills itself from this source (then each result has the button "Tự điền"). */
  pickable: (sid: string) => boolean;
  /** Whether a source runs by a button (not by itself). */
  button: (sid: string) => boolean;
}
export const SourcesContext = createContext<SourceCtx | null>(null);
/** The editor sheet only needs the names. */
export const SourceDefsContext = createContext<SourceDef[]>([]);

// ---------- values ----------
const EMPTY = "—";
export type Tone = "ok" | "info" | "warn" | "bad" | "ai" | "primary" | "muted";
/** Colors a block or a label may take by value: tokens of the system (one pair of background and text, read in both themes). */
export const TONE_STYLE: Record<Tone, { bg: string; border: string; text: string; label: string }> = {
  ok: { bg: "bg-ok-bg", border: "border-ok-border", text: "text-ok", label: "Xanh lá" },
  info: { bg: "bg-info-bg", border: "border-info-border", text: "text-info", label: "Xanh dương" },
  warn: { bg: "bg-warn-bg", border: "border-warn-border", text: "text-warn", label: "Vàng" },
  bad: { bg: "bg-bad-bg", border: "border-bad-border", text: "text-bad", label: "Đỏ" },
  ai: { bg: "bg-ai-bg", border: "border-ai-border", text: "text-ai", label: "Tím" },
  primary: { bg: "bg-primary-soft", border: "border-primary-border", text: "text-primary", label: "Chủ đạo" },
  muted: { bg: "bg-muted", border: "border-border", text: "text-foreground", label: "Xám" },
};
export const TONE_KEYS = Object.keys(TONE_STYLE) as Tone[];
const toneOf = (t: string | undefined): Tone | null => (t && t in TONE_STYLE ? (t as Tone) : null);
export const isEmptyValue = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
const DOC = "doc";
const DocView = lazy(() => import("./doc-view"));
const NUMERIC = new Set(["number", "currency", "percent", "auto_number", "rating"]);
const NOWRAP = new Set(["number", "currency", "percent", "auto_number", "rating", "date", "datetime", "checkbox"]);

/** The text of a value by its type, with the shared formatters of the system. */
export function valueText(type: string, v: unknown): string {
  if (isEmptyValue(v)) return EMPTY;
  const n = typeof v === "number" ? v : Number(v);
  switch (type) {
    case "doc": return "Có nội dung";
    case "number": case "auto_number": case "rating": return Number.isFinite(n) ? formatNumber(n) : String(v);
    case "currency": return Number.isFinite(n) ? formatCurrency(n) : String(v);
    case "percent": return Number.isFinite(n) ? formatPercent(n) : String(v);
    case "date": return formatDate(String(v));
    case "datetime": return formatDateTime(String(v));
    case "checkbox": return v === true ? "Có" : "Không";
    default: return Array.isArray(v) ? v.join(", ") : String(v);
  }
}

/** One value as the person sees it. `clamp`: at most two lines (long text), with the whole text in a tip. */
export function Value({ type, v, clamp = true, options }: { type: string; v: unknown; clamp?: boolean; options?: { name: string; color: string | null }[] }) {
  if (type === DOC) return null; // a document is drawn by the detail pane only
  if (isEmptyValue(v)) return <span className="text-muted-foreground">{EMPTY}</span>;
  // a choice has the color of its column when the server sent it (the same chip as the Datahub)
  const chip = (x: string, i: number) => { const at = options?.findIndex((o) => o.name === x) ?? -1; return at >= 0 ? <OptionChip key={i} option={{ id: x, name: x, color: options![at]!.color ?? undefined }} index={at} /> : <Badge key={i} tone="muted" className="max-w-full truncate">{x}</Badge>; };
  if (type === "label") return <span className="flex flex-wrap gap-1">{(Array.isArray(v) ? v : [v]).map((x, i) => <Badge key={i} tone="muted" className="max-w-full truncate">{String(x)}</Badge>)}</span>;
  if ((type === "single_select" || type === "enum") && typeof v === "string") return chip(v, 0);
  if ((type === "multi_select" || type === "set" || type === "tags") && Array.isArray(v)) return <span className="flex flex-wrap gap-1">{v.map((x, i) => chip(String(x), i))}</span>;
  if (type === "checkbox") return <Badge tone={v === true ? "ok" : "muted"}>{v === true ? "Có" : "Không"}</Badge>;
  if (type === "url" && typeof v === "string" && /^https?:\/\//i.test(v)) return <a href={v} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="text-primary underline [overflow-wrap:anywhere]">{v}</a>;
  const text = valueText(type, v);
  const long = !NOWRAP.has(type) && text.length > 60;
  const node = <span className={cn(NOWRAP.has(type) ? "whitespace-nowrap tabular-nums" : "[overflow-wrap:anywhere]", clamp && !NOWRAP.has(type) && "line-clamp-2")}>{text}</span>;
  return long && clamp ? <Tip label={<span className="block max-w-xs whitespace-pre-line [overflow-wrap:anywhere]">{text}</span>}>{node}</Tip> : node;
}

// ---------- the look of one block ----------
interface Look {
  block: ResultBlock;
  source: SourceDef | undefined;
  state: SourceState;
  types: Map<string, string>;
  labels: Map<string, string>;
}
function lookOf(block: ResultBlock, sources: SourceDef[], state: SourceState): Look {
  const source = sources.find((s) => s.id === block.source_id);
  const types = new Map(state.fields.map((f) => [f.key, f.type]));
  const labels = new Map<string, string>([...state.fields.map((f) => [f.key, f.label] as const), ...(source?.fields ?? []).map((f) => [f.key, f.label] as const)]);
  return { block, source, state, types, labels };
}
const labelOf = (l: Look, key: string) => l.block.fields?.find((f) => f.key === key)?.label || l.labels.get(key) || key;
const typeOf = (l: Look, key: string) => l.types.get(key) ?? "text";
const optsOf = (l: Look, key: string) => l.state.fields.find((f) => f.key === key)?.options;
/** The fields shown in the body: the chosen ones, not the title, and a field with nothing in it is left out when the block says so. */
function bodyFields(l: Look, item: LookupItem, title: string | null) {
  return (l.block.fields ?? []).filter((f) => f.key !== title && typeOf(l, f.key) !== DOC && !(f.hide_empty && isEmptyValue(item.values[f.key])));
}
const titleKeyOf = (b: ResultBlock): string | null => b.title_key ?? b.fields?.[0]?.key ?? null;
function variantOf(l: Look, item: LookupItem) {
  const v = l.block.variants;
  if (!v) return null;
  const raw = item.values[v.key];
  const want = (Array.isArray(raw) ? raw.join(", ") : String(raw ?? "")).trim().toLowerCase();
  const hit = v.items.find((x) => x.value.trim().toLowerCase() === want);
  return hit ? { bg: toneOf(hit.bg), border: toneOf(hit.border), color: toneOf(hit.color) } : null;
}

function useBoxWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((e) => setW(e[0]?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ---------- pieces ----------
function ChooseButton({ chosen, onClick }: { chosen: boolean; onClick: () => void }) {
  return (
    <Button type="button" variant={chosen ? "primary" : "secondary"} className="h-8 shrink-0 px-3 text-xs" aria-pressed={chosen} data-testid="result-choose" onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {chosen ? <><Check size={13} aria-hidden />Đã điền</> : "Tự điền"}
    </Button>
  );
}
const press = (open: () => void) => ({ role: "button" as const, tabIndex: 0, onClick: open, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } } });

function ItemCard({ l, item, chosen, canChoose, onChoose, onOpen, one }: { l: Look; item: LookupItem; chosen: boolean; canChoose: boolean; onChoose: () => void; onOpen: () => void; one?: boolean }) {
  const tk = titleKeyOf(l.block);
  const var_ = variantOf(l, item);
  const bg = var_?.bg ? TONE_STYLE[var_.bg] : null;
  const bd = var_?.border ? TONE_STYLE[var_.border] : null;
  const fg = var_?.color ? TONE_STYLE[var_.color] : null;
  return (
    <div {...press(onOpen)} data-testid="result-item" data-id={item.id} data-chosen={chosen || undefined}
      className={cn("flex min-w-0 cursor-pointer flex-col gap-2 rounded-card border p-4 shadow-surface outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary", bg?.bg ?? "bg-card", bd?.border ?? "border-border-soft", chosen && "ring-2 ring-primary", !one && "hover:border-primary-border")}>
      <div className="flex items-start justify-between gap-2">
        {tk && <div className={cn("min-w-0 flex-1 text-[15px] font-semibold leading-snug", fg?.text)} data-testid="result-title"><Value type={typeOf(l, tk)} options={optsOf(l, tk)} v={item.values[tk]} /></div>}
        {canChoose && <ChooseButton chosen={chosen} onClick={onChoose} />}
      </div>
      <dl className="m-0 flex flex-col gap-1.5">
        {bodyFields(l, item, tk).map((f) => (
          <div key={f.key} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-3 text-sm">
            <dt className={cn("min-w-0 text-xs font-medium", fg ? "text-foreground" : "text-muted-foreground")}>{labelOf(l, f.key)}</dt>
            <dd className={cn("m-0 min-w-0", fg?.text)}><Value type={typeOf(l, f.key)} options={optsOf(l, f.key)} v={item.values[f.key]} /></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ItemRow({ l, item, chosen, canChoose, onChoose, onOpen }: { l: Look; item: LookupItem; chosen: boolean; canChoose: boolean; onChoose: () => void; onOpen: () => void }) {
  const tk = titleKeyOf(l.block);
  const var_ = variantOf(l, item);
  const bg = var_?.bg ? TONE_STYLE[var_.bg] : null;
  const fg = var_?.color ? TONE_STYLE[var_.color] : null;
  return (
    <div {...press(onOpen)} data-testid="result-item" data-id={item.id} data-chosen={chosen || undefined}
      className={cn("flex min-w-0 cursor-pointer items-center gap-3 border-b border-border-soft px-3 py-2.5 outline-none last:border-b-0 hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary", bg?.bg, chosen && "bg-primary-soft")}>
      <div className="min-w-0 flex-1">
        {tk && <div className={cn("text-sm font-semibold", fg?.text)} data-testid="result-title"><Value type={typeOf(l, tk)} options={optsOf(l, tk)} v={item.values[tk]} /></div>}
        <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
          {bodyFields(l, item, tk).map((f) => (
            <span key={f.key} className="inline-flex min-w-0 max-w-full items-baseline gap-1.5"><span className="shrink-0 font-medium">{labelOf(l, f.key)}</span><span className={cn("min-w-0 text-foreground", fg?.text)}><Value type={typeOf(l, f.key)} options={optsOf(l, f.key)} v={item.values[f.key]} /></span></span>
          ))}
        </div>
      </div>
      {canChoose && <ChooseButton chosen={chosen} onClick={onChoose} />}
    </div>
  );
}

function ResultTable({ l, items, picked, canChoose, onChoose, onOpen }: { l: Look; items: LookupItem[]; picked: string | undefined; canChoose: boolean; onChoose: (i: LookupItem) => void; onOpen: (i: LookupItem) => void }) {
  const fields = (l.block.fields ?? []).filter((f) => typeOf(l, f.key) !== DOC);
  return (
    <div className="overflow-x-auto rounded-xl border border-border-soft bg-card">
      <table className="w-full border-collapse text-sm" data-testid="result-table">
        <thead>
          <tr className="bg-muted text-xs">
            {fields.map((f) => <th key={f.key} scope="col" className={cn("px-3 py-2 font-semibold text-foreground", NUMERIC.has(typeOf(l, f.key)) ? "text-right" : "text-left")}>{labelOf(l, f.key)}</th>)}
            {canChoose && <th scope="col" className="w-24 px-3 py-2"><span className="sr-only">Tự điền</span></th>}
          </tr>
        </thead>
        <tbody>
          {items.map((it) => {
            const var_ = variantOf(l, it);
            const bg = var_?.bg ? TONE_STYLE[var_.bg] : null;
            const fg = var_?.color ? TONE_STYLE[var_.color] : null;
            const chosen = picked === it.id;
            return (
              <tr key={it.id} {...press(() => onOpen(it))} data-testid="result-item" data-id={it.id} data-chosen={chosen || undefined} className={cn("cursor-pointer border-t border-border-soft outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary", bg?.bg, chosen && "bg-primary-soft")}>
                {fields.map((f) => <td key={f.key} className={cn("max-w-[22rem] px-3 py-2 align-middle", NUMERIC.has(typeOf(l, f.key)) ? "text-right" : "text-left", fg?.text)}><Value type={typeOf(l, f.key)} options={optsOf(l, f.key)} v={it.values[f.key]} /></td>)}
                {canChoose && <td className="px-3 py-2 text-right align-middle"><ChooseButton chosen={chosen} onClick={() => onChoose(it)} /></td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The side sheet of one result: from the right on a computer, from the bottom on a phone. */
function DetailSheet({ l, item, onClose }: { l: Look; item: LookupItem | null; onClose: () => void }) {
  const keys = l.block.detail_keys?.length ? l.block.detail_keys : (l.block.fields ?? []).map((f) => f.key);
  const tk = titleKeyOf(l.block);
  return (
    <Dialog.Root open={!!item} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay-fade fixed inset-0 z-50 bg-overlay backdrop-blur-[2px]" />
        <Dialog.Content aria-describedby={undefined} data-testid="result-detail" className="fixed z-50 flex max-h-[85dvh] flex-col overflow-hidden bg-card shadow-dialog outline-none max-sm:inset-x-0 max-sm:bottom-0 max-sm:rounded-t-2xl sm:bottom-3 sm:right-3 sm:top-3 sm:w-[420px] sm:rounded-2xl">
          <div className="flex items-center justify-between gap-2 border-b border-border-soft bg-muted/50 px-5 py-3">
            <Dialog.Title className="min-w-0 flex-1 text-base font-semibold [overflow-wrap:anywhere]">{item && tk ? valueText(typeOf(l, tk), item.values[tk]) : "Chi tiết"}</Dialog.Title>
            <Dialog.Close asChild><button type="button" aria-label="Đóng" className="inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><X size={16} aria-hidden /></button></Dialog.Close>
          </div>
          <dl className="m-0 flex flex-col gap-3 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {item && keys.filter((k) => k !== tk).map((k) => (
              <div key={k} className={typeOf(l, k) === DOC ? "flex flex-col gap-1.5 text-sm" : "grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-3 text-sm"}>
                <dt className="min-w-0 text-xs font-medium text-muted-foreground">{labelOf(l, k)}</dt>
                <dd className="m-0 min-w-0">{typeOf(l, k) === DOC ? (isEmptyValue(item.values[k]) ? <span className="text-muted-foreground">{EMPTY}</span> : <Suspense fallback={<Skeleton className="h-24 w-full" />}><DocView doc={item.values[k] as JSONContent} /></Suspense>) : <Value type={typeOf(l, k)} options={optsOf(l, k)} v={item.values[k]} clamp={false} />}</dd>
              </div>
            ))}
          </dl>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SkeletonView({ display, cols, count }: { display: "table" | "cards" | "list"; cols: number; count: number }) {
  if (display === "table") return <div className="flex flex-col gap-1 rounded-xl border border-border-soft p-2" data-testid="result-skeleton">{Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>;
  if (display === "list") return <div className="flex flex-col gap-2" data-testid="result-skeleton">{Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>;
  return <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(" + cols + ",minmax(0,1fr))" }} data-testid="result-skeleton">{Array.from({ length: Math.max(cols, 2) * 1 }, (_, i) => <Skeleton key={i} className="h-28 w-full rounded-card" />)}</div>;
}

// ---------- the block ----------
export function ResultView({ block }: { block: ResultBlock }) {
  const ctx = useContext(SourcesContext);
  const defs = useContext(SourceDefsContext);
  const [box, width] = useBoxWidth<HTMLDivElement>();
  const [open, setOpen] = useState<LookupItem | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const state = ctx?.states[block.source_id] ?? IDLE;
  const sources = ctx?.sources ?? defs;
  const l = useMemo(() => lookOf(block, sources, state), [block, sources, state]);
  const sid = block.source_id;
  const picked = ctx?.picks[sid];
  const single = block.mode === "single";
  const cardsWanted = block.display ?? "list";
  // a table does not fit a phone or a narrow column: it becomes cards
  const display: "table" | "cards" | "list" = single ? "cards" : cardsWanted === "table" && width > 0 && width < 600 ? "cards" : cardsWanted;
  const cols = Math.max(1, Math.min(block.per_row ?? 2, width < 460 ? 1 : width < 720 ? 2 : 3));
  const choose = (it: LookupItem) => ctx?.onPick(sid, picked?.id === it.id ? null : it);
  const canChoose = !!ctx && ctx.pickable(sid);
  const wide = display === "cards" ? { gridTemplateColumns: "repeat(" + cols + ",minmax(0,1fr))" } : undefined;

  let body: React.ReactNode;
  if (!ctx) body = null;
  else if (state.status === "loading") body = <SkeletonView display={display} cols={single ? 1 : cols} count={single ? 1 : 3} />;
  else if (state.status === "error" || state.status === "limited") {
    body = (
      <div role="alert" className={cn("flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-sm", state.status === "limited" ? "border-warn-border bg-warn-bg text-warn" : "border-bad-border bg-bad-bg text-bad")} data-testid="result-error">
        <span className="min-w-0 [overflow-wrap:anywhere]">{state.status === "error" && !ctx.preview ? "Không tải được dữ liệu" : state.message}{ctx.preview && state.detail ? " (" + state.detail + ")" : ""}</span>
        {state.status === "error" && <Button type="button" variant="secondary" className="h-8 px-3 text-xs" onClick={() => ctx.retry(sid)} data-testid="result-retry">Thử lại</Button>}
      </div>
    );
  } else if (state.status === "idle") {
    const needRun = ctx.button(sid);
    body = (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-card px-4 py-5 text-sm text-muted-foreground" data-testid="result-idle">
        <span className="min-w-0 [overflow-wrap:anywhere]">{block.idle_text || (ctx.blocked(sid) ? "Điền các câu phía trên để tra cứu." : "Bấm Tra cứu để xem kết quả.")}</span>
        {needRun && <Button type="button" variant="secondary" disabled={ctx.blocked(sid)} onClick={() => ctx.run(sid)} data-testid={"source-run-" + sid}><Search size={14} aria-hidden />Tra cứu</Button>}
      </div>
    );
  } else if (state.items.length === 0) {
    body = <div className="rounded-xl border border-dashed border-border bg-card px-4 py-5 text-center text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="result-empty">{block.empty_text || "Không có kết quả."}</div>;
  } else if (single) {
    const items = state.items;
    const shown = items.length === 1 ? items[0]! : items.find((i) => i.id === (viewId ?? picked?.id)) ?? null;
    body = (
      <div className="flex flex-col gap-3">
        {items.length > 1 && (
          <div className="flex flex-col gap-2" data-testid="result-chooser">
            <p className="m-0 text-sm text-muted-foreground">Tìm thấy {state.total ?? items.length} kết quả, chọn một</p>
            <div className="flex flex-wrap gap-2">
              {items.map((it) => {
                const tk = titleKeyOf(block);
                const t = tk ? valueText(typeOf(l, tk), it.values[tk]) : it.id;
                const on = shown?.id === it.id;
                return <button key={it.id} type="button" aria-pressed={on} data-testid="result-pick" onClick={() => { setViewId(it.id); if (canChoose && picked?.id !== it.id) ctx.onPick(sid, it); }} className={cn("min-h-9 max-w-full cursor-pointer rounded-lg border px-3 py-1.5 text-left text-sm [overflow-wrap:anywhere]", on ? "border-primary bg-primary-soft font-semibold text-primary" : "border-border bg-card hover:bg-muted")}>{t}</button>;
              })}
            </div>
          </div>
        )}
        {shown && <ItemCard l={l} item={shown} one chosen={picked?.id === shown.id} canChoose={canChoose && items.length === 1} onChoose={() => choose(shown)} onOpen={() => setOpen(shown)} />}
      </div>
    );
  } else {
    const items = state.items;
    body = (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-xs text-muted-foreground" data-testid="result-count">{state.next ? "Hiện " + items.length + (state.total ? "/" + state.total : "") + " kết quả" : items.length + " kết quả"}</p>
        {display === "table" ? <ResultTable l={l} items={items} picked={picked?.id} canChoose={canChoose} onChoose={choose} onOpen={setOpen} />
          : display === "cards" ? <div className="grid items-start gap-3" style={wide}>{items.map((it) => <ItemCard key={it.id} l={l} item={it} chosen={picked?.id === it.id} canChoose={canChoose} onChoose={() => choose(it)} onOpen={() => setOpen(it)} />)}</div>
            : <div className="overflow-hidden rounded-xl border border-border-soft bg-card">{items.map((it) => <ItemRow key={it.id} l={l} item={it} chosen={picked?.id === it.id} canChoose={canChoose} onChoose={() => choose(it)} onOpen={() => setOpen(it)} />)}</div>}
        {state.next && <Button type="button" variant="secondary" className="self-center" loading={state.more} onClick={() => ctx.more(sid)} data-testid="result-more">Xem thêm</Button>}
      </div>
    );
  }
  return (
    <div ref={box} className="min-w-0" data-testid="result-block" data-result={block.id} data-state={state.status} data-display={display}>
      {body}
      <DetailSheet l={l} item={open} onClose={() => setOpen(null)} />
    </div>
  );
}

// ---------- a choice question that takes its choices from a source ----------
export function SourceChoice({ id, value, set, sid, fieldKey, label }: { id: string; value: unknown; set: (v: unknown) => void; sid: string; fieldKey: string; label: string }) {
  const ctx = useContext(SourcesContext);
  const state = ctx?.states[sid] ?? IDLE;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const all = useMemo(() => { const out: string[] = []; for (const i of state.items) { const v = i.values[fieldKey]; const t = Array.isArray(v) ? v.join(", ") : v === null || v === undefined ? "" : String(v); if (t && !out.includes(t)) out.push(t); } return out; }, [state.items, fieldKey]);
  const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/đ/gi, "d").toLowerCase();
  const shown = all.filter((t) => fold(t).includes(fold(q.trim())));
  const text = typeof value === "string" ? value : "";
  const note = state.status === "loading" ? "Đang tải…" : state.status === "idle" ? "Điền các câu phía trên để có danh sách." : state.status === "error" || state.status === "limited" ? state.message : all.length === 0 ? "Không có lựa chọn." : null;
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setQ(""); }} label={label} width="w-[var(--radix-popover-trigger-width)]" className="p-2"
      trigger={
        <button type="button" id={id} data-testid="source-choice" aria-haspopup="listbox" className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border border-border bg-card px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary">
          <span className={cn("min-w-0 flex-1 truncate", !text && "text-faint")}>{text || "Chọn…"}</span>
          <ChevronDown size={14} className="shrink-0 text-muted-foreground" aria-hidden />
        </button>
      }>
      <div className="flex flex-col gap-2">
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm…" aria-label="Tìm lựa chọn" data-testid="source-choice-search" />
        {note && <p className="m-0 px-1 py-2 text-sm text-muted-foreground">{note}</p>}
        <ul role="listbox" aria-label={label} className="m-0 flex max-h-60 list-none flex-col overflow-y-auto p-0">
          {shown.map((t) => (
            <li key={t} role="option" aria-selected={t === text}>
              <button type="button" data-testid="source-choice-option" onClick={() => { set(t === text ? "" : t); setOpen(false); }} className={cn("flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-muted", t === text && "bg-primary-soft font-semibold text-primary")}>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t}</span>{t === text && <Check size={14} aria-hidden />}
              </button>
            </li>
          ))}
          {all.length > 0 && shown.length === 0 && <li className="px-2 py-2 text-sm text-muted-foreground">Không tìm thấy.</li>}
        </ul>
      </div>
    </Popover>
  );
}
