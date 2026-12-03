import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DhNameSchema, formatCount, formatDate, formatDateTime } from "@soe/shared";
import { Link } from "@tanstack/react-router";
import { Check, Clock, Database, RotateCcw, Search, Table2 } from "lucide-react";
import { useState } from "react";
import { Button, buttonClass, ErrorText, Field, Input, Modal, PageTitle, Table } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { notify } from "@/components/ui/toast";
import { ApiError } from "@/lib/api";
import { dhKeys, getTrash, restoreColumn, restoreDatahub, restoreRow, restoreTable, type TrashList } from "@/lib/datahub/api";

const trashKey = (tableId?: string) => ["dh-trash", tableId ?? null] as const;

/** An item whose name is taken again: the server answers `conflict` with `reason: duplicate_name`. */
const isNameTaken = (e: unknown) => e instanceof ApiError && e.code === "conflict" && e.details?.reason === "duplicate_name";

/** Restore button. When the name is taken by something else, asks for a new name and restores under it. */
function RestoreButton({ name, kind, restore, onDone }: { name: string; kind: string; restore: (newName?: string) => Promise<unknown>; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const m = useMutation({
    mutationFn: (newName?: string) => restore(newName),
    onSuccess: () => {
      notify.ok(`Đã khôi phục ${kind} "${name}"`);
      setAsking(false);
      onDone();
    },
    onError: (e) => {
      if (isNameTaken(e)) setAsking(true);
    },
  });
  return (
    <>
      <Button variant="secondary" loading={m.isPending && !asking} onClick={() => m.mutate(undefined)} aria-label={`Khôi phục ${kind} ${name}`}>
        <RotateCcw size={16} aria-hidden /> Khôi phục
      </Button>
      {m.error && !isNameTaken(m.error) && <ErrorText error={m.error} />}
      {asking && <RenameDialog kind={kind} name={name} busy={m.isPending} error={m.error && !isNameTaken(m.error) ? m.error : null} onClose={() => setAsking(false)} onSubmit={(n) => m.mutate(n)} />}
    </>
  );
}

function RenameDialog({ kind, name, busy, error, onClose, onSubmit }: { kind: string; name: string; busy: boolean; error: unknown; onClose: () => void; onSubmit: (n: string) => void }) {
  const [v, setV] = useState(name);
  const [touched, setTouched] = useState(false);
  const parsed = DhNameSchema.safeParse(v);
  const err = touched && !parsed.success ? (parsed.error.issues[0]?.message ?? "Tên không hợp lệ.") : null;
  return (
    <Modal title={`Tên ${kind} đã bị dùng`} open onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setTouched(true); if (parsed.success) onSubmit(v.trim()); }}>
        <p className="text-sm">Tên "{name}" đang được một {kind} khác dùng. Đặt tên mới để khôi phục.</p>
        <Field label="Tên mới *" error={err}>
          <Input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => setTouched(true)} autoFocus autoComplete="off" aria-invalid={!!err} />
        </Field>
        <ErrorText error={error} />
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-4">
          <Button variant="secondary" onClick={onClose}>Huỷ</Button>
          <Button type="submit" loading={busy}>Khôi phục với tên này</Button>
        </div>
      </form>
    </Modal>
  );
}

function Purge({ at, days }: { at: string; days: number }) {
  return <span title={`Xoá hẳn lúc ${formatDateTime(at)} (giữ ${days} ngày)`}>Xoá hẳn {formatDate(at)}</span>;
}

/** One line of the trash page: a table, or a whole datahub. */
interface TrashItem {
  key: string;
  kind: "bảng" | "datahub";
  name: string;
  datahub: string | null;
  deletedAt: string;
  purgeAt: string;
  restore: (newName?: string) => Promise<unknown>;
}

const CHECK = "size-3.5 shrink-0 cursor-pointer accent-primary";

/** `/datahub/thung-rac` — datahubs and tables deleted in the last days, with their purge date. */
export function TrashPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: trashKey(), queryFn: () => getTrash() });
  const done = () => {
    void qc.invalidateQueries({ queryKey: ["dh-trash"] });
    void qc.invalidateQueries({ queryKey: dhKeys.list });
    void qc.invalidateQueries({ queryKey: dhKeys.limits });
  };
  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Thùng rác datahub</PageTitle>
      {q.isLoading ? (
        <Skeleton className="h-40 w-full" aria-busy="true" />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được thùng rác" />
      ) : (
        <TrashBody data={q.data!} onDone={done} />
      )}
    </div>
  );
}

function TrashBody({ data, onDone }: { data: TrashList; onDone: () => void }) {
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // Items whose name is taken during a bulk restore: asked one by one for a new name.
  const [conflicts, setConflicts] = useState<TrashItem[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<unknown>(null);

  const items: TrashItem[] = [
    ...data.datahubs.map((d): TrashItem => ({ key: `d:${d.id}`, kind: "datahub", name: d.name, datahub: null, deletedAt: d.deleted_at, purgeAt: d.purge_at, restore: (n) => restoreDatahub(d.id, n) })),
    ...data.tables.map((t): TrashItem => ({ key: `t:${t.id}`, kind: "bảng", name: t.name, datahub: t.datahub_name, deletedAt: t.deleted_at, purgeAt: t.purge_at, restore: (n) => restoreTable(t.id, n) })),
  ].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));

  const needle = term.trim().toLowerCase();
  const shown = needle ? items.filter((i) => i.name.toLowerCase().includes(needle) || (i.datahub ?? "").toLowerCase().includes(needle)) : items;
  const pickedItems = items.filter((i) => picked.has(i.key));
  const allShown = shown.length > 0 && shown.every((i) => picked.has(i.key));

  const toggle = (key: string, on: boolean) => setPicked((cur) => {
    const next = new Set(cur);
    if (on) next.add(key); else next.delete(key);
    return next;
  });
  const toggleAll = (on: boolean) => setPicked((cur) => {
    const next = new Set(cur);
    for (const i of shown) { if (on) next.add(i.key); else next.delete(i.key); }
    return next;
  });

  /** The existing restore command, item by item; a taken name goes to the rename dialog, any other error is counted. */
  const restoreMany = async (list: TrashItem[]) => {
    if (list.length === 0) return;
    setBusy(true);
    let ok = 0;
    let failed = 0;
    const taken: TrashItem[] = [];
    for (const i of list) {
      try {
        await i.restore();
        ok += 1;
      } catch (e) {
        if (isNameTaken(e)) taken.push(i);
        else failed += 1;
      }
    }
    setBusy(false);
    setPicked(new Set());
    if (ok > 0) onDone();
    if (ok > 0 || failed > 0) {
      const text = `Đã khôi phục ${ok}/${list.length} mục${failed > 0 ? `, ${failed} mục lỗi` : ""}`;
      if (failed > 0) notify.error(text); else notify.ok(text);
    }
    if (taken.length > 0) setConflicts(taken);
  };

  const first = conflicts[0];
  const renameFirst = async (newName: string) => {
    if (!first) return;
    setRenaming(true);
    setRenameError(null);
    try {
      await first.restore(newName);
      notify.ok(`Đã khôi phục ${first.kind} "${first.name}"`);
      setConflicts((cur) => cur.slice(1));
      onDone();
    } catch (e) {
      setRenameError(e);
    } finally {
      setRenaming(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-card border border-border bg-card px-6 py-14 text-center shadow-card" data-testid="trash-empty">
        <span className="mb-3 flex size-12 items-center justify-center rounded-2xl border border-ok-border bg-ok-bg text-ok" aria-hidden><Check size={22} /></span>
        <h2 className="text-[15px] font-bold text-foreground">Thùng rác datahub đang trống</h2>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-col justify-between gap-3 rounded-[14px] border border-warn-border bg-warn-bg px-4 py-3 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3 sm:items-center">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] border border-warn-border text-warn" aria-hidden><Clock size={16} /></span>
          <p className="text-[13px] leading-relaxed text-foreground">
            <span className="font-semibold">Chính sách lưu giữ tự động:</span> Mục trong thùng rác được giữ <span className="font-number font-bold text-warn">{data.retention_days} ngày</span> rồi xoá hẳn. Cột và dòng đã xoá xem trong thùng rác của từng bảng.
          </p>
        </div>
        <Link to="/datahub" className={buttonClass({ variant: "secondary", className: "shrink-0 self-start border-warn-border sm:self-auto" })}>← Về Datahub</Link>
      </div>

      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2.5">
          <h2 className="text-lg font-bold tracking-tight text-foreground">Bảng đã xoá</h2>
          <span className="font-number rounded-full border border-primary-border bg-primary-soft px-2 py-0.5 text-[11px] font-bold text-primary" data-testid="trash-count">{items.length}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-60">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden />
            <Input className="pl-8" aria-label="Tìm tên bảng hoặc datahub" placeholder="Tìm tên bảng hoặc Datahub..." value={term} onChange={(e) => setTerm(e.target.value)} />
          </div>
          {pickedItems.length > 0 && (
            <Button loading={busy} onClick={() => void restoreMany(pickedItems)}>
              <RotateCcw size={14} aria-hidden /> Khôi phục ({pickedItems.length})
            </Button>
          )}
          <Button variant="secondary" disabled={busy} onClick={() => void restoreMany(items)}>
            <RotateCcw size={14} className="text-primary" aria-hidden /> Khôi phục tất cả
          </Button>
        </div>
      </div>

      <Table>
        <thead>
          <tr>
            <th className="w-10 !pl-5"><input type="checkbox" className={CHECK} checked={allShown} onChange={(e) => toggleAll(e.target.checked)} aria-label="Chọn tất cả" /></th>
            <th>Bảng</th>
            <th>Datahub</th>
            <th>Đã xoá</th>
            <th>Hạn lưu giữ</th>
            <th className="text-right !pr-5">Thao tác</th>
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 ? (
            <tr><td colSpan={6} className="!py-10 text-center text-[13px] text-faint">Không tìm thấy mục nào khớp với từ khoá "<strong className="text-foreground">{term.trim()}</strong>"</td></tr>
          ) : shown.map((i) => (
            <tr key={i.key} data-testid={i.kind === "datahub" ? "trash-datahub" : "trash-table"} className={picked.has(i.key) ? "bg-primary-soft/50" : undefined}>
              <td className="!pl-5"><input type="checkbox" className={CHECK} checked={picked.has(i.key)} onChange={(e) => toggle(i.key, e.target.checked)} aria-label={`Chọn ${i.kind} ${i.name}`} /></td>
              <td className="max-w-80">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-[9px] border border-primary-border bg-primary-soft text-primary" aria-hidden>{i.kind === "datahub" ? <Database size={16} /> : <Table2 size={16} />}</span>
                  <span className="font-semibold text-foreground [overflow-wrap:anywhere]">{i.name}</span>
                </div>
              </td>
              <td className="max-w-64">
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-primary-border bg-primary-soft px-2.5 py-1 text-[12px] font-medium text-primary">
                  <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                  <span className="[overflow-wrap:anywhere]">{i.datahub ?? "Cả datahub"}</span>
                </span>
              </td>
              <td className="font-number whitespace-nowrap text-[13px] text-muted-foreground">{formatDateTime(i.deletedAt)}</td>
              <td>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-warn-border bg-warn-bg px-2.5 py-1 text-[12px] font-medium text-warn" title={`Xoá hẳn lúc ${formatDateTime(i.purgeAt)} (giữ ${data.retention_days} ngày)`}>
                  <span className="size-1.5 rounded-full bg-warn-dot" aria-hidden />
                  <span>Xoá hẳn <span className="font-number font-semibold">{formatDate(i.purgeAt)}</span></span>
                </span>
              </td>
              <td className="text-right !pr-5"><RestoreButton kind={i.kind} name={i.name} restore={i.restore} onDone={onDone} /></td>
            </tr>
          ))}
        </tbody>
      </Table>
      {first && <RenameDialog kind={first.kind} name={first.name} busy={renaming} error={renameError && !isNameTaken(renameError) ? renameError : null} onClose={() => { setConflicts([]); setRenameError(null); }} onSubmit={(n) => void renameFirst(n)} />}
    </>
  );
}

/** Trash of one table: deleted columns (owner only) and rows. */
export function TableTrashDialog({ tableId, onClose, onRestored }: { tableId: string; onClose: () => void; onRestored: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: trashKey(tableId), queryFn: () => getTrash(tableId), gcTime: 0 });
  const done = () => {
    void qc.invalidateQueries({ queryKey: trashKey(tableId) });
    onRestored();
  };
  const data = q.data;
  return (
    <Modal title="Thùng rác của bảng" open onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        {q.isLoading ? (
          <Skeleton className="h-32 w-full" aria-busy="true" />
        ) : q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Không tải được thùng rác" />
        ) : data && data.columns.length === 0 && data.rows.length === 0 ? (
          <EmptyState title="Thùng rác của bảng trống" hint={`Cột và dòng đã xoá được giữ ${data.retention_days} ngày.`} />
        ) : data ? (
          <>
            {data.columns.length > 0 && (
              <section className="flex flex-col gap-2" aria-label="Cột đã xoá">
                <h3 className="text-sm font-medium">Cột ({data.columns.length})</h3>
                <Table>
                  <tbody>
                    {data.columns.map((c) => (
                      <tr key={c.id} data-testid="trash-column">
                        <td className="max-w-64 [overflow-wrap:anywhere]">{c.name}</td>
                        <td>{formatDateTime(c.deleted_at)}</td>
                        <td><Purge at={c.purge_at} days={data.retention_days} /></td>
                        <td><RestoreButton kind="cột" name={c.name} restore={(n) => restoreColumn(tableId, c.key, n)} onDone={done} /></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </section>
            )}
            {data.rows.length > 0 && (
              <section className="flex flex-col gap-2" aria-label="Dòng đã xoá">
                <h3 className="text-sm font-medium">Dòng ({formatCount(data.rows.length, "dòng")}{data.rows.length >= 500 ? ", hiện 500 dòng mới nhất" : ""})</h3>
                <Table>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.id} data-testid="trash-row">
                        <td className="font-number">#{r.row_no}</td>
                        <td>{formatDateTime(r.deleted_at)}</td>
                        <td><Purge at={r.purge_at} days={data.retention_days} /></td>
                        <td><RestoreButton kind="dòng" name={`#${r.row_no}`} restore={() => restoreRow(tableId, r.id)} onDone={done} /></td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </section>
            )}
          </>
        ) : null}
        <div className="flex justify-end border-t border-border-soft pt-4">
          <Button variant="secondary" onClick={onClose}>Đóng</Button>
        </div>
      </div>
    </Modal>
  );
}
