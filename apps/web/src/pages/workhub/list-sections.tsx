import { useState } from "react";
import { Button, ConfirmDialog, Input, Select } from "@/components/ui/form";
import { Grip, SortableItem, SortableRoot } from "@/pages/datahub/sortable";
import { del, patch, post, put, useAct, usePeopleByIds } from "./api";
import { PersonSelect, PersonValue } from "./fields";
import type { ListDetail, SectionOut } from "./types";

function SectionRow({ s, list, canEdit, onDelete }: { s: SectionOut; list: ListDetail; canEdit: boolean; onDelete: () => void }) {
  const act = useAct();
  const people = usePeopleByIds([s.default_approver_id]);
  const upd = (body: Record<string, unknown>) => act(() => patch(`/workspace/sections/${s.id}`, { ...body, version: s.version }));
  return (
    <SortableItem id={s.id} axis="y" disabled={!canEdit} render={(box, grip) => (
      <li ref={box.ref} style={box.style} className="flex flex-col gap-2 rounded-lg border border-border-soft bg-card p-2" data-testid="section-row">
        <div className="flex items-center gap-1">
          {canEdit && <Grip label={`Kéo nhóm ${s.name}`} props={grip} />}
          <Input defaultValue={s.name} key={`${s.id}-${s.version}`} readOnly={!canEdit} maxLength={120} aria-label="Tên nhóm" onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== s.name) void upd({ name: v }); else e.target.value = s.name; }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />
          {canEdit && <Button variant="ghost" onClick={onDelete}>Xoá</Button>}
        </div>
        <div className="flex flex-wrap items-center gap-2 pl-7 text-xs">
          <label className="flex items-center gap-1.5">Hạn<Input type="date" className="!w-auto" disabled={!canEdit} value={s.due_date ?? ""} onChange={(e) => void upd({ due_date: e.target.value || null })} aria-label={`Hạn của nhóm ${s.name}`} /></label>
          <Select disabled={!canEdit} value={s.approval ?? ""} onChange={(e) => void upd({ approval: e.target.value || null })} aria-label={`Duyệt của nhóm ${s.name}`} className="!w-auto"><option value="">Duyệt theo list</option><option value="required">Cần duyệt</option><option value="none">Không cần duyệt</option></Select>
          {canEdit && list.kind === "team" && <PersonSelect label="Người duyệt mặc định của nhóm" allowClear onPick={(p) => void upd({ default_approver_id: p?.id ?? null })} trigger={<Button variant="ghost" className="!min-h-9 text-xs"><PersonValue id={s.default_approver_id} name={s.default_approver_id ? people.get(s.default_approver_id)?.full_name : null} empty="Người duyệt: theo list" plain /></Button>} />}
        </div>
      </li>
    )} />
  );
}

/** Groups of work of a list (design 2.4): add, rename, set a deadline and approval, drag to reorder, delete (its tasks go to "Không có nhóm"). */
export function SectionsEditor({ list }: { list: ListDetail }) {
  const act = useAct();
  const [name, setName] = useState("");
  const [doomed, setDoomed] = useState<SectionOut | null>(null);
  const canEdit = list.can.edit_sections;
  const add = async () => { const n = name.trim(); if (!n) return; const r = await act(() => post(`/workspace/lists/${list.id}/sections`, { name: n })); if (r) setName(""); };
  return (
    <div className="flex flex-col gap-3" data-testid="settings-sections">
      {!canEdit && <p className="text-sm text-muted-foreground">Bạn không sửa được nhóm công việc của list này.</p>}
      {list.sections.length === 0 ? <p className="text-sm text-muted-foreground">List chưa chia nhóm. Việc nào cũng nằm ở "Không có nhóm".</p> : (
        <SortableRoot ids={list.sections.map((s) => s.id)} axis="y" onReorder={(ids) => void act(() => put(`/workspace/lists/${list.id}/sections/order`, { ids }))}>
          <ul className="flex flex-col gap-2">{list.sections.map((s) => <SectionRow key={s.id} s={s} list={list} canEdit={canEdit} onDelete={() => setDoomed(s)} />)}</ul>
        </SortableRoot>
      )}
      {canEdit && (
        <div className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Tên nhóm mới" aria-label="Tên nhóm mới" onKeyDown={(e) => { if (e.key === "Enter") void add(); }} />
          <Button variant="secondary" disabled={!name.trim()} onClick={() => void add()}>Thêm nhóm</Button>
        </div>
      )}
      {doomed && <ConfirmDialog title={`Xoá nhóm «${doomed.name}»`} message="Việc trong nhóm chuyển về Không có nhóm, không bị xoá." confirmLabel="Xoá nhóm" onClose={() => setDoomed(null)} onConfirm={() => void act(() => del(`/workspace/sections/${doomed.id}`)).then(() => setDoomed(null))} />}
    </div>
  );
}
