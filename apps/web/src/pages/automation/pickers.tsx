import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PeopleField } from "@/components/ui/people-field";
import { ConfirmDialog, errorMessage, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { ConnectionDialog } from "./connection-dialog";
import { useScope } from "./variables";
import { auKeys, type ConnectionBrief, useConnections, useDatahubTables, useTableNames, useFormList, useMyLists, useTableColumns, useTemplates } from "./api";

const none = <option value="">Chọn</option>;
/** A value that is no longer in the list (a deleted table) stays visible so the person sees what is saved. */
const keep = (value: string, known: boolean) => (value && !known ? <option value={value}>Mục đã bị xoá</option> : null);

export function TablePicker({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  const q = useDatahubTables();
  const items = q.data ?? [];
  // A table the person cannot list (the Deals table of a tree, seen by an Admin) is still named by the server when an automation they see uses it.
  const unlisted = !!value && !q.isLoading && !items.some((t) => t.id === value);
  const served = useTableNames(unlisted ? [value] : []);
  const servedName = unlisted ? served.data?.find((t) => t.id === value)?.name : undefined;
  const groups = [...new Set(items.map((t) => t.datahub))];
  return (
    <Select searchable value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled}>
      {none}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {items.filter((t) => t.datahub === g).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </optgroup>
      ))}
      {servedName && <option value={value}>{servedName}</option>}
      {keep(value, items.some((t) => t.id === value) || q.isLoading || !!servedName || (unlisted && served.isLoading))}
    </Select>
  );
}

export function ColumnPicker({ tableId, value, onChange, label, dates, disabled }: { tableId: string | null | undefined; value: string; onChange: (v: string) => void; label: string; dates?: boolean; disabled?: boolean }) {
  const q = useTableColumns(tableId);
  const all = q.data ?? [];
  const cols = dates ? all.filter((c) => c.type === "date" || c.type === "datetime" || c.type === "formula") : all;
  return (
    <Select searchable value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled || !tableId}>
      {none}
      {cols.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
      {keep(value, cols.some((c) => c.key === value) || q.isLoading || !tableId)}
    </Select>
  );
}

export function ListPicker({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  const q = useMyLists();
  const items = q.data ?? [];
  return (
    <Select searchable value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled}>
      {none}
      {items.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      {keep(value, items.some((l) => l.id === value) || q.isLoading)}
    </Select>
  );
}

export function TemplatePicker({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  const q = useTemplates();
  const items = q.data ?? [];
  return (
    <Select searchable value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled}>
      {none}
      {items.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      {keep(value, items.some((t) => t.id === value) || q.isLoading)}
    </Select>
  );
}

export function FormPicker({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  const q = useFormList();
  const items = q.data?.items ?? [];
  return (
    <Select searchable value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled}>
      {none}
      {items.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
      {keep(value, items.some((f) => f.id === value) || q.isLoading)}
    </Select>
  );
}

const ADD_KEY = "__add__";

/**
 * The API key of an HTTP step: the keys this automation can use (a personal one: mine; Quản lý Deal: the tree's), "Thêm khoá" at the end of the list, and "Sửa" / "Xoá"
 * under the one chosen. The server keeps the rights (a person who only looks sees no buttons). The value of a key is never shown.
 */
export function ConnectionPicker({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  const q = useConnections();
  const qc = useQueryClient();
  const auto = useScope()?.automation;
  const [dialog, setDialog] = useState<{ edit: ConnectionBrief | null } | null>(null);
  const [del, setDel] = useState<ConnectionBrief | null>(null);
  const items = (q.data ?? []).filter((c) => !auto || (auto.kind === "personal" ? c.kind === "personal" : c.kind === "tree" && (!auto.treeManagerId || c.tree_manager_id === auto.treeManagerId)));
  const chosen = items.find((c) => c.id === value) ?? null;
  const manage = !!auto && !disabled;
  const rm = useMutation({
    mutationFn: (c: ConnectionBrief) => api("DELETE", `/automation-connections/${c.id}?version=${c.version}`),
    onSuccess: (_r, c) => { setDel(null); if (c.id === value) onChange(""); notify.ok("Đã xoá khoá API"); void qc.invalidateQueries({ queryKey: auKeys.connections }); },
    onError: (e) => { setDel(null); notify.error(errorMessage(e)); },
  });
  return (
    <div className="flex flex-col gap-1.5">
      <Select searchable={false} value={value} onChange={(e) => (e.target.value === ADD_KEY ? setDialog({ edit: null }) : onChange(e.target.value))} aria-label={label} disabled={disabled}>
        <option value="">Không dùng khoá</option>
        {items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        {keep(value, items.some((c) => c.id === value) || q.isLoading)}
        {manage && <option value={ADD_KEY}>+ Thêm khoá</option>}
      </Select>
      {manage && chosen && (
        <div className="flex gap-3 text-xs">
          <button type="button" className="font-medium text-primary hover:underline" onClick={() => setDialog({ edit: chosen })} data-testid="key-edit">Sửa khoá</button>
          <button type="button" className="font-medium text-bad hover:underline" onClick={() => setDel(chosen)} data-testid="key-delete">Xoá khoá</button>
        </div>
      )}
      {dialog && auto && <ConnectionDialog key={dialog.edit?.id ?? "new"} edit={dialog.edit} kind={auto.kind} treeManagerId={auto.treeManagerId} onClose={() => setDialog(null)} onSaved={(id) => { if (!dialog.edit) onChange(id); }} />}
      {del && (
        <ConfirmDialog title="Xoá khoá API" message={del.used_by > 0 ? `Xoá "${del.name}"? ${del.used_by} automation đang dùng khoá này, các bước HTTP của chúng sẽ báo lỗi cho tới khi chọn khoá khác.` : `Xoá "${del.name}"?`} confirmLabel="Xoá" busy={rm.isPending} onConfirm={() => rm.mutate(del)} onClose={() => setDel(null)} />
      )}
    </div>
  );
}

/** One person, chosen from the list (the picker keeps ids; this one holds a single id). */
export function PersonPicker({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return <PeopleField label={label} value={value ? [value] : []} teams={false} onChange={(ids) => onChange(ids.filter((i) => i !== value).pop() ?? ids[0] ?? "")} />;
}
