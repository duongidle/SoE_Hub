import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import { Button, errorMessage, Field, Select } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useGoogle } from "@/lib/google";
import { useDrivePick } from "@/lib/use-drive-pick";
import { auSheet, useSheetColumns, useSheetSources, useSheetTabs, type SheetSource } from "./api";
import { CELL_KINDS, duplicateText, googleNotReady, isSheetFile, SHEET_MIME, sheetProblem, writesColumns, type SheetProblem } from "./sheet-model";
import { useScope } from "./variables";
import { ValueBox } from "./value-box";

type Obj = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** The specific reason of a failed call (the server puts it in `details.reason`), else its code; a lost network is a retry. */
function problemOf(e: unknown, mine: boolean, by: string | null): SheetProblem {
  if (e instanceof ApiError) return sheetProblem(text(e.details?.reason) || e.code, errorMessage(e), mine, by);
  return { text: errorMessage(e), action: "retry" };
}

/** What the picker does to connect Google: save the draft, then go to the account page where the link is made. */
function useLeave(): () => void {
  const nav = useNavigate();
  const scope = useScope();
  return () => { void (async () => { await scope?.beforeLeave?.(); void nav({ to: "/tai-khoan" }); })(); };
}

/** One problem as a red line with the one button that can help. */
export function SheetNotice({ p, onRetry, onPick }: { p: SheetProblem; onRetry?: () => void; onPick?: () => void }) {
  const leave = useLeave();
  const act = p.action === "link" ? { label: "Nối Google", on: leave } : p.action === "drive" ? { label: "Bật Drive", on: leave } : p.action === "pick" && onPick ? { label: "Chọn file khác", on: onPick } : p.action === "retry" && onRetry ? { label: "Thử lại", on: onRetry } : null;
  return (
    <div role="alert" data-testid="sheet-notice" className="flex flex-col items-start gap-1.5 rounded-[10px] border border-bad-border bg-bad-bg px-3 py-2 text-xs text-bad">
      <span className="[overflow-wrap:anywhere]">{p.text}</span>
      {act && <Button variant="secondary" className="!min-h-7 !px-2.5 !text-xs" onClick={act.on} data-testid="sheet-notice-action">{act.label}</Button>}
    </div>
  );
}

const NEW = "__new__";

/**
 * The file and the tab of a Google Sheet step (design module13 16.2): a file already chosen, or a new one from the Google box, then one of its tabs. Changing the file clears the tab
 * and the columns, changing the tab clears the columns. `onChange` takes the whole config of the step.
 */
export function SheetTarget({ value, onChange, errors }: { value: Obj; onChange: (v: Obj) => void; errors?: Record<string, string> }) {
  const scope = useScope();
  const ro = !!scope?.readOnly;
  const auto = scope?.automation;
  const qc = useQueryClient();
  const sources = useSheetSources();
  const google = useGoogle();
  const dp = useDrivePick();
  const [asking, setAsking] = useState(false);
  const sourceId = text(value.source_id);
  const sheetId = typeof value.sheet_id === "number" ? value.sheet_id : null;
  const all = sources.data ?? [];
  const chosen = all.find((s) => s.id === sourceId);
  const offered = all.filter((s) => (!auto ? true : auto.kind === "personal" ? s.kind === "personal" : s.kind === "tree" && (!auto.treeManagerId || s.tree_manager_id === auto.treeManagerId)));
  const tabs = useSheetTabs(sourceId || null);
  const cols = useSheetColumns(sourceId || null, sheetId);
  const notReady = googleNotReady(google.data);
  const mine = chosen?.picked_by_me ?? true;
  const by = chosen?.picked_by_name ?? null;
  const dropColumns = (v: Obj): Obj => { const n = { ...v }; delete n.column; delete n.values; return n; };
  const setSource = (id: string) => { const n = dropColumns({ ...value, source_id: id }); delete n.sheet_id; onChange(n); };
  const setTab = (id: number | null) => { const n = dropColumns({ ...value }); if (id === null) delete n.sheet_id; else n.sheet_id = id; onChange(n); };
  const create = useMutation({
    mutationFn: (fileId: string) => api<SheetSource>("POST", "/automation-sheet-sources", { kind: auto?.kind ?? "personal", file_id: fileId, ...(auto?.kind === "tree" && auto.treeManagerId ? { tree_manager_id: auto.treeManagerId } : {}) }),
    onSuccess: (s) => { void qc.invalidateQueries({ queryKey: auSheet.sources }); setAsking(false); setSource(s.id); },
    onError: (e) => notify.error(problemOf(e, true, null).text),
  });
  const pickNew = async () => {
    if (notReady) { setAsking(true); return; }
    setAsking(false);
    const files = await dp.pick({ mimeTypes: SHEET_MIME, single: true });
    if (files.length === 0) return;
    const f = files.find((x) => isSheetFile(x.mime));
    if (!f) { notify.error("Chọn một file Google Sheet."); return; }
    create.mutate(f.id);
  };
  const retry = () => { void tabs.refetch(); void cols.refetch(); };
  const label = (s: SheetSource) => (s.picked_by_me || !s.picked_by_name ? s.name : `${s.name} (${s.picked_by_name})`);
  const showReady = !!notReady && (asking || (!sourceId && !sources.isLoading && offered.length === 0));
  const tabList = tabs.data?.tabs ?? [];
  const tabKnown = sheetId === null || tabList.some((t) => t.sheet_id === sheetId);
  const colProblem = cols.error && !tabs.error ? problemOf(cols.error, mine, by) : null;
  return (
    <div className="flex flex-col gap-3" data-testid="sheet-target">
      <Field label="File" required error={errors?.source_id} flag={!!errors?.source_id}>
        <Select searchable={offered.length > 8} value={sourceId} disabled={ro || create.isPending} aria-label="File" onChange={(e) => { if (e.target.value === NEW) void pickNew(); else setSource(e.target.value); }}>
          <option value="">{sources.isLoading ? "Đang tải" : "Chọn file"}</option>
          {offered.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}
          {sourceId && !chosen && !sources.isLoading && <option value={sourceId}>File không dùng được</option>}
          {!ro && <option value={NEW}>+ Chọn file mới</option>}
        </Select>
      </Field>
      {sources.error && <SheetNotice p={problemOf(sources.error, true, null)} onRetry={() => void sources.refetch()} />}
      {showReady && notReady && <SheetNotice p={notReady} />}
      {sourceId && (
        <Field label="Trang tính" required error={errors?.sheet_id} flag={!!errors?.sheet_id}>
          {tabs.isLoading ? (
            <Skeleton className="h-9" data-testid="sheet-loading" />
          ) : tabs.error ? (
            <SheetNotice p={problemOf(tabs.error, mine, by)} onRetry={retry} onPick={() => void pickNew()} />
          ) : (
            <Select searchable={tabList.length > 8} value={sheetId === null ? "" : String(sheetId)} disabled={ro} aria-label="Trang tính" onChange={(e) => setTab(e.target.value === "" ? null : Number(e.target.value))}>
              <option value="">Chọn trang tính</option>
              {tabList.map((t) => <option key={t.sheet_id} value={t.sheet_id}>{t.title}</option>)}
              {!tabKnown && <option value={String(sheetId)}>Trang tính không còn</option>}
            </Select>
          )}
        </Field>
      )}
      {sourceId && sheetId !== null && !tabs.error && !tabs.isLoading && (
        cols.isLoading ? <Skeleton className="h-9" data-testid="sheet-loading" /> : colProblem ? <SheetNotice p={colProblem} onRetry={retry} /> : cols.data && cols.data.columns.length === 0 ? (
          <SheetNotice p={{ text: "Dòng 1 của trang tính chưa có tên cột.", action: null }} />
        ) : cols.data && cols.data.duplicates.length > 0 ? (
          <SheetNotice p={{ text: duplicateText(cols.data.duplicates), action: null }} />
        ) : null
      )}
    </div>
  );
}

/** One column of the sheet (the first row names them): for the step that looks a row up. A column the sheet no longer has stays in the list, marked. */
export function SheetColumnSelect({ parent, value, onChange, label, disabled }: { parent: Obj; value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  const q = useSheetColumns(text(parent.source_id) || null, typeof parent.sheet_id === "number" ? parent.sheet_id : null);
  const list = q.data?.columns ?? [];
  const ready = !!parent.source_id && typeof parent.sheet_id === "number";
  return (
    <Select searchable={list.length > 8} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled || !ready}>
      <option value="">{ready && q.isLoading ? "Đang tải" : ready ? "Chọn cột" : "Chọn trang tính trước"}</option>
      {list.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
      {value && !list.some((c) => c.name === value) && !q.isLoading && ready && !q.error && <option value={value}>Cột không còn</option>}
    </Select>
  );
}

/** The cells a step writes: one box per column chosen, with the kind to write it as ("Chữ" keeps a phone number's leading 0). */
export function SheetValues({ type, parent, value, onChange }: { type: string; parent: Obj; value: Obj; onChange: (v: Obj) => void }) {
  const ro = !!useScope()?.readOnly;
  const q = useSheetColumns(text(parent.source_id) || null, typeof parent.sheet_id === "number" ? parent.sheet_id : null);
  const [adding, setAdding] = useState("");
  const list = q.data?.columns ?? [];
  const ready = !!parent.source_id && typeof parent.sheet_id === "number";
  const free = list.filter((c) => !(c.name in value));
  if (!writesColumns(type)) return null;
  return (
    <div className="flex flex-col gap-2" data-testid="sheet-values">
      {!ready && <p className="text-xs text-muted-foreground">Chọn trang tính trước.</p>}
      {Object.entries(value).map(([name, cell]) => {
        const c = (cell && typeof cell === "object" ? cell : {}) as Obj;
        const as = typeof c.as === "string" ? c.as : "";
        const put = (x: unknown) => { const o = (x && typeof x === "object" ? x : {}) as Obj; onChange({ ...value, [name]: { ...o, ...(as ? { as } : {}) } }); };
        const missing = ready && !q.isLoading && !q.error && !list.some((x) => x.name === name);
        return (
          <div key={name} className="rounded-[10px] border border-border-soft bg-muted/40 p-2">
            <ValueBox
              value={cell}
              onChange={put}
              title={missing ? `${name} (cột không còn)` : name}
              label={`Giá trị cột ${name}`}
              head={!ro && (
                <span className="flex items-center gap-1">
                  <Select value={as} onChange={(e) => { const n: Obj = { ...c }; if (e.target.value) n.as = e.target.value; else delete n.as; onChange({ ...value, [name]: n }); }} aria-label={`Kiểu ô ${name}`} className="!min-h-7 !w-[128px] !px-2 !text-xs">
                    {CELL_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                  </Select>
                  <Button variant="ghost" className="!min-h-6 !px-1" aria-label={`Bỏ cột ${name}`} onClick={() => { const n = { ...value }; delete n[name]; onChange(n); }}><Trash2 size={14} aria-hidden /></Button>
                </span>
              )}
            />
          </div>
        );
      })}
      {!ro && ready && (
        <Select searchable value={adding} disabled={q.isLoading || !!q.error} onChange={(e) => { if (e.target.value) { onChange({ ...value, [e.target.value]: { mode: "fixed", value: "" } }); setAdding(""); } }} aria-label="Thêm cột">
          <option value="">Thêm cột</option>
          {free.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </Select>
      )}
    </div>
  );
}

