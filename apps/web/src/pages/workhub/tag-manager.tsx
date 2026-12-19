import { ChevronDown, MoreHorizontal, Plus, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, ConfirmDialog, Field, Input, Modal, Select } from "@/components/ui/form";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/dropdown";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { Skeleton } from "@/components/ui/skeleton";
import { matchScore } from "@/components/command-palette/match";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { del, patch, post, useAct, useTags } from "./api";
import { ColorPick } from "./list-dialogs";
import { NameDialog } from "./saved-views";
import { descendantsOf, tagTree, type TagBranch } from "./tag-model";
import type { TagNode } from "./types";
import { DialogHead } from "./choice-chip";

/** A tag as the person sees it in the tree: a dot in its colour (grey when it has none), its name. */
export function TagDot({ color }: { color: string | null }) {
  return <span className="size-2.5 shrink-0 rounded-full bg-faint" style={color ? { background: color } : undefined} aria-hidden />;
}

function ParentDialog({ tag, tags, onClose, onPick }: { tag: TagNode; tags: TagNode[]; onClose: () => void; onPick: (parent: string | null) => void }) {
  const banned = useMemo(() => new Set([tag.id, ...descendantsOf(tags, tag.id)]), [tags, tag.id]);
  const [v, setV] = useState(tag.parent_id ?? "");
  return (
    <Modal title={`Đổi tag cha của «${tag.name}»`} open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <Select value={v} onChange={(e) => setV(e.target.value)} aria-label="Tag cha"><option value="">Không có (tag đầu cây)</option>{tags.filter((t) => t.scope === tag.scope && !banned.has(t.id)).map((t) => <option key={t.id} value={t.id}>{t.path}</option>)}</Select>
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button onClick={() => onPick(v || null)}>Đổi</Button></div>
      </div>
    </Modal>
  );
}

function ColorDialog({ tag, onClose, onSave }: { tag: TagNode; onClose: () => void; onSave: (color: string | null) => Promise<unknown> }) {
  const [c, setC] = useState(tag.color ?? "");
  return (
    <Modal title={`Màu của tag «${tag.name}»`} open onClose={onClose}>
      <div className="flex flex-col gap-3">
        <ColorPick value={c} onChange={setC} />
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Huỷ</Button><Button onClick={() => void onSave(c || null).then((r) => { if (r) onClose(); })}>Lưu</Button></div>
      </div>
    </Modal>
  );
}

function NewTagDialog({ tags, onClose }: { tags: TagNode[]; onClose: () => void }) {
  const act = useAct();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"shared" | "personal">("personal");
  const [parent, setParent] = useState("");
  const [color, setColor] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const r = await act(() => post("/workspace/tags", { name: name.trim(), scope, color: color || undefined, parent_id: parent || undefined }));
    setBusy(false);
    if (r) onClose();
  };
  return (
    <Modal title="Tag mới" open onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Field label="Tên"><Input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="tag-name" /></Field>
        <Field label="Loại"><Select value={scope} onChange={(e) => { setScope(e.target.value as "shared" | "personal"); setParent(""); }} aria-label="Loại tag"><option value="personal">Riêng: chỉ bạn thấy</option><option value="shared">Chung: cả cây thấy</option></Select></Field>
        <Field label="Tag cha"><Select value={parent} onChange={(e) => setParent(e.target.value)} aria-label="Tag cha"><option value="">Không có (tag đầu cây)</option>{tags.filter((t) => t.scope === scope).map((t) => <option key={t.id} value={t.id}>{t.path}</option>)}</Select></Field>
        <Field label="Màu"><ColorPick value={color} onChange={setColor} /></Field>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Huỷ</Button><Button type="submit" loading={busy} disabled={!name.trim()} data-testid="tag-create">Tạo tag</Button></div>
      </form>
    </Modal>
  );
}

type Dlg = { kind: "rename" | "parent" | "color" | "delete"; tag: TagNode; info?: { tasks: number; children: number } };

/**
 * The writes on tags and their dialogs (rename, colour, parent, delete): one place for the side bar and the tag manager. `dialogs` is the node to render once;
 * `items` is the list the parent picker offers.
 */
export function useTagActions(items: TagNode[]) {
  const act = useAct();
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const setParent = (tag: TagNode, parent: string | null) => act(() => patch(`/workspace/tags/${tag.id}`, { parent_id: parent }));
  const tryDelete = async (tag: TagNode, confirm: boolean) => {
    try {
      await act(() => del(`/workspace/tags/${tag.id}${confirm ? "?confirm=true" : ""}`), (err) => {
        if (err instanceof ApiError && err.details?.reason === "tag_in_use") { setDlg({ kind: "delete", tag, info: { tasks: Number(err.details.tasks ?? 0), children: Number(err.details.children ?? 0) } }); return true; }
      });
    } finally { if (confirm) setDlg(null); }
  };
  const dialogs = (
    <>
      {dlg?.kind === "rename" && <NameDialog title="Đổi tên tag" confirm="Đổi tên" initial={dlg.tag.name} onClose={() => setDlg(null)} onSave={(name) => act(() => patch(`/workspace/tags/${dlg.tag.id}`, { name }))} />}
      {dlg?.kind === "color" && <ColorDialog tag={dlg.tag} onClose={() => setDlg(null)} onSave={(color) => act(() => patch(`/workspace/tags/${dlg.tag.id}`, { color }))} />}
      {dlg?.kind === "parent" && <ParentDialog tag={dlg.tag} tags={items} onClose={() => setDlg(null)} onPick={(p) => { const t = dlg.tag; setDlg(null); void setParent(t, p); }} />}
      {dlg?.kind === "delete" && <ConfirmDialog title={`Xoá tag «${dlg.tag.name}»`} message={`Tag đang gắn ở ${dlg.info?.tasks ?? 0} việc, sẽ được gỡ khỏi các việc đó.${(dlg.info?.children ?? 0) > 0 ? ` ${dlg.info!.children} tag con được đưa lên một tầng.` : ""}`} confirmLabel="Xoá tag" onClose={() => setDlg(null)} onConfirm={() => void tryDelete(dlg.tag, true)} />}
    </>
  );
  return { setParent, tryDelete, dialogs, ask: (kind: Dlg["kind"], tag: TagNode) => setDlg({ kind, tag }) };
}

/** The menu of one tag, the same in the side bar and in the manager. */
export function TagMenu({ tag, trigger, actions }: { tag: TagNode; trigger: React.ReactElement; actions: ReturnType<typeof useTagActions> }) {
  return (
    <Menu trigger={trigger}>
      <MenuItem onSelect={() => actions.ask("rename", tag)}>Đổi tên…</MenuItem>
      <MenuItem onSelect={() => actions.ask("color", tag)}>Đổi màu…</MenuItem>
      <MenuItem onSelect={() => actions.ask("parent", tag)}>Đổi tag cha…</MenuItem>
      {tag.parent_id && <MenuItem onSelect={() => void actions.setParent(tag, null)}>Đưa lên đầu cây</MenuItem>}
      <MenuSeparator />
      <MenuItem danger onSelect={() => void actions.tryDelete(tag, false)}>Xoá tag</MenuItem>
    </Menu>
  );
}

/** The manager of tags (Module 12 V1-C2): a search box, the tree with colour, use count and kind (Chung/Riêng), the menu of each tag and "Tag mới". The tree's folding is local to the dialog. */
export function TagManager({ onClose }: { onClose: () => void }) {
  const tags = useTags();
  const items = useMemo(() => tags.data ?? [], [tags.data]);
  const actions = useTagActions(items);
  const [q, setQ] = useState("");
  const [shut, setShut] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const searching = q.trim().length > 0;
  const found = useMemo(() => (searching ? items.filter((t) => matchScore(q, t.path) > 0) : []), [items, q, searching]);
  const tree = useMemo(() => tagTree(items), [items]);
  const toggle = (id: string) => setShut((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const line = (t: TagNode, depth: number, branch?: TagBranch) => (
    <li key={t.id} className="flex min-h-11 items-center gap-2 rounded-lg px-1 hover:bg-muted/60 sm:min-h-9" style={{ paddingLeft: 4 + depth * 20 }} data-testid="tag-manage-row" data-tag-id={t.id}>
      {branch && branch.children.length > 0
        ? <button type="button" aria-expanded={!shut.has(t.id)} aria-label={shut.has(t.id) ? "Mở các tag con" : "Gập các tag con"} onClick={() => toggle(t.id)} className="grid size-6 shrink-0 place-items-center text-muted-foreground"><ChevronDown size={12} aria-hidden className={cn("transition-transform", shut.has(t.id) && "-rotate-90")} /></button>
        : <span className="size-6 shrink-0" aria-hidden />}
      <TagDot color={t.color} />
      <span className="min-w-0 flex-1 truncate text-sm" title={t.path}>{searching ? t.path : t.name}</span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t.used} việc</span>
      <span className={cn("shrink-0 rounded-full px-2 py-px text-[11px] font-medium", t.scope === "shared" ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground")}>{t.scope === "shared" ? "Chung" : "Riêng"}</span>
      <TagMenu tag={t} actions={actions} trigger={<button type="button" aria-label={`Thao tác với tag ${t.name}`} className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted sm:size-8"><MoreHorizontal size={14} aria-hidden /></button>} />
    </li>
  );
  const walk = (b: TagBranch, depth: number): React.ReactNode[] => [line(b.tag, depth, b), ...(shut.has(b.tag.id) ? [] : b.children.flatMap((c) => walk(c, depth + 1)))];
  return (
    <Modal title="Tag" open onClose={onClose} maxWidth="max-w-[460px]" headerNode={<DialogHead title="Tag" subtitle="Tag chung cả cây thấy; tag riêng chỉ bạn thấy. Kéo để đổi tag cha." />}
      footer={<div className="flex items-center gap-2"><Button variant="secondary" onClick={() => setAdding(true)} data-testid="tag-new"><Plus size={14} aria-hidden />Tag mới</Button><span className="flex-1" /><Button variant="ghost" onClick={onClose}>Đóng</Button></div>}>
      <div className="flex flex-col gap-3" data-testid="tag-manager">
        <label className="flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm text-muted-foreground">
          <Search size={14} aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm tag (không dấu cũng được)" aria-label="Tìm tag" className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-faint" />
        </label>
        {tags.isLoading ? <div className="flex flex-col gap-2"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
          : tags.isError && tags.data === undefined ? <ErrorState error={tags.error} onRetry={() => void tags.refetch()} />
          : items.length === 0 ? <EmptyState title="Chưa có tag nào" />
          : searching && found.length === 0 ? <EmptyState title="Không có tag nào khớp" />
          : <ul className="contain-scroll-y flex max-h-[50dvh] flex-col overflow-y-auto">{searching ? found.map((t) => line(t, 0)) : tree.flatMap((b) => walk(b, 0))}</ul>}
      </div>
      {adding && <NewTagDialog tags={items} onClose={() => setAdding(false)} />}
      {actions.dialogs}
    </Modal>
  );
}
