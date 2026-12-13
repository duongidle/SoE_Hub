import type { FilterNode } from "@soe/shared";
import { ArrowDown, ArrowUp, Bookmark, Filter, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, Input, Modal } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { Popover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { movedIds } from "./bulk-model";
import { PathIcon, PATHS } from "./mock-icons";
import { del, patch, post, put, useAct, useSavedViews } from "./api";
import type { SavedView, ViewKind } from "./types";

/** What a saved view keeps of the screen (design 9.2, 9.5): kind of view, filter, group, sort and, for the Bảng, the columns. */
export interface ViewSnapshot { view_type: ViewKind | null; filter: FilterNode | undefined; group_by: string | null; sort: string | null; columns: string[] | null }

export function NameDialog({ title, initial = "", confirm, onSave, onClose }: { title: string; initial?: string; confirm: string; onSave: (name: string) => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const go = async () => { if (!name.trim() || busy) return; setBusy(true); const r = await onSave(name.trim()); setBusy(false); if (r) onClose(); };
  return (
    <Modal title={title} open onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="Tên" data-testid="view-name" placeholder="Tên" />
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" loading={busy} disabled={!name.trim()} data-testid="view-save">{confirm}</Button></div>
      </form>
    </Modal>
  );
}

/** The writes on saved views; each refreshes every Workhub query. Returns the view (or undefined when the server refused, with its message shown). */
export function useViewActions() {
  const act = useAct();
  return {
    create: (name: string, scope: "list" | "all", listId: string | null, s: ViewSnapshot) =>
      act(() => post<SavedView>("/workspace/views", { name, scope, list_id: scope === "list" ? listId : undefined, view_type: s.view_type, filter: s.filter ?? null, group_by: s.group_by, sort: s.sort, columns: s.columns })),
    update: (id: string, body: Record<string, unknown>) => act(() => patch<SavedView>(`/workspace/views/${id}`, body)),
    remove: (id: string) => act(() => del(`/workspace/views/${id}`)),
    reorder: (ids: string[]) => act(() => put("/workspace/views/order", { ids })),
  };
}

/** The views of one list (and the saved filters of the person) in a popover: apply, save the screen as a view, rename, change, reorder, delete. */
export function ListViewsMenu({ listId, snapshot, activeId, onApply, onActive }: { listId: string; snapshot: ViewSnapshot; activeId: string | null; onApply: (v: SavedView) => void; onActive: (id: string | null) => void }) {
  const views = useSavedViews(listId);
  const a = useViewActions();
  const [dlg, setDlg] = useState<{ kind: "new" } | { kind: "rename"; v: SavedView } | { kind: "delete"; v: SavedView } | null>(null);
  const [open, setOpen] = useState(false);
  const items = views.data ?? [];
  const mine = items.filter((v) => v.scope === "list");
  const filters = items.filter((v) => v.scope === "all" && v.view_type === null);
  const active = items.find((v) => v.id === activeId);
  const ids = items.map((v) => v.id);
  const row = (v: SavedView) => (
    <li key={v.id} className="group flex items-center" data-testid="view-row">
      <button type="button" onClick={() => { onApply(v); onActive(v.id); setOpen(false); }} className={cn("flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-primary-soft sm:min-h-9", v.id === activeId && "font-semibold text-primary")}>
        {v.view_type === null ? <Filter size={14} aria-hidden className="shrink-0" /> : <Bookmark size={14} aria-hidden className="shrink-0" />}<span className="truncate">{v.name}</span>
      </button>
      <Menu trigger={<button type="button" aria-label={`Thao tác với view ${v.name}`} className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted"><MoreHorizontal size={14} aria-hidden /></button>}>
        <MenuItem onSelect={() => setDlg({ kind: "rename", v })}>Đổi tên…</MenuItem>
        {v.scope === "list" && <MenuItem onSelect={() => void a.update(v.id, { ...snapshot, filter: snapshot.filter ?? null })}>Cập nhật theo màn hình hiện tại</MenuItem>}
        <MenuItem onSelect={() => { const n = movedIds(ids, v.id, -1); if (n) void a.reorder(n); }}><ArrowUp size={14} aria-hidden /> Lên</MenuItem>
        <MenuItem onSelect={() => { const n = movedIds(ids, v.id, 1); if (n) void a.reorder(n); }}><ArrowDown size={14} aria-hidden /> Xuống</MenuItem>
        <MenuSeparator />
        <MenuItem danger onSelect={() => setDlg({ kind: "delete", v })}>Xoá</MenuItem>
      </Menu>
    </li>
  );
  return (
    <>
      <Popover label="View đã lưu" open={open} onOpenChange={setOpen} width="w-[20rem]" modal trigger={<Button variant="secondary" data-testid="views-btn"><Bookmark size={15} aria-hidden /> {active ? active.name : "View"}</Button>}>
        <div className="flex flex-col gap-2" data-testid="views-menu">
          {items.length === 0 && <p className="px-1 text-sm text-muted-foreground">Chưa có view nào. Lưu màn hình hiện tại để dùng lại.</p>}
          {mine.length > 0 && <><p className="px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">View của list</p><ul>{mine.map(row)}</ul></>}
          {filters.length > 0 && <><p className="px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Bộ lọc đã lưu</p><ul>{filters.map(row)}</ul></>}
          <div className="flex justify-between gap-2 border-t border-border-soft pt-2">
            {activeId ? <Button variant="ghost" onClick={() => { onActive(null); setOpen(false); }}>Bỏ view</Button> : <span />}
            <Button variant="secondary" onClick={() => { setOpen(false); setDlg({ kind: "new" }); }} data-testid="view-new">Lưu màn hình này…</Button>
          </div>
        </div>
      </Popover>
      {dlg?.kind === "new" && <NameDialog title="Lưu view" confirm="Lưu" onClose={() => setDlg(null)} onSave={async (name) => { const r = await a.create(name, "list", listId, snapshot); if (r) onActive(r.id); return r; }} />}
      {dlg?.kind === "rename" && <NameDialog title="Đổi tên view" confirm="Đổi tên" initial={dlg.v.name} onClose={() => setDlg(null)} onSave={(name) => a.update(dlg.v.id, { name })} />}
      {dlg?.kind === "delete" && <ConfirmDialog title={`Xoá view «${dlg.v.name}»`} message="Chỉ xoá view đã lưu, không xoá việc nào." confirmLabel="Xoá view" onClose={() => setDlg(null)} onConfirm={() => void a.remove(dlg.v.id).then(() => { if (dlg.v.id === activeId) onActive(null); setDlg(null); })} />}
    </>
  );
}

/** The saved filters in the side bar, like the smart lists of TickTick: a click opens a screen with that filter. */
export function SideViews({ activeId, onPick, onGone }: { activeId: string | null; onPick: (id: string) => void; onGone: () => void }) {
  const views = useSavedViews();
  const a = useViewActions();
  const [dlg, setDlg] = useState<{ kind: "rename" | "delete"; v: SavedView } | null>(null);
  const items = (views.data ?? []).filter((v) => v.scope === "all" && v.view_type === null);
  if (items.length === 0) return null;
  const ids = items.map((v) => v.id);
  return (
    <div className="mt-2.5 flex min-h-0 flex-col" data-testid="side-views">
      <div className="px-2 py-1 text-xs font-medium text-muted-foreground">Bộ lọc</div>
      {items.map((v) => (
        <div key={v.id} className="group relative flex items-center" data-testid="side-view-row">
          <button type="button" onClick={() => onPick(v.id)} aria-current={activeId === v.id ? "page" : undefined} title={v.name} data-testid="side-view"
            className={cn("flex min-h-[34px] min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left text-[13px]", activeId === v.id ? "bg-primary-soft font-medium text-primary" : "text-foreground hover:bg-muted")}>
            <span className="grid w-[18px] shrink-0 place-items-center text-muted-foreground"><PathIcon d={PATHS.filter} size={14} stroke={2} /></span><span className="min-w-0 flex-1 truncate">{v.name}</span>
          </button>
          <Menu trigger={<button type="button" aria-label={`Thao tác với bộ lọc ${v.name}`} className="absolute right-1 grid size-7 place-items-center rounded-md bg-card text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100"><MoreHorizontal size={14} aria-hidden /></button>}>
            <MenuItem onSelect={() => setDlg({ kind: "rename", v })}>Đổi tên…</MenuItem>
            <MenuItem onSelect={() => { const n = movedIds(ids, v.id, -1); if (n) void a.reorder(n); }}><ArrowUp size={14} aria-hidden /> Lên</MenuItem>
            <MenuItem onSelect={() => { const n = movedIds(ids, v.id, 1); if (n) void a.reorder(n); }}><ArrowDown size={14} aria-hidden /> Xuống</MenuItem>
            <MenuSeparator />
            <MenuItem danger onSelect={() => setDlg({ kind: "delete", v })}>Xoá</MenuItem>
          </Menu>
        </div>
      ))}
      {dlg?.kind === "rename" && <NameDialog title="Đổi tên bộ lọc" confirm="Đổi tên" initial={dlg.v.name} onClose={() => setDlg(null)} onSave={(name) => a.update(dlg.v.id, { name })} />}
      {dlg?.kind === "delete" && <ConfirmDialog title={`Xoá bộ lọc «${dlg.v.name}»`} message="Chỉ xoá bộ lọc đã lưu, không xoá việc nào." confirmLabel="Xoá bộ lọc" onClose={() => setDlg(null)} onConfirm={() => { if (activeId === dlg.v.id) onGone(); void a.remove(dlg.v.id).then(() => setDlg(null)); }} />}
    </div>
  );
}
