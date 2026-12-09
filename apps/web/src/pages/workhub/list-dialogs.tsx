import { useState } from "react";
import { Button, Field, Input, Modal, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { patch, post, put, useAct, useFolders } from "./api";
import { LIST_COLORS } from "./list-settings";
import type { FolderBrief, ListBrief, ListDetail } from "./types";

function ColorPick({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-2" role="radiogroup" aria-label="Màu">
      <button type="button" role="radio" aria-checked={!value} aria-label="Không màu" onClick={() => onChange("")} className={`grid size-7 place-items-center rounded-full border text-xs text-muted-foreground ${!value ? "border-primary ring-2 ring-primary/30" : "border-border"}`}>–</button>
      {LIST_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={`Màu ${c}`} onClick={() => onChange(c)} style={{ background: c }} className={`size-7 rounded-full ${value === c ? "ring-2 ring-primary ring-offset-2 ring-offset-card" : ""}`} />)}
    </div>
  );
}

/** New list (design 2.3): a name and a kind; everything else is set later in the settings. The creator becomes the list's manager. */
export function NewListDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const act = useAct();
  const folders = useFolders();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"team" | "personal">("team");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const shared = (folders.data ?? []).filter((f) => f.scope === "shared");
  const submit = async () => {
    setBusy(true);
    try {
      const r = await act(() => post<{ id: string }>("/workspace/lists", { name: name.trim(), kind, ...(kind === "team" && folder ? { folder_id: folder } : {}) }));
      if (r) { onClose(); onCreated(r.id); }
    } finally { setBusy(false); }
  };
  return (
    <Modal title="List mới" open onClose={onClose} dirty={!!name.trim()}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void submit(); }}>
        <Field label="Tên list" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Tên list" data-testid="new-list-name" /></Field>
        <Field label="Loại" hint={kind === "team" ? "Đội ngũ của list thấy việc trong list; Manager của cây cũng thấy." : "Chỉ bạn thấy list và việc bạn tự giao cho mình."}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as "team" | "personal")} aria-label="Loại list"><option value="team">List của team</option><option value="personal">List cá nhân</option></Select>
        </Field>
        {kind === "team" && shared.length > 0 && <Field label="Thư mục chung"><Select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Thư mục chung"><option value="">Không nằm trong thư mục</option>{shared.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>}
        <div className="mt-2 flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" loading={busy} disabled={!name.trim()} data-testid="new-list-submit">Tạo list</Button></div>
      </form>
    </Modal>
  );
}

/** New folder, or the name, icon and colour of an existing one (design 2.2). `parent` makes a sub-folder. */
export function FolderDialog({ folder, scope, parent, canShared, onClose }: { folder?: FolderBrief; scope?: "shared" | "personal"; parent?: string | null; canShared: boolean; onClose: () => void }) {
  const act = useAct();
  const [name, setName] = useState(folder?.name ?? "");
  const [icon, setIcon] = useState(folder?.icon ?? "");
  const [color, setColor] = useState(folder?.color ?? "");
  const [sc, setSc] = useState<"shared" | "personal">(folder?.scope ?? scope ?? (canShared ? "shared" : "personal"));
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const body = { name: name.trim(), icon: icon.trim() || null, color: color || null };
      const r = folder ? await act(() => patch(`/workspace/folders/${folder.id}`, { ...body, version: folder.version })) : await act(() => post("/workspace/folders", { ...body, scope: sc, parent_id: parent ?? null }));
      if (r) onClose();
    } finally { setBusy(false); }
  };
  return (
    <Modal title={folder ? "Sửa thư mục" : parent ? "Thư mục con mới" : "Thư mục mới"} open onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void submit(); }}>
        <Field label="Tên thư mục" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Tên thư mục" data-testid="folder-name" /></Field>
        <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3">
          <Field label="Icon"><Input value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={8} placeholder="Emoji" aria-label="Icon (emoji)" /></Field>
          <Field label="Màu"><ColorPick value={color} onChange={setColor} /></Field>
        </div>
        {!folder && !parent && canShared && (
          <Field label="Loại" hint={sc === "shared" ? "Cả cây thấy thư mục này (chỉ khi có list họ mở được)." : "Chỉ bạn thấy, để sắp thanh bên theo ý mình."}>
            <Select value={sc} onChange={(e) => setSc(e.target.value as "shared" | "personal")} aria-label="Loại thư mục"><option value="shared">Thư mục chung</option><option value="personal">Thư mục của tôi</option></Select>
          </Field>
        )}
        <div className="mt-2 flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" loading={busy} disabled={!name.trim()} data-testid="folder-submit">{folder ? "Lưu" : "Tạo thư mục"}</Button></div>
      </form>
    </Modal>
  );
}

/**
 * "Đưa vào thư mục": the folders this person can use for the list: their own always, a shared one when they manage the list.
 * A shared folder is the list's folder for everybody; a personal one only moves it in this person's sidebar.
 */
export function MoveToFolderDialog({ list, onClose }: { list: ListBrief; onClose: () => void }) {
  const act = useAct();
  const folders = useFolders();
  const all = folders.data ?? [];
  const current = all.find((f) => f.list_ids.includes(list.id) && f.scope === "personal")?.id ?? "";
  const [pick, setPick] = useState(current);
  const personal = all.filter((f) => f.scope === "personal");
  const shared = list.kind === "team" && list.my_role === "manager" ? all.filter((f) => f.scope === "shared") : [];
  const submit = async () => {
    const target = all.find((f) => f.id === pick);
    if (target?.scope === "shared") {
      const d = await api<ListDetail>("GET", `/workspace/lists/${list.id}`);
      const r = await act(() => patch(`/workspace/lists/${list.id}`, { folder_id: target.id, version: d.version }));
      if (r) { notify.ok("Đã đưa list vào thư mục."); onClose(); }
    } else {
      const r = await act(() => put(`/workspace/lists/${list.id}/personal-folder`, { folder_id: pick || null }));
      if (r) { notify.ok(pick ? "Đã đưa list vào thư mục." : "Đã đưa list ra khỏi thư mục của tôi."); onClose(); }
    }
  };
  return (
    <Modal title={`Đưa «${list.name}» vào thư mục`} open onClose={onClose}>
      <Field label="Thư mục"><Select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Thư mục" data-testid="move-folder-select"><option value="">Không nằm trong thư mục của tôi</option>{personal.length > 0 && <optgroup label="Thư mục của tôi">{personal.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</optgroup>}{shared.length > 0 && <optgroup label="Thư mục chung">{shared.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</optgroup>}</Select></Field>
      <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button onClick={() => void submit()} data-testid="move-folder-submit">Đưa vào</Button></div>
    </Modal>
  );
}
