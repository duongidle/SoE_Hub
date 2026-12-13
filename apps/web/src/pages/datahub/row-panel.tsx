import { useInfiniteQuery } from "@tanstack/react-query";
import { formatDateTime, formatNumber, formatRelative } from "@soe/shared";
import { ArrowRight, ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Drawer } from "@/components/ui/drawer";
import { SaveStatus } from "@/components/ui/save-status";
import { Button, Input, Select, Textarea } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import { ErrorState } from "@/components/ui/states";
import { Tip } from "@/components/ui/tooltip";
import { fetchRowsByIds, getHistory } from "@/lib/datahub/api";
import { COMPUTED_TYPES, SYSTEM_TYPES, NO_ACCESS, cellError, cellValue, displayText, editText, ERROR_HELP, attrsOf, entriesOf, nameKey, optionsOf, parseCellText, PICKER_TYPES, pickerEditable, readOnlyReason, typeOf, type CellCtx } from "@/lib/datahub/cells";
import type { TableSession } from "@/lib/datahub/session";
import type { Column, Level, Row } from "@/lib/datahub/types";
import { cn } from "@/lib/utils";
import { AttachmentField } from "./attachment-field";
import { OriginLink } from "./merge-status";
import { PersonChip } from "@/components/ui/person";
import { OptionChip, PersonPicker, RatingPicker } from "./pickers";
import { RelationPicker } from "./relation-picker";
import { PeopleAttrsEditor } from "./people-attrs";
import { DealPaymentsPanel } from "../deal/payments";
import { RemindMeButton } from "../notify/reminders";
import { useMe } from "@/lib/session";
import { useComments, useRowTasks } from "../workhub/api";
import { Comments } from "../workhub/comments";
import { isOpenStatus } from "../workhub/model";
import { RowTasks } from "../workhub/row-tasks";

const OP_LABEL: Record<string, string> = { create: "Tạo dòng", update: "Sửa", delete: "Xoá vào thùng rác", restore: "Khôi phục", upsert: "Cập nhật" };
const VIA_LABEL: Record<string, string> = { web: "", api: "qua API", mcp: "qua AI", form: "qua form", import: "qua import", automation: "tự động", system: "hệ thống" };

function useLabels(session: TableSession) {
  const [, set] = useState(0);
  useEffect(() => session.labels.subscribe(() => set((v) => v + 1)), [session]);
  return session.labels;
}

/**
 * All columns of one row, editable by the same rules as the grid, and the history of changes. Opened from the grid
 * (Shift + Space, the "Chi tiết dòng" button). Each field saves when the person leaves it.
 */
export function RowPanel({ session, rowId, level, onClose, onNavigate }: { session: TableSession; rowId: string; level: Level; onClose: () => void; onNavigate?: (rowId: string) => void }) {
  const store = session.store;
  useSyncExternalStore(store.subscribe, store.getVersion);
  const labels = useLabels(session);
  const row = store.get(rowId);
  const [tab, setTab] = useState<"data" | "tasks" | "comments" | "history">("data");
  // Việc and Bình luận are Workhub's: they show for people who have it (not Guest, not Admin). The counts are read once the row is open.
  const me = useMe().data;
  const hasWork = !!me?.permissions.includes("workspace:task:read");
  const tasks = useRowTasks(session.table.id, rowId, hasWork);
  const commentsQ = useComments({ type: "row", id: rowId, tableId: session.table.id }, hasWork);
  const openTasks = tasks.rows.filter((t) => isOpenStatus(t.status)).length;
  const [loadError, setLoadError] = useState<unknown>(null);

  useEffect(() => {
    if (store.get(rowId)) return;
    fetchRowsByIds(session.table.id, [rowId])
      .then((r) => (r[0] ? store.adopt(r[0]) : setLoadError(new Error("Dòng này đã bị xoá hoặc bạn không còn quyền xem."))))
      .catch(setLoadError);
  }, [rowId, session, store]);

  const ctx: CellCtx = { people: labels.people, linked: labels.linked, noAccess: labels.noAccess };
  // Previous / next row in the order the grid shows (only rows already loaded).
  const pos = store.indexOf(rowId);
  const prev = pos > 0 ? store.rowAt(pos - 1) : undefined;
  const next = pos >= 0 ? store.rowAt(pos + 1) : undefined;
  const nav = (
    <span className="flex shrink-0 items-center">
      <Button variant="ghost" className="!px-2" aria-label="Dòng trước" disabled={!prev} onClick={() => prev && onNavigate?.(prev.id)}><ChevronUp size={18} aria-hidden /></Button>
      <Button variant="ghost" className="!px-2" aria-label="Dòng sau" disabled={!next} onClick={() => next && onNavigate?.(next.id)}><ChevronDown size={18} aria-hidden /></Button>
    </span>
  );
  const headerExtra = (
    <>
      <SaveStatus size="sm" />
      {onNavigate && nav}
      {row && <RemindMeButton object={{ type: session.table.role_set === "deals" ? "deal" : "row", id: rowId }} />}
    </>
  );
  const tabs = (
    <>
      {session.table.kind === "merged" && session.table.access === "owner" && <OriginLink tableId={session.table.id} rowId={rowId} />}
      <div role="tablist" aria-label="Chi tiết dòng" className="no-scrollbar flex gap-[22px] overflow-x-auto overflow-y-hidden border-b border-border-soft px-6">
        {(hasWork ? (["data", "tasks", "comments", "history"] as const) : (["data", "history"] as const)).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn("-mb-px shrink-0 whitespace-nowrap border-b-2 py-3 text-sm sm:py-2.5", tab === t ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground")}>
            {t === "data" ? "Thông tin" : t === "history" ? "Lịch sử thay đổi" : t === "tasks" ? "Việc" : "Bình luận"}
            {t === "tasks" && openTasks > 0 && <span className="ml-1.5 text-xs tabular-nums text-muted-foreground" data-testid="row-tasks-count">{openTasks}</span>}
            {t === "comments" && !!commentsQ.data?.total && <span className="ml-1.5 text-xs tabular-nums text-muted-foreground" data-testid="row-comments-count">{commentsQ.data.total}</span>}
          </button>
        ))}
      </div>
    </>
  );
  // Fields in two groups: the ones a person types, and the ones the system fills or calculates.
  const cols = session.table.columns;
  const own = cols.filter((c) => !isAuto(c));
  const auto = cols.filter(isAuto);
  // The main value of the row for the header: what the first column shows (the name of the deal, the person...).
  const first = cols[0];
  const mainText = row && first ? displayText(first, row, ctx).trim() : "";
  // The server computes "Cảnh báo com" (below the minimum, differs from the Request); the web only shows it.
  const warnCol = session.table.role_set === "deals" ? cols.find((c) => c.role === "canh_bao_com") : undefined;
  const comWarning = row && warnCol ? displayText(warnCol, row, ctx).trim() : "";
  const field = (c: Column) => <Field key={c.id} col={c} row={row!} level={level} session={session} ctx={ctx} />;
  return (
    <Drawer
      title={row?.row_no ? `Dòng #${row.row_no}` : "Chi tiết dòng"}
      titleNode={row?.row_no ? <><RowChip className="shrink-0 whitespace-nowrap bg-primary-soft font-medium text-primary tabular-nums">#{row.row_no}</RowChip>{mainText && <RowChip className="min-w-0 max-w-[16rem] border border-border-soft bg-card text-foreground"><span className="truncate">{mainText}</span></RowChip>}</> : undefined}
      open
      onClose={onClose}
      headerExtra={headerExtra}
      subHeader={tabs}
      footer={<div className="flex items-center justify-end gap-2"><Button variant="secondary" onClick={onClose}>Đóng</Button></div>}
    >
      {loadError ? (
        <ErrorState error={loadError} title="Không mở được dòng" />
      ) : !row ? (
        <div className="flex flex-col gap-4">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
      ) : tab === "data" ? (
        <div className="flex flex-col gap-4">
          {level === "view" && <p className="rounded-md bg-muted px-3 py-2 text-sm">Bạn chỉ có quyền xem bảng này.</p>}
          {comWarning && <p className="rounded-md border border-warn-border bg-warn-bg px-3 py-2 text-sm text-warn" role="status" data-testid="com-warning">{comWarning}</p>}
          {session.table.role_set === "deals" && <DealPaymentsPanel dealRow={row} dealsTableId={session.table.id} />}
          {own.length > 0 && <FieldGroup title={auto.length > 0 ? "Thông tin" : null}>{own.map(field)}</FieldGroup>}
          {auto.length > 0 && <FieldGroup title="Tự động tính">{auto.map(field)}</FieldGroup>}
          {cols.length === 0 && <p className="text-muted-foreground">Bảng chưa có cột nào.</p>}
        </div>
      ) : tab === "tasks" && hasWork ? (
        <RowTasks tableId={session.table.id} rowId={rowId} me={me!.user.id} />
      ) : tab === "comments" && hasWork ? (
        <Comments target={{ type: "row", id: rowId, tableId: session.table.id }} />
      ) : (
        <History session={session} rowId={rowId} ctx={ctx} />
      )}
    </Drawer>
  );
}

/** A small chip of the drawer header: 12px/600, rounded 8px (mockup: chip # dòng and chip giá trị chính). */
function RowChip({ className, children }: { className?: string; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium", className)}>{children}</span>;
}

/** Columns the system fills (formula, lookup, auto number, created/modified...). */
const isAuto = (c: Column) => !!c.autofill || COMPUTED_TYPES.has(c.type) || c.type === "auto_number" || SYSTEM_TYPES.has(c.type);

function FieldGroup({ title, children }: { title: string | null; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-[12px] border border-border-soft bg-muted/40 p-3">
      {title && <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>}
      {children}
    </section>
  );
}

function Field({ col, row, level, session, ctx }: { col: Column; row: Row; level: Level; session: TableSession; ctx: CellCtx }) {
  // Why this field cannot be typed into. A person who may only view gets one notice at the top of the panel, not one per field.
  const viewOnly = level === "view";
  const picker = PICKER_TYPES.has(col.type);
  const reason = viewOnly ? null : picker && pickerEditable(col, level) ? null : readOnlyReason(col, level, row);
  const type = typeOf(col);
  const value = cellValue(col, row);
  const err = cellError(col, value);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [person, setPerson] = useState(false);
  const [linking, setLinking] = useState(false);
  const stored = editText(col, row);
  // While the person types, `draft` holds their text; otherwise the field follows the stored value (another person, a recalculation).
  const [draft, setDraft] = useState<string | null>(null);
  // A number reads with thousands separators until the person puts the cursor in it (then the plain number, easy to edit).
  const grouped = draft === null && typeof value === "number" && (type === "number" || type === "currency") ? formatNumber(value) : null;
  const text = draft ?? grouped ?? stored;
  const setText = setDraft;

  const save = async (v: unknown) => {
    setBusy(true);
    try {
      await session.edit([{ rowId: row.id, key: col.key, value: v }], `Sửa ô "${col.name}"`);
      setError(null);
    } catch (e) {
      const m = await session.explain(e);
      setError(m);
      notify.error(m);
    } finally {
      setBusy(false);
    }
  };
  const commitText = () => {
    if (text === stored) return setDraft(null);
    const p = parseCellText(col, text, new Map([...session.labels.people].map(([id, n]) => [nameKey(n), id] as const)));
    if (!p.ok) return setError(p.message);
    setError(null);
    setDraft(null);
    void save(p.value);
  };

  const id = `f-${col.id}`;
  const label = (
    <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-xs font-medium text-foreground">
      <span className="[overflow-wrap:anywhere]">{col.name}{col.required && <span className="text-bad" aria-label="bắt buộc"> *</span>}</span>
    </label>
  );
  const hint = col.description ? <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{col.description}</span> : null;
  const errorText = error ? <span role="alert" className="text-xs text-bad">{error}</span> : null;

  let control: React.ReactNode;
  if (type === "attachment") {
    const ids = Array.isArray(value) ? (value as string[]) : [];
    control = <AttachmentField tableId={session.table.id} ids={ids} max={(col.config.max_files as number | undefined) ?? 20} readonly={viewOnly || !!reason} onChange={(list) => void save(list.length ? list : null)} />;
  } else if (type === "relation" && !viewOnly && !reason) {
    const ids = Array.isArray(value) ? (value as string[]) : [];
    ids.forEach((x) => session.labels.wantLinked(col.key, x));
    const selected = ids.map((x) => ({ id: x, label: ctx.linked.get(x) ?? "…" }));
    const multiple = col.config.multiple !== false;
    control = (
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <span id={id} className="min-h-9 py-1.5 text-sm [overflow-wrap:anywhere]">{selected.length ? selected.map((x) => x.label).join(", ") : "—"}</span>
          <Button variant="secondary" onClick={() => setLinking((v) => !v)} className="shrink-0">{linking ? "Đóng" : "Chọn dòng"}</Button>
        </div>
        {linking && (
          <RelationPicker
            tableId={session.table.id}
            column={col.key}
            selected={selected}
            multiple={multiple}
            onToggle={(r, on) => {
              if (on) session.labels.learnLinked(r.id, r.label);
              const next = on ? (multiple ? [...ids.filter((x) => x !== r.id), r.id] : [r.id]) : ids.filter((x) => x !== r.id);
              void save(next.length ? next : null);
            }}
            onDone={() => setLinking(false)}
            onCancel={() => setLinking(false)}
          />
        )}
      </div>
    );
  } else if (type === "user" && attrsOf(col).length > 0) {
    entriesOf(value).forEach((e) => session.labels.wantPerson(e.id));
    const shown = displayText(col, row, ctx);
    control = (
      <div className="flex flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <span id={id} data-testid={`people-text-${col.key}`} className="min-h-9 py-1.5 text-sm [overflow-wrap:anywhere]">{shown}</span>
          <Button variant="secondary" onClick={() => setPerson((v) => !v)} className="shrink-0">{person ? "Đóng" : viewOnly || reason ? "Xem chi tiết" : "Sửa người"}</Button>
        </div>
        {person && (
          <PeopleAttrsEditor col={col} tableId={session.table.id} value={value} names={ctx.people} readonly={viewOnly || !!reason} busy={busy} error={error} onCancel={() => setPerson(false)} onSave={(list) => {
            void (async () => {
              setBusy(true);
              try {
                await session.edit([{ rowId: row.id, key: col.key, value: list }], `Sửa ô "${col.name}"`);
                setError(null);
                setPerson(false);
              } catch (e) {
                setError(await session.explain(e));
              } finally {
                setBusy(false);
              }
            })();
          }} />
        )}
      </div>
    );
  } else if (viewOnly || reason || type === "relation") {
    const shown = err ? `${err}. ${ERROR_HELP[err] ?? ""}` : displayText(col, row, ctx);
    const pend = row.pending?.includes(col.key);
    control = (
      <div id={id} role="textbox" aria-label={col.name} aria-readonly="true" tabIndex={0} className={cn("min-h-11 rounded-md sm:min-h-9 border border-border bg-muted px-3 py-1.5 text-sm [overflow-wrap:anywhere]", err && "text-bad", typeof value === "number" && "text-right")}>
        {shown}
        {pend && <span className="ml-2 text-xs text-muted-foreground">Đang tính lại...</span>}
      </div>
    );
  } else if (type === "checkbox") {
    control = (
      <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9">
        <input id={id} type="checkbox" className="h-5 w-5" checked={value === true} onChange={(e) => void save(e.target.checked)} />
        {value === true ? "Có" : "Không"}
      </label>
    );
  } else if (type === "single_select") {
    control = (
      <Select id={id} value={typeof value === "string" ? value : ""} onChange={(e) => void save(e.target.value || null)}>
        <option value="">—</option>
        {optionsOf(col).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </Select>
    );
  } else if (type === "multi_select") {
    const ids = Array.isArray(value) ? (value as string[]) : [];
    control = (
      <div id={id} role="group" aria-label={col.name} className="flex flex-wrap gap-2">
        {optionsOf(col).map((o, oi) => {
          const on = ids.includes(o.id);
          return (
            <button key={o.id} type="button" aria-pressed={on} onClick={() => void save((on ? ids.filter((x) => x !== o.id) : [...ids, o.id]).filter(Boolean).length ? (on ? ids.filter((x) => x !== o.id) : [...ids, o.id]) : null)} className={cn("min-h-11 rounded-md border px-2 py-1 text-sm sm:min-h-9", on ? "border-primary" : "border-border")}>
              <OptionChip option={o} index={oi} />
              {on && <span className="sr-only"> (đã chọn)</span>}
            </button>
          );
        })}
        {optionsOf(col).length === 0 && <span className="text-sm text-muted-foreground">Cột chưa có lựa chọn nào.</span>}
      </div>
    );
  } else if (type === "rating") {
    control = <RatingPicker value={typeof value === "number" ? value : null} max={col.config.max ?? 5} onPick={(n) => void save(n)} />;
  } else if (type === "user") {
    const uid = typeof value === "string" ? value : null;
    if (uid) session.labels.wantPerson(uid);
    control = (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span id={id} className="min-h-9 py-1.5 text-sm [overflow-wrap:anywhere]">{uid ? <><PersonChip person={{ id: uid, full_name: ctx.people.get(uid) ?? "…" }} />{ctx.noAccess?.has(uid) ? ` (${NO_ACCESS})` : ""}</> : "—"}</span>
          <Button variant="secondary" onClick={() => setPerson((v) => !v)}>{person ? "Đóng" : "Đổi người"}</Button>
        </div>
        {person && <PersonPicker tableId={session.table.id} value={uid} valueName={uid ? ctx.people.get(uid) : undefined} onCancel={() => setPerson(false)} onDone={(p) => { setPerson(false); if (p) session.labels.learnPerson(p.id, p.full_name, p.email); void save(p?.id ?? null); }} />}
      </div>
    );
  } else if (type === "long_text") {
    control = <Textarea id={id} rows={4} value={text} onFocus={() => setDraft((d) => d ?? stored)} onChange={(e) => setText(e.target.value)} onBlur={commitText} aria-invalid={!!error} />;
  } else {
    const numeric = ["number", "currency", "percent"].includes(type);
    control = (
      <Input
        id={id}
        value={text}
        inputMode={numeric ? "decimal" : type === "phone" ? "tel" : type === "email" ? "email" : type === "url" ? "url" : type === "date" || type === "datetime" ? "numeric" : undefined}
        type="text"
        autoComplete="off"
        className={cn(numeric && "text-right")}
        placeholder={type === "date" ? "dd/mm/yyyy" : type === "datetime" ? "dd/mm/yyyy hh:mm" : type === "percent" ? "12,5%" : undefined}
        onFocus={() => setDraft((d) => d ?? stored)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        aria-invalid={!!error}
      />
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {label}
      {control}
      {reason ? <span className="text-xs text-muted-foreground">{reason}</span> : hint}
      {errorText}
    </div>
  );
}

function History({ session, rowId, ctx }: { session: TableSession; rowId: string; ctx: CellCtx }) {
  const q = useInfiniteQuery({
    queryKey: ["dh-history", session.table.id, rowId],
    queryFn: ({ pageParam }) => getHistory(session.table.id, rowId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 0,
  });
  useLabels(session);

  const items = (q.data?.pages ?? []).flatMap((p) => p.items);
  const hasMore = q.hasNextPage;
  items.forEach((i) => i.actor?.userId && session.labels.wantPerson(i.actor.userId));
  const byKey = new Map(session.table.columns.map((c) => [c.key, c]));
  const show = (key: string, v: unknown): string => {
    const col = byKey.get(key);
    if (!col) return v === null || v === undefined ? "—" : String(v);
    if (Array.isArray(v)) v.forEach((x) => col.type === "relation" && session.labels.wantLinked(col.key, String(x)));
    return displayText(col, { id: "", data: { [key]: v } }, ctx);
  };

  if (q.error && items.length === 0) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được lịch sử" />;
  if (q.isLoading) return <div className="flex flex-col gap-3">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-14" />)}</div>;
  if (items.length === 0) return <p className="text-sm text-muted-foreground">Dòng này chưa có thay đổi nào.</p>;
  return (
    <ol aria-label="Lịch sử thay đổi" className="flex flex-col gap-4">
      {items.map((h) => {
        const who = h.actor?.userId ? (ctx.people.get(h.actor.userId) ?? "…") : "Hệ thống";
        const via = VIA_LABEL[h.actor?.via ?? "web"] ?? "";
        return (
          <li key={h.version} className="flex flex-col gap-1 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="inline-flex flex-wrap items-center font-medium [overflow-wrap:anywhere]">{h.actor?.userId ? <PersonChip person={{ id: h.actor.userId, full_name: who }} /> : who}{via && <span className="font-normal text-muted-foreground"> {via}</span>} · {OP_LABEL[h.op] ?? h.op}</span>
              <Tip label={formatDateTime(h.at)}><time dateTime={h.at} className="text-xs text-muted-foreground">{formatRelative(h.at)}</time></Tip>
            </div>
            {h.changes.map((c) => (
              <div key={c.field} className="rounded-md bg-muted px-2 py-1">
                <span className="font-medium [overflow-wrap:anywhere]">{c.field_name ?? "Cột đã xoá"}</span>
                <div className="flex flex-wrap items-baseline gap-x-2 text-muted-foreground">
                  <span className="[overflow-wrap:anywhere]">{show(c.field, c.old)}</span>
                  <ArrowRight size={16} aria-label="đổi thành" className="shrink-0" />
                  <span className="text-foreground [overflow-wrap:anywhere]">{show(c.field, c.new)}</span>
                </div>
              </div>
            ))}
          </li>
        );
      })}
      {hasMore && (
        <li>
          <Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Tải thêm</Button>
        </li>
      )}
    </ol>
  );
}
