import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { ChevronDown, MoreHorizontal, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useTags } from "./api";
import { carries, readIds, TASKS_MIME, useSideDrops } from "./drag-tasks";
import { TagDot, TagManager, TagMenu, useTagActions } from "./tag-manager";
import { tagTree, type TagBranch } from "./tag-model";

const SHUT_KEY = "workhub-tags-shut";
const readShut = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(SHUT_KEY) ?? "[]") as string[]); } catch { return new Set(); } };

function Row({ b, depth, active, shut, onToggle, onPick, onMenu }: { b: TagBranch; depth: number; active: boolean; shut: boolean; onToggle: () => void; onPick: () => void; onMenu: React.ReactNode }) {
  const { setNodeRef: dragRef, attributes, listeners, isDragging } = useDraggable({ id: b.tag.id });
  const { setNodeRef: dropRef, isOver } = useDroppable({ id: b.tag.id });
  const drops = useSideDrops();
  const [taskOver, setTaskOver] = useState(false);
  return (
    <div ref={dropRef} className={cn("group flex items-center rounded-lg", ((isOver && !isDragging) || taskOver) && "bg-primary-soft ring-1 ring-primary")} data-testid="side-tag-row" data-tag-id={b.tag.id}
      onDragOver={(e) => { if (carries(e, TASKS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setTaskOver(true); } }}
      onDragLeave={() => setTaskOver(false)}
      onDrop={(e) => { setTaskOver(false); if (carries(e, TASKS_MIME)) { e.preventDefault(); void drops.toTag(b.tag.id, readIds(e)); } }}>
      <span ref={dragRef} {...attributes} {...listeners} className={cn("flex min-w-0 flex-1 touch-manipulation items-center", isDragging && "opacity-40")}>
        {b.children.length > 0 ? (
          <button type="button" aria-label={shut ? "Mở các tag con" : "Gập các tag con"} aria-expanded={!shut} onPointerDown={(e) => e.stopPropagation()} onClick={onToggle} style={{ marginLeft: 6 + depth * 14 }} className="grid size-6 shrink-0 place-items-center text-muted-foreground"><ChevronDown size={12} aria-hidden className={cn("transition-transform", shut && "-rotate-90")} /></button>
        ) : <span style={{ marginLeft: 6 + depth * 14 }} className="size-6 shrink-0" aria-hidden />}
        <button type="button" onClick={onPick} aria-current={active ? "page" : undefined} title={b.tag.path} data-testid="side-tag"
          className={cn("flex min-h-9 min-w-0 flex-1 items-center gap-1.5 truncate rounded-lg pr-2 text-left text-sm", active ? "bg-primary-soft font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
          <TagDot color={b.tag.color} /><span className="truncate">{b.tag.name}</span>
          {b.tag.scope === "personal" && <span className="sr-only">tag riêng</span>}
          {b.tag.used > 0 && <span className="ml-auto text-xs tabular-nums text-faint">{b.tag.used}</span>}
        </button>
      </span>
      {onMenu}
    </div>
  );
}

/** The title of the block is where a tag is dropped to take it to the top of the tree; the button next to it opens the tag manager. */
function RootZone({ onManage }: { onManage: () => void }) {
  const { setNodeRef, isOver } = useDroppable({ id: "root" });
  return (
    <div ref={setNodeRef} className={cn("flex items-center px-2.5 pb-1 text-xs font-medium text-muted-foreground", isOver && "text-primary")}>
      <span className="flex-1">Tag</span>
      <button type="button" onClick={onManage} aria-label="Quản lý tag" title="Quản lý tag" data-testid="tag-manage" className="grid size-6 place-items-center rounded-md hover:bg-muted hover:text-foreground"><Settings2 size={13} aria-hidden /></button>
    </div>
  );
}

/**
 * Tags as a tree in the side bar (design 9.1, 9.5): fold, click to see the tasks of a tag and its children, drag a tag onto another to make it its child
 * (onto the title to take it to the top). The menu does the same without dragging; "Quản lý tag" opens the manager (colour, kind, new tag).
 */
export function SideTags({ activeId, onPick }: { activeId: string | null; onPick: (id: string) => void }) {
  const tags = useTags();
  const [shut, setShut] = useState<Set<string>>(readShut);
  const [managing, setManaging] = useState(false);
  const items = useMemo(() => tags.data ?? [], [tags.data]);
  const actions = useTagActions(items);
  const tree = useMemo(() => tagTree(items), [items]);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }), useSensor(KeyboardSensor));
  const toggle = (id: string) => setShut((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); try { localStorage.setItem(SHUT_KEY, JSON.stringify([...n])); } catch { /* the fold is only a convenience */ } return n; });
  const end = (e: DragEndEvent) => {
    const tag = items.find((t) => t.id === e.active.id);
    const over = e.over ? String(e.over.id) : null;
    if (!tag || !over) return;
    const parent = over === "root" ? null : over;
    if (parent === tag.parent_id || parent === tag.id) return;
    void actions.setParent(tag, parent);
  };

  const render = (b: TagBranch, depth: number): React.ReactNode => {
    const isShut = shut.has(b.tag.id);
    return (
      <div key={b.tag.id}>
        <Row b={b} depth={depth} active={activeId === b.tag.id} shut={isShut} onToggle={() => toggle(b.tag.id)} onPick={() => onPick(b.tag.id)}
          onMenu={<TagMenu tag={b.tag} actions={actions} trigger={<button type="button" aria-label={`Thao tác với tag ${b.tag.name}`} className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100"><MoreHorizontal size={14} aria-hidden /></button>} />} />
        {!isShut && b.children.map((c) => render(c, depth + 1))}
      </div>
    );
  };
  return (
    <div className="mt-3 flex min-h-0 flex-col" data-testid="side-tags">
      <DndContext sensors={sensors} onDragEnd={end}>
        <RootZone onManage={() => setManaging(true)} />
        <div className="contain-scroll-y flex max-h-[30dvh] flex-col gap-0.5 overflow-y-auto">{tree.map((b) => render(b, 0))}</div>
      </DndContext>
      {actions.dialogs}
      {managing && <TagManager onClose={() => setManaging(false)} />}
    </div>
  );
}
