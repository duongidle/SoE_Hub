import { ArrowDown, ArrowUp, Columns3, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, errorMessage } from "@/components/ui/form";
import { Popover } from "@/components/ui/popover";
import { EmptyState, FilteredEmptyState } from "@/components/ui/states";
import type { FilterNode } from "@soe/shared";
import { useAct, patch, put, taskPath, useFieldValueMaps, useTaskTotals } from "../api";
import { useTaskActions } from "../actions-context";
import { type CellEdit } from "@/lib/datahub/session";
import { EditRefused } from "@/lib/datahub/session";
import type { TableSession } from "@/lib/datahub/session";
import type { Column, Row, TableDetail } from "@/lib/datahub/types";
import { lookupPeople } from "@/lib/datahub/api";
import { formatNumber } from "@soe/shared";
import { TableGrid, type GridApi } from "../../datahub/grid";
import type { GridView } from "../../datahub/table-view";
import { isOpenStatus } from "../model";
import type { FieldOut, ListDetail, Task } from "../types";
import { decideDueEdit } from "./drag-rules";
import type { TaskMoves } from "./moves";
import { allColumns, columnLocks, FIELD_PREFIX, chosenColumns, choiceKey, totalSpecs, readChoice, sortRows, taskRow, totalText, CLOSED_REASON, type TableChoice } from "./table-model";

// ---- the bridge between tasks and the grid of Datahub ---------------------------------------------------------------------------------------------
// TableGrid reads its rows from a `TableSession` (a RowsStore that fetches blocks of a Datahub table) and writes through it. A list of tasks is not a table,
// so these two small objects have the same surface the grid uses but hold the rows in memory and write with the commands of the task. The grid itself,
// its cells, columns, selection, copy and paste are the ones of Datahub.

/** Rows held in memory: all of them are "loaded", positions never move under the grid except when the list itself changes. */
class TaskStore {
  rows: Row[] = [];
  version = 0;
  total: number | null = 0;
  status = "ready" as const;
  private index = new Map<string, number>();
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getVersion = (): number => this.version;
  set(rows: Row[]): void {
    this.rows = rows;
    this.total = rows.length;
    this.index = new Map(rows.map((r, i) => [r.id, i]));
    this.version++;
    this.listeners.forEach((f) => f());
  }
  get count(): number { return this.rows.length; }
  get known(): boolean { return true; }
  rowAt = (i: number): Row | undefined => this.rows[i];
  get(id: string): Row | undefined { const i = this.index.get(id); return i === undefined ? undefined : this.rows[i]; }
  indexOf(id: string): number { return this.index.get(id) ?? -1; }
  adopt(): void { /* every row is loaded */ }
  want(): void { /* nothing to read */ }
  sync(): Promise<void> { return Promise.resolve(); }
  pendingIn(): number { return 0; }
  patch(rows: Row[]): number[] { const at = rows.map((r) => this.index.get(r.id)).filter((i): i is number => i !== undefined); if (at.length) { this.version++; this.listeners.forEach((f) => f()); } return at; }
  loadedCount(): number { return this.rows.length; }
}

/** Names of people for the cells of a person field: asked in groups, answered once. */
class TaskLabels {
  readonly people = new Map<string, string>();
  readonly emails = new Map<string, string>();
  readonly shown = this.people;
  readonly linked = new Map<string, string>();
  readonly noAccess = new Set<string>();
  private asked = new Set<string>();
  private want = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  wantPerson(id: string): void {
    if (this.people.has(id) || this.asked.has(id)) return;
    this.asked.add(id);
    this.want.add(id);
    if (!this.timer) this.timer = setTimeout(() => void this.flush(), 80);
  }
  wantLinked(): void { /* a task field has no linked rows */ }
  learnPerson(id: string, name: string): void { this.people.set(id, name); }
  learnLinked(id: string, label: string): void { this.linked.set(id, label); }
  private async flush(): Promise<void> {
    this.timer = null;
    const ids = [...this.want];
    this.want = new Set();
    try {
      const list = await lookupPeople({ ids });
      list.forEach((p) => this.people.set(p.id, p.full_name));
    } catch {
      ids.forEach((x) => this.asked.delete(x));
    }
    ids.filter((x) => !this.people.has(x)).forEach((x) => this.people.set(x, "—"));
    this.listeners.forEach((f) => f());
  }
}

/** What the session needs from the screen to turn a cell edit into a command; replaced at every render so it never holds an old task. */
interface Bind { tasks: ReadonlyMap<string, Task>; act: ReturnType<typeof useAct>; moves: TaskMoves; me: string }

class TaskSession {
  readonly store = new TaskStore();
  readonly labels = new TaskLabels();
  readonly query = {};
  readonly grouped = false;
  readonly layout = null;
  table: Pick<TableDetail, "id" | "columns"> & { members_bulk_create: false } = { id: "ws-tasks", columns: [], members_bulk_create: false };
  bind: Bind | null = null;
  /** Gives the session the newest tasks, commands and columns; the returned function is for the effect cleanup (nothing to undo). */
  attach(bind: Bind, columns: Column[]): () => void {
    this.bind = bind;
    this.table = { ...this.table, columns };
    return () => undefined;
  }
  get lineCount(): number { return this.store.count; }
  subscribeLayout = (): (() => void) => () => undefined;
  getLayoutVersion = (): number => 0;
  toggleGroup(): void { /* no groups in the Bảng */ }
  push(): void { /* undo is not kept for task edits (the history of the task has them) */ }
  async explain(e: unknown): Promise<string> { return e instanceof EditRefused ? e.message : errorMessage(e); }
  async doCreate(): Promise<never> { throw new EditRefused("Thêm việc bằng ô nhập nhanh phía trên, không thêm bằng cách dán dòng."); }
  async doEdits(edits: CellEdit[]): Promise<null> { await this.edit(edits); return null; }

  /** One command per task: the cells of a task that change together go in one update (one version check). */
  async edit(edits: CellEdit[]): Promise<number> {
    const b = this.bind;
    if (!b) return 0;
    const byTask = new Map<string, CellEdit[]>();
    for (const e of edits) (byTask.get(e.rowId) ?? byTask.set(e.rowId, []).get(e.rowId)!).push(e);
    for (const [id, list] of byTask) {
      const t = b.tasks.get(id);
      if (!t) throw new EditRefused("Việc này chưa được tải.");
      if (!isOpenStatus(t.status)) throw new EditRefused(CLOSED_REASON);
      const body: Record<string, unknown> = {};
      const fields: Record<string, unknown> = {};
      for (const e of list) {
        const v = e.value ?? null;
        if (e.key === "name") {
          const name = String(v ?? "").trim();
          if (!name) throw new EditRefused("Tên việc không được để trống.");
          if (name !== t.name) body.name = name;
        } else if (e.key === "priority") body.priority = v;
        else if (e.key === "section") body.section_id = v;
        else if (e.key === "estimate_min") {
          if (v !== null && (typeof v !== "number" || v < 0)) throw new EditRefused("Giờ dự kiến là số phút, không âm.");
          body.estimate_min = v === null ? null : Math.round(v as number);
        } else if (e.key === "due_date") {
          const d = decideDueEdit(t, v as string | null, b.me);
          if (d.kind === "request_due") b.moves.askDue(t, d.date);
          else if (d.kind === "set") body.due_date = d.due_date;
        } else if (e.key.startsWith(FIELD_PREFIX)) fields[e.key.slice(FIELD_PREFIX.length)] = v;
        else throw new EditRefused("Cột này không sửa được trong bảng.");
      }
      if (Object.keys(body).length > 0) await b.act(() => patch(taskPath(t.id), { ...body, version: t.version }));
      if (Object.keys(fields).length > 0) await b.act(() => put(taskPath(t.id, "/fields"), { values: fields }));
    }
    return edits.length;
  }
}

/**
 * Bảng (design 9.2): one line per task, the columns a person picks (the fixed ones of a task and the custom fields of the list), typed into in place. It is the Datahub grid fed
 * with tasks: sort and pin come from its column menu, the totals of the number columns sit under it. The choice of columns is kept per person and list in this browser.
 */
export function TaskTable({ list, rows, me, moves, onOpen, fields, filtered, onClear, applied, onChoice, totalsQuery }: {
  list: ListDetail; rows: Task[]; me: string; moves: TaskMoves; onOpen: (id: string) => void; fields: FieldOut[]; truncated: boolean; filtered: boolean; onClear: () => void;
  /** A saved view applied from outside: its columns and sort replace the working choice (each application has its own `n`). */
  applied?: { cols: string[] | null; sort: string | null; n: number } | null;
  /** Tells the page what is chosen now, so a saved view can keep it. */
  onChoice?: (c: TableChoice) => void;
  /** The filters of the screen, for the totals the server adds up. */
  totalsQuery: { listId: string; status: string; text: string; priority: string; adv?: FilterNode };
}) {
  const act = useAct();
  const storeKey = choiceKey(me, list.id);
  const [choice, setChoice] = useState<TableChoice>(() => readChoice(localStorage.getItem(storeKey)));
  const update = useCallback((next: TableChoice) => { setChoice(next); localStorage.setItem(storeKey, JSON.stringify(next)); }, [storeKey]);
  useEffect(() => { onChoice?.(choice); }, [choice, onChoice]);
  const lastApplied = useRef<number | null>(null);
  useEffect(() => {
    if (!applied || lastApplied.current === applied.n) return;
    lastApplied.current = applied.n;
    const [key, dir] = (applied.sort ?? "").split(":");
    const sort: TableChoice["sort"] = key && (dir === "asc" || dir === "desc") ? { key, dir } : null;
    const known = new Set(allColumns(list.sections, fields).map((c) => c.key));
    const cols = (applied.cols ?? choice.cols).filter((k) => known.has(k));
    update({ ...choice, cols: cols.length > 0 ? cols : choice.cols, sort });
  }, [applied]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => allColumns(list.sections, fields), [list.sections, fields]);
  const cols = useMemo(() => chosenColumns(all, choice.cols), [all, choice.cols]);
  const fieldIds = useMemo(() => cols.filter((c) => c.key.startsWith(FIELD_PREFIX)).map((c) => c.key.slice(FIELD_PREFIX.length)), [cols]);
  const fv = useFieldValueMaps(fieldIds, list.id);

  const session = useMemo(() => new TaskSession(), [list.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const tasks = useMemo(() => new Map(rows.map((t) => [t.id, t] as const)), [rows]);
  // What the session writes with is the newest tasks and commands (set after the render, before any edit can happen).
  useEffect(() => session.attach({ tasks, act, moves, me }, cols), [session, tasks, act, moves, me, cols]);

  const sections = useMemo(() => new Map(list.sections.map((s) => [s.id, s.name] as const)), [list.sections]);
  const sortCol = choice.sort ? all.find((c) => c.key === choice.sort!.key) : undefined;
  const locks = useMemo(() => columnLocks(fields), [fields]);
  const lines = useMemo(() => {
    const made = rows.map((t) => taskRow(t, { locks, sections, values: fv.values }));
    return sortCol ? sortRows(made, sortCol, choice.sort!.dir) : made;
  }, [rows, locks, sections, fv.values, sortCol, choice.sort]);
  useEffect(() => { session.store.set(lines); }, [session, lines]);
  const specs = useMemo(() => totalSpecs(cols), [cols]);
  const sums = useTaskTotals(specs.map((s) => s.field), totalsQuery);
  const totals = useMemo(() => specs.map((s) => ({ key: s.key, name: s.name, sum: sums.data?.values.find((v) => v.field === s.field)?.value ?? 0 })), [specs, sums.data]);
  const act2 = useTaskActions();
  const onSelect = useCallback((ids: string[]) => act2?.replace(ids), [act2]);

  const level = list.status === "active" || list.status === "paused" ? "edit_data" : "view";
  const apiRef = useRef<GridApi | null>(null);
  const noop = useCallback(() => undefined, []);
  const view: GridView = useMemo(() => ({
    columns: cols,
    frozen: Math.min(choice.frozen, cols.length),
    widths: choice.widths,
    rowHeight: 34,
    tall: false,
    colors: [],
    onWidth: (key, width) => update({ ...choice, widths: { ...choice.widths, [key]: width } }),
    onMove: (key, to) => {
      const next = cols.map((c) => c.key);
      const from = next.indexOf(key);
      if (from < 0 || from === to) return;
      next.splice(to, 0, next.splice(from, 1)[0]!);
      update({ ...choice, cols: next });
    },
    canEditColumns: false,
    canEditColumn: () => false,
    layerTag: () => null,
    inTemplate: () => false,
    onGroupState: noop,
    initialGroups: { collapsed: false, toggled: [] },
    noGroup: true,
    onHeaderAction: (key, action) => {
      const at = cols.findIndex((c) => c.key === key);
      if (action === "asc" || action === "desc") update({ ...choice, sort: { key, dir: action } });
      else if (action === "freeze") update({ ...choice, frozen: at + 1 });
      else if (action === "unfreeze") update({ ...choice, frozen: 0 });
      else if (action === "hide") update({ ...choice, cols: choice.cols.filter((k) => k !== key), frozen: Math.min(choice.frozen, Math.max(0, choice.cols.length - 1)) });
    },
  }), [cols, choice, update, noop]);

  const toggleCol = (key: string, on: boolean) => update({ ...choice, cols: on ? [...choice.cols, key] : choice.cols.filter((k) => k !== key) });
  const ctx = { people: session.labels.people, linked: session.labels.linked, noAccess: session.labels.noAccess };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="task-table">
      <div className="flex flex-wrap items-center gap-2">
        <Popover label="Chọn cột" width="w-72" trigger={<Button variant="secondary" data-testid="table-columns"><Columns3 size={15} aria-hidden /> Cột hiển thị {cols.length}</Button>}>
          <div className="flex flex-col" data-testid="table-column-list">
            {all.map((c) => {
              const on = choice.cols.includes(c.key);
              return (
                <label key={c.key} className="flex min-h-11 cursor-pointer items-center gap-2 rounded px-1 hover:bg-muted sm:min-h-9">
                  <input type="checkbox" checked={on} disabled={on && choice.cols.length <= 1} onChange={(e) => toggleCol(c.key, e.target.checked)} className="size-4 accent-[var(--primary)]" />
                  <span className="truncate">{c.name}</span>
                </label>
              );
            })}
          </div>
        </Popover>
        {choice.sort && sortCol && (
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-1 text-xs" data-testid="table-sort">
            {choice.sort.dir === "asc" ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />} {sortCol.name}
            <button type="button" aria-label="Bỏ sắp xếp" className="grid size-5 place-items-center rounded-full hover:bg-border" onClick={() => update({ ...choice, sort: null })}><X size={12} aria-hidden /></button>
          </span>
        )}
      </div>
      {lines.length === 0 ? (
        filtered ? <FilteredEmptyState onClear={onClear} /> : <EmptyState title="List này chưa có việc" />
      ) : (
        <TableGrid session={session as unknown as TableSession} level={level} view={view} onOpenRow={onOpen} onSelection={onSelect} onRowMenu={(id, at) => { const task = tasks.get(id); if (task) act2?.openMenu(task, at); }} apiRef={apiRef} onAddRow={async () => undefined} noAdd />
      )}
      {totals.length > 0 && lines.length > 0 && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" data-testid="table-totals">
          {totals.map((t) => { const col = cols.find((c) => c.key === t.key)!; return <span key={t.key}><span>{t.name}:</span> <strong className="tabular-nums text-foreground">{totalText(col, t.sum, ctx)}</strong></span>; })}
          <span className="text-faint">{`Tổng của ${formatNumber(sums.data?.count ?? lines.length)} việc theo bộ lọc.`}</span>
        </p>
      )}
    </div>
  );
}
