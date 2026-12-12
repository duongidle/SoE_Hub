import { MoreHorizontal, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useTags } from "./api";
import { carries, readIds, TASKS_MIME, useSideDrops } from "./drag-tasks";
import { TagManager, TagMenu, useTagActions } from "./tag-manager";
import type { TagNode } from "./types";

/** The colours a tag without its own colour cycles through (the chips of the mockup). */
const CHIP_TONES = ["bg-teal-bg text-teal", "bg-pink-bg text-pink", "bg-yellow-bg text-yellow", "bg-ai-bg text-ai", "bg-info-bg text-info", "bg-ok-bg text-ok"];

/** A tag is a chip with its full name (`#khách/ngân-hàng`); a click shows its tasks, a task dropped on it takes the tag, "⋯" does the rest. */
function Chip({ tag, tone, active, onPick, actions }: { tag: TagNode; tone: string; active: boolean; onPick: () => void; actions: ReturnType<typeof useTagActions> }) {
  const drops = useSideDrops();
  const [over, setOver] = useState(false);
  const own = tag.color ? { background: `color-mix(in srgb, ${tag.color} 14%, var(--card))`, color: tag.color } : undefined;
  return (
    <span className={cn("group relative inline-flex items-center rounded-full text-xs", own ? "" : tone, active && "ring-1 ring-primary", over && "ring-1 ring-primary")} style={own} data-testid="side-tag-row" data-tag-id={tag.id}
      onDragOver={(e) => { if (carries(e, TASKS_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { setOver(false); if (carries(e, TASKS_MIME)) { e.preventDefault(); void drops.toTag(tag.id, readIds(e)); } }}>
      <button type="button" onClick={onPick} aria-current={active ? "page" : undefined} title={tag.path} data-testid="side-tag" className="max-w-[12.5rem] truncate rounded-full px-2 py-0.5">
        #{tag.path}
        {tag.scope === "personal" && <span className="sr-only"> tag riêng</span>}
      </button>
      <TagMenu tag={tag} actions={actions} trigger={<button type="button" aria-label={`Thao tác với tag ${tag.name}`} className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full border border-border-soft bg-card text-muted-foreground opacity-0 focus-visible:opacity-100 group-hover:opacity-100 max-lg:opacity-100"><MoreHorizontal size={10} aria-hidden /></button>} />
    </span>
  );
}

/** Tags in the side bar as coloured chips (the mockup of Workhub). The "+" opens the tag manager (new tag, colour, parent). */
export function SideTags({ activeId, onPick }: { activeId: string | null; onPick: (id: string) => void }) {
  const tags = useTags();
  const [managing, setManaging] = useState(false);
  const items = useMemo(() => tags.data ?? [], [tags.data]);
  const actions = useTagActions(items);
  return (
    <div className="mt-2.5 flex min-h-0 flex-col" data-testid="side-tags">
      <div className="flex items-center justify-between py-1 pl-2 pr-1 text-xs font-medium text-muted-foreground">
        <span>Tag</span>
        <button type="button" onClick={() => setManaging(true)} aria-label="Quản lý tag" title="Quản lý tag" data-testid="tag-manage" className="grid size-6 place-items-center rounded-md hover:bg-muted hover:text-foreground"><Plus size={15} aria-hidden /></button>
      </div>
      <div className="contain-scroll-y flex max-h-[30dvh] flex-wrap gap-1.5 overflow-y-auto px-2 py-0.5">
        {items.map((t, i) => <Chip key={t.id} tag={t} tone={CHIP_TONES[i % CHIP_TONES.length]!} active={activeId === t.id} onPick={() => onPick(t.id)} actions={actions} />)}
      </div>
      {actions.dialogs}
      {managing && <TagManager onClose={() => setManaging(false)} />}
    </div>
  );
}
