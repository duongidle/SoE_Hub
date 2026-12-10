import type { TagNode } from "./types";

/** A tag with the tags under it. */
export interface TagBranch { tag: TagNode; children: TagBranch[] }

/** The tree of the tags the person may use. The server lists a parent before its children; a tag whose parent is not among them (not visible) goes to the top. */
export function tagTree(items: readonly TagNode[]): TagBranch[] {
  const by = new Map<string, TagBranch>(items.map((t) => [t.id, { tag: t, children: [] }]));
  const roots: TagBranch[] = [];
  for (const t of items) {
    const b = by.get(t.id)!;
    const parent = t.parent_id ? by.get(t.parent_id) : undefined;
    if (parent) parent.children.push(b); else roots.push(b);
  }
  return roots;
}

/** The ids of every tag below `id` (the ones it cannot be moved under). */
export function descendantsOf(items: readonly TagNode[], id: string): string[] {
  const out: string[] = [];
  const walk = (p: string) => { for (const t of items) if (t.parent_id === p) { out.push(t.id); walk(t.id); } };
  walk(id);
  return out;
}
