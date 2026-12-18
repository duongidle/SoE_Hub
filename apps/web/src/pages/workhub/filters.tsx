import type { FilterNode } from "@soe/shared";
import { Filter, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, Input, Select } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { errorMessage } from "@/components/ui/form";
import { api, qs } from "@/lib/api";
import { cn } from "@/lib/utils";
import { parseExpr, useFilterCount, useFilterExpr, useFolders, useMyLists, usePeopleByIds, useTags, type ParseOut } from "./api";
import { PersonSelect } from "./fields";
import { PathIcon, PATHS } from "./mock-icons";
import {
  advColumns, countConds, draftId, draftToFilter, emptyDraft, filterKey, filterToDraft, listOp, newCond, noValueOp, opLabel, opsOf, splitAtError, wantedValues,
  type AdvColumn, type AdvOp, type DraftCond, type DraftGroup,
} from "./filter-model";
import type { FieldOut } from "./types";

type Change = (id: string, fn: (n: DraftCond | DraftGroup) => DraftCond | DraftGroup | null) => void;

/** A small text button of the filter box (add a condition, add a group, switch to the expression). */
const LINK_BTN = "!min-h-7 !px-2 text-[13px] !font-normal text-primary";
/** The box is small: 32px fields, 13px text (from the small screens up; the phone keeps its bigger touch size). */
const COMPACT = "text-[13px] sm:[&_select]:!min-h-8 sm:[&_select]:!h-8 sm:[&_select]:!text-[13px] sm:[&_input:not([type=checkbox])]:!min-h-8 sm:[&_input:not([type=checkbox])]:!h-8 sm:[&_input:not([type=checkbox])]:!text-[13px] sm:[&_button]:!min-h-8";

const DATE_HINTS = ["hôm nay", "mai", "hôm qua", "7d", "-7d", "2w"];

/** The box(es) of the value of one condition, by the kind of its column. People are chosen from the tree ("Tôi" is stored as "me", so a saved filter stays mine), lists, folders and tags from what the person sees. */
function ValueBoxes({ col, cond, set, meId, names }: { col: AdvColumn; cond: DraftCond; set: (v: string[]) => void; meId: string; names: Map<string, string> }) {
  const lists = useMyLists();
  const folders = useFolders();
  const tags = useTags("", col.kind === "tag");
  const need = wantedValues(cond.op);
  if (need === 0) return null;
  const v = cond.values;
  const text = (i: number, ph: string, mode?: "decimal") => (
    <Input key={i} aria-label={need === 2 ? (i === 0 ? "Từ" : "Đến") : "Giá trị"} className="!w-32 max-w-full" inputMode={mode} placeholder={ph} value={v[i] ?? ""} autoComplete="off"
      list={col.kind === "date" ? "adv-date-hints" : undefined} onChange={(e) => { const n = [...v]; n[i] = e.target.value; while (n.length < (need === "many" ? 1 : need)) n.push(""); set(n); }} />
  );
  if (col.kind === "bool") return <Select aria-label="Giá trị" className="!w-28" value={v[0] === "false" ? "false" : "true"} onChange={(e) => set([e.target.value])}><option value="true">Có</option><option value="false">Không</option></Select>;
  if (col.kind === "person") {
    const id = v[0];
    return (
      <PersonSelect label="Chọn người" meId={meId} onPick={(p) => set(p ? [p.id === meId ? "me" : p.id] : [])}
        trigger={<Button variant="secondary" className="max-w-44 !justify-start" aria-label="Chọn người"><span className="truncate">{id ? (id === "me" ? "Tôi" : (names.get(id) ?? id)) : "Chọn người"}</span></Button>} />
    );
  }
  const optionsOf = (): { value: string; label: string }[] =>
    col.kind === "list" ? (lists.data ?? []).map((l) => ({ value: l.id, label: l.name })) : col.kind === "folder" ? (folders.data ?? []).map((f) => ({ value: f.id, label: f.name })) : col.kind === "tag" ? (tags.data ?? []).map((t) => ({ value: t.id, label: t.path })) : (col.options ?? []);
  if (col.kind === "enum" || col.kind === "list" || col.kind === "folder" || col.kind === "tag") {
    const options = optionsOf();
    if (need === "many") {
      return (
        <fieldset className="contain-scroll-y flex max-h-40 w-full flex-col gap-1 overflow-y-auto rounded-lg border border-border-soft p-2">
          <legend className="px-1 text-xs text-muted-foreground">Chọn một hoặc nhiều</legend>
          {options.length === 0 && <span className="text-muted-foreground">Chưa có lựa chọn nào.</span>}
          {options.map((o) => (
            <label key={o.value} className="flex min-h-11 items-center gap-2 [overflow-wrap:anywhere] sm:min-h-8">
              <input type="checkbox" className="size-4 shrink-0" checked={v.includes(o.value)} onChange={(e) => set(e.target.checked ? [...v, o.value] : v.filter((x) => x !== o.value))} />
              {o.label}
            </label>
          ))}
        </fieldset>
      );
    }
    return (
      <Select aria-label="Giá trị" className="!w-32 max-w-full" value={v[0] ?? ""} onChange={(e) => set(e.target.value ? [e.target.value] : [])}>
        <option value="">Chọn…</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </Select>
    );
  }
  if (col.kind === "date") return <>{text(0, "hôm nay, mai, 7d, 31/12")}{need === 2 && text(1, "đến")}<datalist id="adv-date-hints">{DATE_HINTS.map((h) => <option key={h} value={h} />)}</datalist></>;
  if (col.kind === "number") return <>{text(0, col.key === "estimate" ? "phút hoặc 1.5h" : "Số", "decimal")}{need === 2 && text(1, "đến", "decimal")}</>;
  return text(0, col.kind === "section" ? "Tên nhóm công việc" : "Nhập giá trị");
}

function CondRow({ cond, cols, onChange, meId, names, depth = 0 }: { depth?: number; cond: DraftCond; cols: AdvColumn[]; onChange: Change; meId: string; names: Map<string, string> }) {
  const col = cols.find((c) => c.key === cond.field);
  const set = (patch: Partial<DraftCond>) => onChange(cond.id, (n) => ({ ...(n as DraftCond), ...patch }));
  const pick = (key: string) => { const c = cols.find((x) => x.key === key); if (c) onChange(cond.id, () => ({ ...newCond(c), id: cond.id })); };
  const dead = !col;
  return (
    <div className="flex flex-col gap-1" data-testid="adv-cond">
      <div className={cn("flex items-center gap-2", depth > 0 ? "flex-nowrap [&_select]:!w-28 [&_select]:min-w-0 [&_input:not([type=checkbox])]:!w-28 [&_input:not([type=checkbox])]:min-w-0" : "flex-wrap")}>
        <Select aria-label="Cột" className={cn("!w-32 max-w-full", dead && "border-bad text-bad")} value={cond.field} onChange={(e) => pick(e.target.value)}>
          {dead && <option value={cond.field}>Cột đã bị xoá</option>}
          {cols.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
        </Select>
        {col && (
          <Select aria-label="Điều kiện" className="!w-32 max-w-full" value={cond.op} onChange={(e) => {
            const op = e.target.value as AdvOp;
            const w = wantedValues(op);
            set({ op, values: w === 0 ? [] : w === "many" ? cond.values : cond.values.slice(0, w) });
          }}>
            {opsOf(col).map((o) => <option key={o} value={o}>{opLabel(col, o)}</option>)}
          </Select>
        )}
        {col && <ValueBoxes col={col} cond={cond} set={(values) => set({ values })} meId={meId} names={names} />}
        <Button variant="ghost" className="ml-auto !px-2" aria-label="Xoá điều kiện" onClick={() => onChange(cond.id, () => null)}><Trash2 size={16} aria-hidden /></Button>
      </div>
      {dead && <p role="alert" className="text-xs text-bad">Cột này không còn nên điều kiện không có tác dụng. Chọn cột khác hoặc xoá điều kiện.</p>}
    </div>
  );
}

function GroupBox({ node, depth, cols, onChange, meId, names, trailing }: { node: DraftGroup; depth: number; cols: AdvColumn[]; onChange: Change; meId: string; names: Map<string, string>; /** At the end of the row of add buttons (the switch to the typed expression). */ trailing?: React.ReactNode }) {
  const add = (child: DraftCond | DraftGroup) => onChange(node.id, (n) => ({ ...(n as DraftGroup), items: [...(n as DraftGroup).items, child] }));
  return (
    <div className={cn("flex flex-col gap-2", depth > 0 && "rounded-lg border border-border-soft p-2")} data-testid={depth > 0 ? "adv-subgroup" : "adv-group"}>
      {node.items.length >= 2 && (
        <div className="flex flex-wrap items-center gap-2">
          {node.items.length >= 2 && (
            <>
              <span className="text-muted-foreground">Thoả</span>
              <Segmented label="Cách ghép các điều kiện" role="radio" value={node.mode} onChange={(m) => onChange(node.id, (n) => ({ ...(n as DraftGroup), mode: m }))} items={[{ value: "and", label: "tất cả" }, { value: "or", label: "một trong" }]} />
              <span className="text-muted-foreground">các điều kiện sau</span>
            </>
          )}
        </div>
      )}
      {node.items.map((c) => (c.kind === "group" ? <GroupBox key={c.id} node={c} depth={depth + 1} cols={cols} onChange={onChange} meId={meId} names={names} /> : <CondRow key={c.id} depth={depth} cond={c} cols={cols} onChange={onChange} meId={meId} names={names} />))}
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" className={LINK_BTN} aria-label="Thêm điều kiện" onClick={() => add(newCond(cols[0]!))}>+ Điều kiện</Button>
        {depth === 0 && <Button variant="ghost" className={LINK_BTN} aria-label="Thêm nhóm" onClick={() => add({ kind: "group", id: draftId(), mode: node.mode === "and" ? "or" : "and", items: [newCond(cols[0]!)] })}>+ Nhóm</Button>}
        {trailing && <span className="ml-auto">{trailing}</span>}
        {depth > 0 && <Button variant="ghost" className="ml-auto !px-2" aria-label="Xoá nhóm điều kiện" onClick={() => onChange(node.id, () => null)}><Trash2 size={16} aria-hidden /></Button>}
      </div>
    </div>
  );
}

/** The expression with the wrong part underlined, and what is wrong. */
export function ExprError({ expr, error }: { expr: string; error: NonNullable<ParseOut["error"]> }) {
  const s = splitAtError(expr, error.pos, error.len);
  return (
    <div role="alert" className="flex flex-col gap-1 text-xs" data-testid="adv-expr-error">
      {s.bad && <code className="break-all rounded bg-muted px-2 py-1">{s.before}<mark className="rounded-sm bg-bad/15 text-bad underline decoration-wavy underline-offset-2" data-testid="adv-expr-bad">{s.bad}</mark>{s.after}</code>}
      <span className="text-bad">{error.message}</span>
    </div>
  );
}

function useDraftNames(draft: DraftGroup, cols: AdvColumn[]): Map<string, string> {
  const ids: string[] = [];
  const people = new Set(cols.filter((c) => c.kind === "person").map((c) => c.key));
  const walk = (g: DraftGroup) => g.items.forEach((i) => (i.kind === "group" ? walk(i) : people.has(i.field) && ids.push(...i.values.filter((x) => x !== "me"))));
  walk(draft);
  const m = usePeopleByIds(ids);
  return useMemo(() => new Map([...m].map(([k, p]) => [k, p.full_name] as const)), [m]);
}

/**
 * The advanced filter (design 9.5): conditions joined by "tất cả" or "một trong" with one level of groups, or the same filter typed as an expression; both give one `FilterNode`.
 * The person sees how many tasks it lets through before applying it. `value` is the filter in force; "Áp dụng" hands the new one to `onChange`.
 */
export function AdvancedFilter({ value, onChange, fields, listId, status = "open", meId, onSave, head, iconOnly, otherActive }: { value: FilterNode | undefined; onChange: (n: FilterNode | undefined) => void; fields: readonly FieldOut[]; listId?: string; status?: string; meId: string; onSave?: (n: FilterNode) => void; /** Quick filters (name, priority, status) shown on top of the panel. */ head?: React.ReactNode; /** The trigger is the funnel icon of the screen header (a dot says a filter is on). */ iconOnly?: boolean; /** A filter outside the panel is on (the dot of the icon). */ otherActive?: boolean }) {
  const [open, setOpen] = useState(false);
  const cols = useMemo(() => advColumns(fields), [fields]);
  const [draft, setDraft] = useState<DraftGroup>(() => filterToDraft(value));
  const [mode, setMode] = useState<"tree" | "expr">("tree");
  const [expr, setExpr] = useState("");
  const [parsed, setParsed] = useState<ParseOut | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const names = useDraftNames(draft, cols);

  const reset = () => { setDraft(filterToDraft(value)); setMode("tree"); setExpr(""); setParsed(null); setProblem(null); };
  const node: FilterNode | undefined = mode === "tree" ? draftToFilter(draft, cols) : expr.trim() && parsed?.ok ? parsed.filter : undefined;

  // The typed expression is read by the server a moment after the last key; the answer says where it is wrong.
  useEffect(() => {
    if (mode !== "expr" || !expr.trim()) return;
    let alive = true;
    const t = setTimeout(() => { parseExpr(expr).then((r) => alive && setParsed(r)).catch((e) => alive && setParsed({ ok: false, error: { message: errorMessage(e), pos: null, len: null } })); }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [expr, mode]);

  const count = useFilterCount(node, { listId, status }, open && (mode === "tree" || !!parsed?.ok || !expr.trim()));

  const change: Change = (id, fn) => {
    const walk = (g: DraftGroup): DraftGroup => ({ ...g, items: g.items.flatMap((it): (DraftCond | DraftGroup)[] => { const r = it.id === id ? fn(it) : it; if (!r) return []; return [r.kind === "group" ? walk(r) : r]; }) });
    setDraft((d) => (d.id === id ? ((fn(d) as DraftGroup) ?? d) : walk(d)));
  };

  const toExpr = async () => {
    setProblem(null);
    const n = draftToFilter(draft, cols);
    if (!n) { setExpr(""); setParsed(null); setMode("expr"); return; }
    try { const r = await api<{ expr: string }>("GET", `/workspace/filters/format${qs({ filter: n })}`); setExpr(r.expr); setParsed(null); setMode("expr"); } catch (e) { setProblem(errorMessage(e)); }
  };
  const toTree = () => {
    if (expr.trim() && !parsed?.ok) { setProblem(parsed?.error ? "Sửa lỗi trong biểu thức trước khi chuyển sang dạng điều kiện." : "Đợi biểu thức được đọc xong."); return; }
    setProblem(null);
    setDraft(filterToDraft(expr.trim() ? parsed!.filter : undefined));
    setMode("tree");
  };
  const apply = () => { onChange(node); setOpen(false); };
  const used = countConds(value);

  return (
    <Popover label="Bộ lọc nâng cao" open={open} onOpenChange={(o) => { if (o) reset(); setOpen(o); }} width={mode === "expr" || draft.items.length > 0 ? "w-[min(32.5rem,calc(100vw-1rem))]" : "w-[min(22.5rem,calc(100vw-1rem))]"} modal
      trigger={iconOnly
        ? <Button variant="ghost" className="relative !px-2 text-muted-foreground" aria-label="Bộ lọc nâng cao" title="Lọc việc" data-testid="adv-filter-btn"><PathIcon d={PATHS.filter} size={16} stroke={2} />{(used > 0 || otherActive) && <span aria-hidden className="absolute right-1 top-1 size-2 rounded-full bg-primary" />}</Button>
        : <Button variant="secondary" data-testid="adv-filter-btn"><Filter size={15} aria-hidden /> Bộ lọc nâng cao{used > 0 && <Badge tone="primary" className="ml-1 tabular-nums">{used}</Badge>}</Button>}>
      <div className={cn("flex flex-col gap-2.5", COMPACT)} data-testid="adv-filter">
        {head && <div className="grid grid-cols-2 items-center gap-2 border-b border-border-soft pb-2.5 [&>*:first-child]:col-span-2 [&>*:first-child]:!w-full [&>*:first-child]:!max-w-none" data-testid="screen-tools">{head}</div>}
        {mode === "tree" ? (
          <GroupBox node={draft} depth={0} cols={cols} onChange={change} meId={meId} names={names} trailing={<Button variant="ghost" className={LINK_BTN} onClick={() => void toExpr()} data-testid="adv-tab-expr">Biểu thức</Button>} />
        ) : (
          <div className="flex flex-col gap-2">
            <Button variant="ghost" className={cn(LINK_BTN, "self-end")} onClick={() => toTree()} data-testid="adv-tab-tree">Điều kiện</Button>
            <Input aria-label="Biểu thức lọc" data-testid="adv-expr" value={expr} onChange={(e) => setExpr(e.target.value)} placeholder="ưu tiên = Cao AND (tag ~ khách OR hạn < 7d)" autoComplete="off" spellCheck={false} />
            {parsed && !parsed.ok && parsed.error && <ExprError expr={expr} error={parsed.error} />}
            <p className="text-xs text-muted-foreground">Nối bằng AND, OR và ngoặc. Phép: = != &lt; &lt;= &gt; &gt;= ~ in between. Người: tên hoặc tôi. Ngày: hôm nay, mai, 7d, 31/12.</p>
          </div>
        )}
        {problem && <p role="alert" className="text-xs text-bad">{problem}</p>}
        <div className="flex flex-wrap items-center gap-2 border-t border-border-soft pt-2.5">
          <span className="text-sm tabular-nums text-muted-foreground" data-testid="adv-count" aria-live="polite">{count.data === undefined ? (count.isError ? "Không đếm được" : "…") : `${count.data} việc khớp`}</span>
          <span className="ml-auto flex flex-wrap gap-2">
            {onSave && node && <Button variant="ghost" className={LINK_BTN} onClick={() => { setOpen(false); onSave(node); }}>Lưu thành bộ lọc…</Button>}
            {(value || node) && <Button variant="ghost" className={LINK_BTN} onClick={() => { onChange(undefined); setOpen(false); }}>Xoá bộ lọc</Button>}
            <Button className="!min-h-8 !px-3 text-[13px]" onClick={apply} disabled={mode === "expr" && !!expr.trim() && !parsed?.ok} data-testid="adv-apply">Áp dụng</Button>
          </span>
        </div>
      </div>
    </Popover>
  );
}

/** The filter in force as a chip with its expression, and a button to drop it. */
export function AdvancedChip({ value, onClear }: { value: FilterNode | undefined; onClear: () => void }) {
  const e = useFilterExpr(value);
  if (!value) return null;
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-1 pl-3 pr-1 text-xs" data-testid="adv-chip" title={e.data}>
      <span className="truncate">{e.data ?? "Bộ lọc nâng cao"}</span>
      <button type="button" aria-label="Bỏ bộ lọc nâng cao" className="grid size-5 shrink-0 place-items-center rounded-full hover:bg-border" onClick={onClear}><X size={12} aria-hidden /></button>
    </span>
  );
}

export { emptyDraft, filterKey, noValueOp, listOp };
