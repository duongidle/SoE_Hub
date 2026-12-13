import { useState } from "react";
import { Button, Field, Input, Modal, Select } from "@/components/ui/form";
import { notify } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { patch, post, put, useAct, useFolders, useTemplates } from "./api";
import { IconPick } from "./list-icons";
import { CreateFromTemplateDialog } from "./templates";
import { cn } from "@/lib/utils";
import { DialogFoot } from "./choice-chip";
import { LIST_COLORS } from "./list-settings";
import type { FolderBrief, ListBrief, ListDetail } from "./types";

export function ColorPick({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-2" role="radiogroup" aria-label="Màu">
      <button type="button" role="radio" aria-checked={!value} aria-label="Không màu" onClick={() => onChange("")} className={`grid size-7 place-items-center rounded-full border text-xs text-muted-foreground ${!value ? "border-primary ring-2 ring-primary/30" : "border-border"}`}>–</button>
      {LIST_COLORS.map((c) => <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={`Màu ${c}`} onClick={() => onChange(c)} style={{ background: c }} className={`size-7 rounded-full ${value === c ? "ring-2 ring-primary ring-offset-2 ring-offset-card" : ""}`} />)}
    </div>
  );
}

const KIND_CARDS = [
  { value: "team" as const, title: "List của team", text: "Đội ngũ của list và Manager của cây thấy việc trong list." },
  { value: "personal" as const, title: "List cá nhân", text: "Chỉ bạn thấy list và việc bạn tự giao cho mình." },
];

/** New list (design 2.3; Module 12 V1-B): a name, a kind as two cards, and where to start from (an empty list or a template). The creator becomes the list's manager. */
export function NewListDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const act = useAct();
  const folders = useFolders();
  const templates = useTemplates();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"team" | "personal">("team");
  const [folder, setFolder] = useState("");
  const [from, setFrom] = useState("");
  const [color, setColor] = useState("");
  const [icon, setIcon] = useState("");
  const [iconOpen, setIconOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const shared = (folders.data ?? []).filter((f) => f.scope === "shared");
  const tpl = (templates.data ?? []).find((t) => t.id === from);
  const [make, setMake] = useState(false);
  const submit = async () => {
    if (tpl) { setMake(true); return; }
    setBusy(true);
    try {
      const r = await act(() => post<{ id: string }>("/workspace/lists", { name: name.trim(), kind, ...(color ? { color } : {}), ...(icon ? { icon } : {}), ...(kind === "team" && folder ? { folder_id: folder } : {}) }));
      if (r) { onClose(); onCreated(r.id); }
    } finally { setBusy(false); }
  };
  return (
    <Modal title="List mới" open onClose={onClose} dirty={!!name.trim()}
      footer={<DialogFoot><Button type="button" variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" form="new-list-form" loading={busy} disabled={!name.trim()} data-testid="new-list-submit">{tpl ? "Tiếp tục" : "Tạo list"}</Button></DialogFoot>}>
      <form id="new-list-form" className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void submit(); }}>
        <Field label="Tên list" required><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Tên list" data-testid="new-list-name" /></Field>
        <div role="radiogroup" aria-label="Loại list" className="grid grid-cols-2 gap-2">
          {KIND_CARDS.map((c) => (
            <button key={c.value} type="button" role="radio" aria-checked={kind === c.value} aria-label={c.title} onClick={() => setKind(c.value)} className={cn("flex flex-col gap-1 rounded-card border p-3 text-left", kind === c.value ? "border-primary bg-primary-soft" : "border-border hover:border-primary-border")}>
              <span className="text-sm font-semibold">{c.title}</span>
              <span className="text-xs text-muted-foreground">{c.text}</span>
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Bắt đầu từ">
            <Select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Bắt đầu từ"><option value="">List trống</option>{(templates.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>
          </Field>
          {kind === "team" && shared.length > 0 && !tpl && <Field label="Thư mục chung"><Select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Thư mục chung"><option value="">Không nằm trong thư mục</option>{shared.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field>}
          </div>
        {kind === "team" && !tpl && (
          <Field label="Màu và icon">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ColorPick value={color} onChange={setColor} />
              <Button type="button" variant="secondary" aria-expanded={iconOpen} data-testid="new-list-icon-btn" onClick={() => setIconOpen((x) => !x)}>{icon ? "Đổi icon" : "Chọn icon"}</Button>
            </div>
            {iconOpen && <div className="mt-2"><IconPick value={icon} onChange={setIcon} /></div>}
          </Field>
        )}
      </form>
      {make && tpl && <CreateFromTemplateDialog template={{ ...tpl, name: name.trim() || tpl.name }} onClose={() => setMake(false)} onCreated={(id) => { setMake(false); onClose(); onCreated(id); }} />}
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
        <Field label="Icon"><IconPick value={icon} onChange={setIcon} /></Field>
        <Field label="Màu"><ColorPick value={color} onChange={setColor} /></Field>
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
