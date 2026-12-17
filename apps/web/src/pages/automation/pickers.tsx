import { PeopleField } from "@/components/ui/people-field";
import { Select } from "@/components/ui/form";
import { useConnections, useDatahubTables, useTableNames, useFormList, useMyLists, useTableColumns, useTemplates } from "./api";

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

export function ConnectionPicker({ value, onChange, label, disabled }: { value: string; onChange: (v: string) => void; label: string; disabled?: boolean }) {
  const q = useConnections();
  const items = q.data ?? [];
  return (
    <Select searchable value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} disabled={disabled}>
      <option value="">Không dùng kết nối</option>
      {items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      {keep(value, items.some((c) => c.id === value) || q.isLoading)}
    </Select>
  );
}

/** One person, chosen from the list (the picker keeps ids; this one holds a single id). */
export function PersonPicker({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return <PeopleField label={label} value={value ? [value] : []} teams={false} onChange={(ids) => onChange(ids.filter((i) => i !== value).pop() ?? ids[0] ?? "")} />;
}
