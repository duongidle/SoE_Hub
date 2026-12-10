import { useQueryClient } from "@tanstack/react-query";
import { EyeOff, Pencil, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/form";
import { Skeleton } from "@/components/ui/skeleton";
import { notify } from "@/components/ui/toast";
import type { ColumnBody } from "@/lib/datahub/api";
import type { TableDetail } from "@/lib/datahub/types";
import { ColumnEditor, type ColumnAdapter } from "@/pages/datahub/column-editor";
import { Grip, SortableItem, SortableRoot } from "@/pages/datahub/sortable";
import { patch, post, put, useAct, useFieldDefs, WS } from "./api";
import { fieldColumn, REGIONS, REGION_LABEL, reorderWithin } from "./field-model";
import type { FieldOut, FieldRegion } from "./types";

const WHO: Record<FieldRegion, string> = { description: "người giao điền", result: "người nhận điền", review: "người duyệt điền" };
const TYPE_LABEL: Record<string, string> = { text: "Văn bản", long_text: "Văn bản dài", number: "Số", currency: "Tiền", percent: "Phần trăm", date: "Ngày", datetime: "Ngày giờ", checkbox: "Checkbox", rating: "Đánh giá", single_select: "Chọn một", multi_select: "Chọn nhiều", user: "Người", email: "Email", phone: "Điện thoại", url: "Link", attachment: "File" };

/** The editor of a set of fields wants a table; a set of fields is not one, so it gets the part the form reads (the names to keep unique). */
const pseudoTable = (fields: FieldOut[]): TableDetail => ({ id: "ws-fields", datahub_id: "", datahub_name: "", name: "Trường", description: null, position: 0, row_count: 0, access: "owner", version: 1, owner_id: "", columns: fields.filter((f) => !f.hidden).map(fieldColumn), max_columns: 50 }) as TableDetail;

/** Where the shared column editor saves a Workhub field (design module10 3.3). The type never changes after creation, so `changeType` is not offered by the form. */
function adapterFor(listId: string | null, region: FieldRegion, refresh: () => Promise<unknown>): ColumnAdapter {
  const never = () => Promise.reject(new Error("Không đổi được kiểu của trường đã tạo."));
  return {
    create: (b: ColumnBody) => post("/workspace/fields", { ...(listId ? { list_id: listId } : {}), region, type: b.type, name: b.name, hint: b.description ?? null, required: !!b.required, default_value: b.default_value ?? undefined, config: b.config }),
    update: (id, b) => patch(`/workspace/fields/${id}`, { name: b.name, hint: b.description ?? null, required: !!b.required, default_value: b.default_value ?? null, ...(b.config ? { config: b.config } : {}), version: (b as { version?: number }).version }),
    changeType: never,
    preview: never as never,
    optionImpact: () => Promise.resolve({ renames: [], formulas: [] }),
    refresh,
  };
}

function FieldRow({ f, canEdit, onEdit, onHide }: { f: FieldOut; canEdit: boolean; onEdit: () => void; onHide: () => void }) {
  return (
    <SortableItem id={f.id} axis="y" disabled={!canEdit} render={(box, grip) => (
      <li ref={box.ref} style={box.style} className="flex min-h-11 items-center gap-1 rounded-lg border border-border-soft bg-card px-1 sm:min-h-9" data-testid="field-def-row">
        {canEdit ? <Grip label={`Kéo trường ${f.name}`} props={grip} /> : <span className="w-6 shrink-0" aria-hidden />}
        <span className="min-w-0 flex-1 truncate text-sm" title={f.name}>{f.name}</span>
        {f.required && <Badge tone="warn">Bắt buộc</Badge>}
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{TYPE_LABEL[f.type] ?? f.type}</span>
        {canEdit && <Button variant="ghost" className="!px-2" aria-label={`Sửa trường ${f.name}`} onClick={onEdit}><Pencil size={15} aria-hidden /></Button>}
        {canEdit && <Button variant="ghost" className="!px-2" aria-label={`Ẩn trường ${f.name}`} onClick={onHide}><EyeOff size={15} aria-hidden /></Button>}
      </li>
    )} />
  );
}

/**
 * The fields of a list in its three regions, or the default set of the tree (`listId` null; the Manager's). Add, edit with the Datahub column editor, drag to
 * reorder inside a region, hide ("xoá" only hides: the values stay) and show again.
 */
export function FieldsEditor({ listId, canEdit }: { listId: string | null; canEdit: boolean }) {
  const q = useFieldDefs(listId, true);
  const act = useAct();
  const qc = useQueryClient();
  const [form, setForm] = useState<{ region: FieldRegion; field?: FieldOut } | null>(null);
  const all = q.data ?? [];
  const shown = all.filter((f) => !f.hidden);
  const hidden = all.filter((f) => f.hidden);
  const refresh = () => qc.invalidateQueries({ queryKey: [WS] });
  const reorder = (region: FieldRegion, ids: string[]) => void act(() => put("/workspace/fields/order", { ...(listId ? { list_id: listId } : {}), ids: reorderWithin(shown, region, ids) }));
  const hide = (f: FieldOut, h: boolean) => void act(() => put(`/workspace/fields/${f.id}/hidden`, { hidden: h })).then((r) => { if (r && h) notify.ok(`Đã ẩn "${f.name}". Giá trị cũ vẫn giữ.`); });
  if (q.isLoading) return <Skeleton className="h-32 w-full" />;
  return (
    <div className="flex flex-col gap-5" data-testid="settings-fields">
      {!canEdit && <p className="text-sm text-muted-foreground">{listId ? "Chỉ Quản lý list sửa được các trường." : "Chỉ Manager của cây sửa được bộ trường mặc định."}</p>}
      {REGIONS.map((region) => {
        const list = shown.filter((f) => f.region === region);
        return (
          <section key={region} aria-label={REGION_LABEL[region]} className="flex flex-col gap-2" data-testid={`field-region-${region}`}>
            <h4 className="text-sm font-semibold">{REGION_LABEL[region]} <span className="font-normal text-muted-foreground">· {WHO[region]}</span></h4>
            {list.length === 0 ? <p className="text-sm text-faint">Chưa có trường nào.</p> : (
              <SortableRoot ids={list.map((f) => f.id)} axis="y" onReorder={(ids) => reorder(region, ids)}>
                <ul className="flex flex-col gap-1.5">{list.map((f) => <FieldRow key={f.id} f={f} canEdit={canEdit} onEdit={() => setForm({ region, field: f })} onHide={() => hide(f, true)} />)}</ul>
              </SortableRoot>
            )}
            {canEdit && <div><Button variant="secondary" onClick={() => setForm({ region })} data-testid={`add-field-${region}`}><Plus size={15} aria-hidden />Thêm trường</Button></div>}
          </section>
        );
      })}
      {hidden.length > 0 && (
        <section aria-label="Trường đã ẩn" className="flex flex-col gap-1.5 border-t border-border-soft pt-3" data-testid="hidden-fields">
          <h4 className="text-sm font-semibold">Đã ẩn <span className="font-normal text-muted-foreground">· {hidden.length}</span></h4>
          <ul className="flex flex-col gap-1.5">
            {hidden.map((f) => (
              <li key={f.id} className="flex min-h-11 items-center gap-2 rounded-lg border border-border-soft px-2 text-sm text-muted-foreground sm:min-h-9">
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="shrink-0 text-xs">{REGION_LABEL[f.region]}</span>
                {canEdit && <Button variant="ghost" className="!px-2" aria-label={`Hiện lại trường ${f.name}`} onClick={() => hide(f, false)}><RotateCcw size={15} aria-hidden /></Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {form && <ColumnEditor workhub table={pseudoTable(all)} column={form.field ? fieldColumn(form.field) : undefined} adapter={adapterFor(listId, form.region, refresh)} onClose={() => setForm(null)} />}
    </div>
  );
}
