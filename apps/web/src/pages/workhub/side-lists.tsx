import { ChevronDown, Folder, FolderOpen, LayoutTemplate, MoreHorizontal, Pin, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Select } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { ConfirmDialog } from "@/components/ui/form";
import { cn } from "@/lib/utils";
import { del, put, useAct, useFolders, useMyLists } from "./api";
import { carries, LIST_MIME, readIds, TASKS_MIME, useSideDrops } from "./drag-tasks";
import { ListIconView } from "./list-icons";
import { FolderDialog, MoveToFolderDialog, NewListDialog } from "./list-dialogs";
import { DuplicateListDialog, TemplatesDialog } from "./templates";
import type { FolderBrief, ListBrief } from "./types";

const SHUT_KEY = "workhub-folders-shut";
const readShut = (): Set<string> => {
  try { return new Set(JSON.parse(localStorage.getItem(SHUT_KEY) ?? "[]") as string[]); } catch { return new Set(); }
};
const hasEmoji = (s: string | null): s is string => !!s && (/\p{Extended_Pictographic}/u.test(s) || s.startsWith("lucide:"));

function ListButton({ l, active, depth, onPick, onMove, onDuplicate }: { l: ListBrief; active: boolean; depth: number; onPick: (id: string) => void; onMove: (l: ListBrief) => void; onDuplicate: (l: ListBrief) => void }) {
  const act = useAct();
  const drops = useSideDrops();
  const [over, setOver] = useState(false);
  const open = l.status === "active" || l.status === "paused";
  return (
    <div className={cn("group relative flex items-center rounded-lg", over && "bg-primary-soft ring-1 ring-primary")} data-testid="nav-list-row"
      onDragOver={(e) => { if (open && carries(e, TASKS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { setOver(false); if (open && carries(e, TASKS_MIME)) { e.preventDefault(); void drops.toList(l.id, readIds(e)); } }}>
      <button type="button" draggable onDragStart={(e) => { e.dataTransfer.setData(LIST_MIME, l.id); e.dataTransfer.effectAllowed = "move"; }} onClick={() => onPick(l.id)} aria-current={active ? "page" : undefined} data-testid="nav-list" title={l.name} style={{ paddingLeft: 8 + depth * 14 }}
        className={cn("flex h-[34px] min-w-0 flex-1 items-center gap-2.5 truncate rounded-lg pr-2 text-left text-[13px]", active ? "bg-primary-soft font-medium text-primary" : "text-foreground hover:bg-muted")}>
        <span className="grid w-[18px] shrink-0 place-items-center">
          {hasEmoji(l.icon ?? null) ? <ListIconView icon={l.icon} size={14} className="shrink-0" style={l.color ? { color: l.color } : undefined} /> : <span aria-hidden className="size-2 rounded-[3px] bg-faint" style={l.color ? { background: l.color } : undefined} />}
        </span>
        {l.pinned && <Pin size={11} aria-hidden className="shrink-0 text-faint" />}
        <span className="truncate">{l.name}</span>
      </button>
      <Menu trigger={<button type="button" aria-label={`Thao tác với list ${l.name}`} className="absolute right-1 grid size-7 place-items-center rounded-md bg-card text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100"><MoreHorizontal size={14} aria-hidden /></button>}>
        <MenuItem onSelect={() => void act(() => put(`/workspace/lists/${l.id}/pin`, { pinned: !l.pinned }))}>{l.pinned ? "Bỏ ghim" : "Ghim lên đầu"}</MenuItem>
        <MenuItem onSelect={() => onMove(l)}>Đưa vào thư mục…</MenuItem>
        <MenuItem onSelect={() => onDuplicate(l)}>Nhân bản list…</MenuItem>
      </Menu>
    </div>
  );
}

/**
 * The side bar of lists (design 9.1, 2.2): pinned lists on top, then the shared and personal folders as a tree (fold and unfold, remembered on this
 * device), then the lists that are in no folder. The server decides which lists and folders the person sees; a folder is never a permission.
 */
export function SideLists({ listId, onPick, canShared, onOverview, overviewActive, onTreeFields }: { listId: string | null; onPick: (id: string) => void; canShared: boolean; /** "Các list" (the table of every list) lives in the "..." menu of the block. */ onOverview: () => void; overviewActive?: boolean; /** The manager of the tree edits the default custom fields here. */ onTreeFields?: () => void }) {
  const act = useAct();
  const drops = useSideDrops();
  const [overFolder, setOverFolder] = useState<string | null>(null);
  const [newList, setNewList] = useState(false);
  const [folderDlg, setFolderDlg] = useState<{ folder?: FolderBrief; parent?: string | null; scope?: "shared" | "personal" } | null>(null);
  const [moving, setMoving] = useState<ListBrief | null>(null);
  const [doomed, setDoomed] = useState<FolderBrief | null>(null);
  const [templates, setTemplates] = useState(false);
  const [dup, setDup] = useState<ListBrief | null>(null);
  const lists = useMyLists();
  const folders = useFolders();
  const [shut, setShut] = useState<Set<string>>(readShut);
  const toggle = (id: string) => setShut((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    try { localStorage.setItem(SHUT_KEY, JSON.stringify([...n])); } catch { /* storage may be blocked: the fold is only a convenience */ }
    return n;
  });
  const byId = useMemo(() => new Map((lists.data ?? []).map((l) => [l.id, l] as const)), [lists.data]);
  const kids = useMemo(() => {
    const m = new Map<string | null, FolderBrief[]>();
    for (const f of folders.data ?? []) m.set(f.parent_id, [...(m.get(f.parent_id) ?? []), f]);
    return m;
  }, [folders.data]);
  const inFolder = useMemo(() => new Set((folders.data ?? []).flatMap((f) => f.list_ids)), [folders.data]);
  const pinned = (lists.data ?? []).filter((l) => l.pinned);
  const loose = (lists.data ?? []).filter((l) => !inFolder.has(l.id));
  const folderIds = new Set((folders.data ?? []).map((f) => f.id));

  const renderFolder = (f: FolderBrief, depth: number): React.ReactNode => {
    const open = !shut.has(f.id);
    const mine = f.list_ids.map((id) => byId.get(id)).filter((l): l is ListBrief => !!l);
    const Icon = open ? FolderOpen : Folder;
    return (
      <div key={f.id} data-testid="nav-folder">
        <div className={cn("group relative flex items-center rounded-lg", overFolder === f.id && "bg-primary-soft ring-1 ring-primary")}
          onDragOver={(e) => { if (carries(e, LIST_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOverFolder(f.id); } }}
          onDragLeave={() => setOverFolder(null)}
          onDrop={(e) => { setOverFolder(null); const id = e.dataTransfer.getData(LIST_MIME); if (id) { e.preventDefault(); void drops.toFolder(id, f); } }}>
        <button type="button" onClick={() => toggle(f.id)} aria-expanded={open} title={f.name} style={{ paddingLeft: 8 + depth * 14 }} className="flex h-[34px] min-w-0 flex-1 items-center gap-1.5 truncate rounded-lg pr-2 text-left text-[13px] text-foreground hover:bg-muted">
          <ChevronDown size={12} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          {hasEmoji(f.icon) ? <ListIconView icon={f.icon} size={14} className="shrink-0" style={f.color ? { color: f.color } : undefined} /> : <Icon size={14} aria-hidden className="shrink-0" style={f.color ? { color: f.color } : undefined} />}
          <span className="truncate font-medium">{f.name}</span>
          <span className="sr-only">{f.scope === "personal" ? "thư mục riêng" : "thư mục chung"}</span>
        </button>
        {f.can_change && (
          <Menu trigger={<button type="button" aria-label={`Thao tác với thư mục ${f.name}`} className="absolute right-1 grid size-7 place-items-center rounded-md bg-card text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100"><MoreHorizontal size={14} aria-hidden /></button>}>
            <MenuItem onSelect={() => setFolderDlg({ folder: f })}>Sửa tên, icon, màu</MenuItem>
            <MenuItem onSelect={() => setFolderDlg({ parent: f.id, scope: f.scope })}>Thêm thư mục con</MenuItem>
            <MenuSeparator />
            <MenuItem danger onSelect={() => setDoomed(f)}>Xoá thư mục</MenuItem>
          </Menu>
        )}
        </div>
        {open && (
          <div className="flex flex-col gap-0.5">
            {(kids.get(f.id) ?? []).map((c) => renderFolder(c, depth + 1))}
            {mine.map((l) => <ListButton key={l.id} l={l} active={listId === l.id} depth={depth + 1} onPick={onPick} onMove={setMoving} onDuplicate={setDup} />)}
          </div>
        )}
      </div>
    );
  };

  // A folder whose parent is not visible to this person is shown at the root.
  const roots = (folders.data ?? []).filter((f) => f.parent_id === null || !folderIds.has(f.parent_id));
  const shared = roots.filter((f) => f.scope === "shared");
  const personal = roots.filter((f) => f.scope === "personal");
  const head = (t: string) => <div className="px-2 pb-0.5 pt-2 text-xs text-faint">{t}</div>;
  const newMenu = (
    <Menu align="start" trigger={<button type="button" aria-label="Tạo list hoặc thư mục" data-testid="side-new" className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><Plus size={15} aria-hidden /></button>}>
      <MenuItem onSelect={() => setNewList(true)}>List mới</MenuItem>
      <MenuItem onSelect={() => setTemplates(true)}>Tạo list từ mẫu…</MenuItem>
      <MenuItem onSelect={() => setFolderDlg({})}>Thư mục mới</MenuItem>
    </Menu>
  );
  return (
    <div className="mt-2.5 hidden min-h-0 border-t border-border-soft pt-2.5 lg:flex lg:flex-col" data-testid="side-lists">
      <div className="flex items-center justify-between py-1 pl-2 pr-1"><span className="text-xs font-medium text-muted-foreground">Task list</span>
        <span className="flex items-center">
          <Menu align="start" trigger={<button type="button" aria-label="Thêm cho Task list" data-testid="side-more" className={cn("grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground", overviewActive && "text-primary")}><MoreHorizontal size={14} aria-hidden /></button>}>
            <MenuItem onSelect={onOverview} data-testid="nav-lists">Các list</MenuItem>
            <MenuItem onSelect={() => setTemplates(true)}>Tạo list từ mẫu…</MenuItem>
            {onTreeFields && <MenuItem onSelect={onTreeFields} data-testid="nav-tree-fields">Trường tuỳ chỉnh mặc định…</MenuItem>}
          </Menu>
          {newMenu}
        </span>
      </div>
      {!pinned.length && !folders.data?.length && !loose.length && <p className="px-3 py-1 text-xs text-faint">Chưa có list nào.</p>}
      <div className="contain-scroll-y flex max-h-[50dvh] flex-col gap-0.5 overflow-y-auto">
        {pinned.length > 0 && <>{head("Đã ghim")}{pinned.map((l) => <ListButton key={l.id} l={l} active={listId === l.id} depth={0} onPick={onPick} onMove={setMoving} onDuplicate={setDup} />)}</>}
        {shared.length > 0 && <>{head("Thư mục chung")}{shared.map((f) => renderFolder(f, 0))}</>}
        {personal.length > 0 && <>{head("Thư mục của tôi")}{personal.map((f) => renderFolder(f, 0))}</>}
        {loose.length > 0 && <>{(pinned.length > 0 || (folders.data?.length ?? 0) > 0) && head("Chưa vào thư mục")}{loose.map((l) => <ListButton key={l.id} l={l} active={listId === l.id} depth={0} onPick={onPick} onMove={setMoving} onDuplicate={setDup} />)}</>}
      </div>
      {newList && <NewListDialog onClose={() => setNewList(false)} onCreated={onPick} />}
      {templates && <TemplatesDialog onClose={() => setTemplates(false)} onCreated={onPick} />}
      {dup && <DuplicateListDialog list={dup} onClose={() => setDup(null)} onCreated={onPick} />}
      {folderDlg && <FolderDialog {...folderDlg} canShared={canShared} onClose={() => setFolderDlg(null)} />}
      {moving && <MoveToFolderDialog list={moving} onClose={() => setMoving(null)} />}
      {doomed && <ConfirmDialog title={`Xoá thư mục «${doomed.name}»`} message="Các list bên trong ra ngoài thư mục, không bị xoá." confirmLabel="Xoá thư mục" onClose={() => setDoomed(null)} onConfirm={() => void act(() => del(`/workspace/folders/${doomed.id}`)).then(() => setDoomed(null))} />}
    </div>
  );
}

/** A phone has no side bar: the lists are one choice box above the screen (design 9.8). */
export function MobileLists({ listId, onPick }: { listId: string | null; onPick: (id: string | null) => void }) {
  const lists = useMyLists();
  const [newList, setNewList] = useState(false);
  const [templates, setTemplates] = useState(false);
  return (
    <div className="flex gap-2 lg:hidden" data-testid="mobile-lists">
      <Select value={listId ?? ""} onChange={(e) => onPick(e.target.value || null)} aria-label="Chọn list">
        <option value="">Chọn list…</option>
        {(lists.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </Select>
      <button type="button" aria-label="List mới" onClick={() => setNewList(true)} className="grid size-11 shrink-0 place-items-center rounded-lg border border-border bg-card"><Plus size={16} aria-hidden /></button>
      <button type="button" aria-label="Tạo list từ mẫu" onClick={() => setTemplates(true)} className="grid size-11 shrink-0 place-items-center rounded-lg border border-border bg-card"><LayoutTemplate size={16} aria-hidden /></button>
      {newList && <NewListDialog onClose={() => setNewList(false)} onCreated={onPick} />}
      {templates && <TemplatesDialog onClose={() => setTemplates(false)} onCreated={onPick} />}
    </div>
  );
}
