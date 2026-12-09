import { ChevronDown, Folder, FolderOpen, Pin } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useFolders, useMyLists } from "./api";
import type { FolderBrief, ListBrief } from "./types";

const SHUT_KEY = "workhub-folders-shut";
const readShut = (): Set<string> => {
  try { return new Set(JSON.parse(localStorage.getItem(SHUT_KEY) ?? "[]") as string[]); } catch { return new Set(); }
};
const hasEmoji = (s: string | null): s is string => !!s && /\p{Extended_Pictographic}/u.test(s);

function ListButton({ l, active, depth, onPick }: { l: ListBrief; active: boolean; depth: number; onPick: (id: string) => void }) {
  return (
    <button type="button" onClick={() => onPick(l.id)} aria-current={active ? "page" : undefined} data-testid="nav-list" title={l.name} style={{ paddingLeft: 12 + depth * 14 }}
      className={cn("flex min-h-9 items-center gap-1.5 truncate rounded-lg pr-3 text-left text-sm", active ? "bg-primary-soft font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
      {l.pinned && <Pin size={12} aria-hidden className="shrink-0" />}
      <span className="truncate">{l.name}</span>
    </button>
  );
}

/**
 * The side bar of lists (design 9.1, 2.2): pinned lists on top, then the shared and personal folders as a tree (fold and unfold, remembered on this
 * device), then the lists that are in no folder. The server decides which lists and folders the person sees; a folder is never a permission.
 */
export function SideLists({ listId, onPick }: { listId: string | null; onPick: (id: string) => void }) {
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
        <button type="button" onClick={() => toggle(f.id)} aria-expanded={open} title={f.name} style={{ paddingLeft: 12 + depth * 14 }} className="flex min-h-9 w-full items-center gap-1.5 truncate rounded-lg pr-3 text-left text-sm text-foreground hover:bg-muted">
          <ChevronDown size={12} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          {hasEmoji(f.icon) ? <span aria-hidden className="shrink-0 text-sm leading-none">{f.icon}</span> : <Icon size={14} aria-hidden className="shrink-0" style={f.color ? { color: f.color } : undefined} />}
          <span className="truncate font-medium">{f.name}</span>
          <span className="sr-only">{f.scope === "personal" ? "thư mục riêng" : "thư mục chung"}</span>
        </button>
        {open && (
          <div className="flex flex-col gap-0.5">
            {(kids.get(f.id) ?? []).map((c) => renderFolder(c, depth + 1))}
            {mine.map((l) => <ListButton key={l.id} l={l} active={listId === l.id} depth={depth + 1} onPick={onPick} />)}
          </div>
        )}
      </div>
    );
  };

  // A folder whose parent is not visible to this person is shown at the root.
  const roots = (folders.data ?? []).filter((f) => f.parent_id === null || !folderIds.has(f.parent_id));
  const shared = roots.filter((f) => f.scope === "shared");
  const personal = roots.filter((f) => f.scope === "personal");
  if (!pinned.length && !folders.data?.length && !loose.length) return null;
  const head = (t: string) => <div className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t}</div>;
  return (
    <div className="mt-3 hidden min-h-0 lg:flex lg:flex-col" data-testid="side-lists">
      <div className="contain-scroll-y flex max-h-[50dvh] flex-col gap-0.5 overflow-y-auto">
        {pinned.length > 0 && <>{head("Đã ghim")}{pinned.map((l) => <ListButton key={l.id} l={l} active={listId === l.id} depth={0} onPick={onPick} />)}</>}
        {shared.length > 0 && <>{head("Thư mục chung")}{shared.map((f) => renderFolder(f, 0))}</>}
        {personal.length > 0 && <>{head("Thư mục của tôi")}{personal.map((f) => renderFolder(f, 0))}</>}
        {loose.length > 0 && <>{head("List")}{loose.map((l) => <ListButton key={l.id} l={l} active={listId === l.id} depth={0} onPick={onPick} />)}</>}
      </div>
    </div>
  );
}
