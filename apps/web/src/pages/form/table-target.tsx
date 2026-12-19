// "Nơi lưu" of a form (design module7 7S-5): the chip at the top of the sheet, the window that picks or changes it, and the list of questions
// that found no column in a table that already existed. All three call `form.form.set_table` (PUT /forms/:id/table); the editor takes the
// draft and the version the server returns (nothing here saves the old draft over it).
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, Database, ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, ErrorText, Field, Input, Modal, Select } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { Segmented } from "@/components/ui/segmented";
import { Tip } from "@/components/ui/tooltip";
import { api, ApiError } from "@/lib/api";
import { getTable } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { type FormConfig, type FormDetail, formKeys, flat, type Question } from "./model";
import { questionTitle } from "./names";

interface Targets { datahub_id: string; datahub_name: string; tables: { id: string; name: string }[] }
export interface Unmatched { question_id: string; label: string; reason: string; column_name?: string }
export interface SetTableResult { form: FormDetail; draft: FormConfig; version: number; changed: boolean; created_columns: unknown[]; unmatched: Unmatched[]; republish_needed: boolean }
type Body = { datahub_id: string; table_name?: string } | { new_datahub_name: string; table_name?: string } | { table_id: string } | { none: true };

const NEW_DH = "__new__";

/** Runs the command; the editor flushes the pending draft first (`before`) and takes what the server returns (`onApplied`). */
export function useSetTable(formId: string, before: () => Promise<void>, onApplied: (r: SetTableResult) => Promise<void> | void) {
  return useMutation({
    mutationFn: async (body: Body) => { await before(); return api<SetTableResult>("PUT", "/forms/" + formId + "/table", body); },
    onSuccess: async (r) => { await onApplied(r); },
  });
}

/** The line under "Nơi lưu" when the command is refused: the server's own sentence. */
function refusal(e: unknown): string | null {
  if (!(e instanceof ApiError)) return null;
  return e.message;
}

/** The chip: "Chọn nơi lưu" while there is none; "Datahub · Bảng" with a menu once there is (the owner only changes it). */
export function TargetChip({ d, owner, onChoose, onClear }: { d: FormDetail; owner: boolean; onChoose: () => void; onClear: () => void }) {
  const nav = useNavigate();
  const table = useQuery({ queryKey: ["form-table", d.table_id], queryFn: () => getTable(d.table_id!), enabled: !!d.table_id });
  if (!d.table_id) {
    return owner
      ? <Button variant="secondary" className="!h-7 !px-2.5 text-xs" onClick={onChoose} data-testid="target-choose"><Database size={13} aria-hidden />Chọn nơi lưu</Button>
      : <span />;
  }
  const text = (table.data ? table.data.datahub_name + " · " + table.data.name : d.table_name ?? "Bảng") ;
  const chip = (open?: boolean) => (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary" data-testid="source-chip" title={text}>
      <Database size={12} aria-hidden className="shrink-0" /><span className="truncate">{text}</span>{owner && <ChevronDown size={12} aria-hidden className={cn("shrink-0", open && "rotate-180")} />}
    </span>
  );
  if (!owner) return chip();
  const locked = d.response_count > 0;
  const lockedWhy = "Form đã có phản hồi nên không đổi hoặc bỏ được nơi lưu.";
  return (
    <Menu trigger={<button type="button" className="inline-flex min-w-0 max-w-full cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary" aria-label={"Nơi lưu: " + text} data-testid="target-menu">{chip()}</button>}>
      {d.datahub_id && <MenuItem onSelect={() => void nav({ to: "/datahub/bang/$tableId", params: { tableId: d.table_id! } })} data-testid="target-open"><ExternalLink size={16} aria-hidden /> Mở bảng</MenuItem>}
      {locked ? (
        <>
          <Tip label={lockedWhy} side="left"><div><MenuItem disabled><Pencil size={16} aria-hidden /> Đổi nơi lưu</MenuItem></div></Tip>
          <Tip label={lockedWhy} side="left"><div><MenuItem disabled><Trash2 size={16} aria-hidden /> Bỏ nơi lưu</MenuItem></div></Tip>
        </>
      ) : (
        <>
          <MenuItem onSelect={onChoose} data-testid="target-change"><Pencil size={16} aria-hidden /> Đổi nơi lưu</MenuItem>
          <MenuItem danger onSelect={onClear} data-testid="target-clear"><Trash2 size={16} aria-hidden /> Bỏ nơi lưu</MenuItem>
        </>
      )}
    </Menu>
  );
}

/** Asks before the places for the answers are taken away. */
export function ClearTargetDialog({ busy, error, onConfirm, onClose }: { busy: boolean; error: unknown; onConfirm: () => void; onClose: () => void }) {
  return <ConfirmDialog title="Bỏ nơi lưu" message={<><p className="m-0">Các câu hỏi được gỡ khỏi cột của bảng. Bảng và dữ liệu đang có trong Datahub vẫn giữ nguyên.</p><ErrorText error={error} /></>} confirmLabel="Bỏ nơi lưu" busy={busy} onConfirm={onConfirm} onClose={onClose} />;
}

/** The window "Nơi lưu câu trả lời": a new table (in a datahub, or in a datahub made here) or a table that exists. */
export function TargetDialog({ form, run, onClose }: { form: FormDetail; run: ReturnType<typeof useSetTable>; onClose: () => void }) {
  const targets = useQuery({ queryKey: formKeys.targets, queryFn: () => api<Targets[]>("GET", "/forms/target-tables") });
  const list = targets.data ?? [];
  const noDatahub = !!targets.data && list.length === 0;
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [tableName, setTableName] = useState(form.name);
  const [dh, setDh] = useState("");
  const [dhName, setDhName] = useState("");
  const [existing, setExisting] = useState("");
  const dhId = noDatahub ? NEW_DH : dh || list[0]?.datahub_id || "";
  const tables = list.flatMap((d) => d.tables.map((t) => ({ ...t, dh: d.datahub_name, dhId: d.datahub_id })));
  const tableId = existing;
  const ready = mode === "new" ? !!tableName.trim() && (dhId === NEW_DH ? !!dhName.trim() : !!dhId) : !!tableId;
  const submit = () => {
    if (!ready || run.isPending) return;
    if (mode === "existing") run.mutate({ table_id: tableId });
    else if (dhId === NEW_DH) run.mutate({ new_datahub_name: dhName.trim(), table_name: tableName.trim() });
    else run.mutate({ datahub_id: dhId, table_name: tableName.trim() });
  };
  return (
    <Modal title="Nơi lưu câu trả lời" open onClose={onClose} maxWidth="max-w-lg">
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }} data-testid="target-dialog">
        <Segmented label="Cách chọn" value={mode} onChange={setMode} fill
          items={[{ value: "new" as const, label: "Tạo bảng mới", testid: "target-mode-new" }, { value: "existing" as const, label: "Dùng bảng có sẵn", testid: "target-mode-existing", disabled: tables.length === 0 }]} />
        {mode === "new" ? (
          <>
            <Field label="Tên bảng" required><Input value={tableName} maxLength={100} onChange={(e) => setTableName(e.target.value)} data-testid="target-table-name" autoFocus /></Field>
            <Field label="Datahub" required>
              <Select value={dhId} onChange={(e) => setDh(e.target.value)} data-testid="target-datahub" searchable={list.length > 8}>
                {list.map((d) => <option key={d.datahub_id} value={d.datahub_id}>{d.datahub_name}</option>)}
                <option value={NEW_DH}>+ Tạo datahub mới</option>
              </Select>
            </Field>
            {dhId === NEW_DH && <Field label="Tên datahub mới" required><Input value={dhName} maxLength={100} onChange={(e) => setDhName(e.target.value)} data-testid="target-new-datahub" autoFocus={noDatahub} /></Field>}
          </>
        ) : (
          <Field label="Bảng" required>
            <Select value={tableId} onChange={(e) => setExisting(e.target.value)} data-testid="target-existing" searchable>
              <option value="">Chọn bảng…</option>
              {list.filter((d) => d.tables.length > 0).map((d) => <optgroup key={d.datahub_id} label={d.datahub_name}>{d.tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}
            </Select>
          </Field>
        )}
        <ErrorText error={run.error ?? targets.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Huỷ</Button>
          <Button type="submit" loading={run.isPending} disabled={!ready} data-testid="target-submit">{form.table_id ? "Đổi nơi lưu" : "Lưu"}</Button>
        </div>
      </form>
    </Modal>
  );
}

type Pick = "" | "create" | "skip" | string;

/** Questions that found no column in the table just chosen: one line each, choose a column, make one, or do not save the question. */
export function UnmatchedDialog({ formId, items, cfg, busy, error, onApply, onCreateAll, onClose }: {
  formId: string; items: Unmatched[]; cfg: FormConfig; busy: boolean; error: unknown;
  onApply: (picks: Record<string, Pick>) => void; onCreateAll: () => void; onClose: () => void;
}) {
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const questions = new Map(flat(cfg.blocks).map((f) => [f.block.id, f.block as Question]));
  const open = items.filter((i) => !picks[i.question_id] || picks[i.question_id] === "");
  return (
    <Modal title="Câu chưa có cột" open onClose={onClose} maxWidth="max-w-2xl">
      <div className="flex flex-col gap-4" data-testid="unmatched-dialog">
        <p className="m-0 text-sm text-muted-foreground">{items.length} câu chưa khớp cột nào trong bảng. Chọn cột, tạo cột mới, hoặc không lưu câu đó.</p>
        <ul className="m-0 flex list-none flex-col divide-y divide-border-soft p-0">
          {items.map((i) => {
            const q = questions.get(i.question_id);
            return (
              <li key={i.question_id} className="grid items-center gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_14rem]" data-testid="unmatched-row">
                <span className="min-w-0 truncate text-sm font-medium" title={i.label}>{q ? questionTitle(q) : i.label}</span>
                <ColumnPick formId={formId} qid={i.question_id} value={picks[i.question_id] ?? ""} onChange={(v) => setPicks((p) => ({ ...p, [i.question_id]: v }))} />
              </li>
            );
          })}
        </ul>
        <ErrorText error={error} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="secondary" onClick={onCreateAll} loading={busy} data-testid="unmatched-create-all"><Plus size={14} aria-hidden />Tạo cột cho tất cả</Button>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>Để sau</Button>
            <Button onClick={() => onApply(picks)} loading={busy} disabled={open.length === items.length} data-testid="unmatched-apply">Áp dụng</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ColumnPick({ formId, qid, value, onChange }: { formId: string; qid: string; value: Pick; onChange: (v: Pick) => void }) {
  const cols = useQuery({ queryKey: ["form-link-options", formId, qid, "target"], queryFn: () => api<{ column_id: string; name: string; required: boolean }[]>("GET", "/forms/" + formId + "/questions/" + qid + "/link-options"), staleTime: 0 });
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Cột" data-testid="unmatched-pick">
      <option value="">Chọn…</option>
      {(cols.data ?? []).map((c) => <option key={c.column_id} value={c.column_id}>{c.name}</option>)}
      <option value="create">Tạo cột mới</option>
      <option value="skip">Không lưu</option>
    </Select>
  );
}

/** Publishing a form with no place to save: say what is lost, then choose a place or publish anyway. */
export function NoTableDialog({ questions, total, busy, onChoose, onPublish, onClose }: { questions: { id: string; label: string }[]; total: number; busy: boolean; onChoose: () => void; onPublish: () => void; onClose: () => void }) {
  return (
    <Modal title="Câu trả lời sẽ không được lưu" open onClose={onClose} maxWidth="max-w-lg">
      <div className="flex flex-col gap-4" data-testid="no-table-dialog">
        <p className="m-0 text-sm">Form chưa có nơi lưu nên không nhận phản hồi. Người điền chỉ xem được câu hỏi, không có nút Gửi.</p>
        <ul className="m-0 flex max-h-48 list-none flex-col gap-1 overflow-y-auto rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          {questions.slice(0, 8).map((q) => <li key={q.id} className="truncate">{q.label.trim() || "Câu chưa có tiêu đề"}</li>)}
          {total > 8 && <li>và {total - 8} câu khác</li>}
        </ul>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onPublish} loading={busy} data-testid="no-table-publish">Vẫn xuất bản</Button>
          <Button onClick={onChoose} data-testid="no-table-choose">Chọn nơi lưu</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Publishing a form whose table has no column for some questions: list them and make the columns in the same step. */
export function UnlinkedDialog({ labels, busy, onPublish, onClose }: { labels: string[]; busy: boolean; onPublish: () => void; onClose: () => void }) {
  return (
    <Modal title="Câu chưa có cột" open onClose={onClose} maxWidth="max-w-lg">
      <div className="flex flex-col gap-4" data-testid="unlinked-dialog">
        <p className="m-0 text-sm">{labels.length} câu chưa có cột trong bảng. Tạo cột cho các câu này để lưu câu trả lời.</p>
        <ul className="m-0 flex max-h-48 list-none flex-col gap-1 overflow-y-auto rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
          {labels.map((l, i) => <li key={i} className="truncate">{l}</li>)}
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Để sau</Button>
          <Button onClick={onPublish} loading={busy} data-testid="create-columns">Tạo cột và xuất bản</Button>
        </div>
      </div>
    </Modal>
  );
}

export { refusal };
