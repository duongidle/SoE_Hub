/**
 * The people named with "@" inside a saved rich text (design module10 3.2, 7; Stage 10I-C). The editor stores a person as a node
 * `{ "type": "mention", "attrs": { "id": "<user id>", "label": "<name>" } }`. `freshMentions` is the one place that compares the text before and after a save.
 */
interface Node {
  type?: string;
  attrs?: { id?: unknown };
  content?: Node[];
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FRESH = 50;

/** Ids of the people named in a document, in order of first mention, each once. */
export function mentionIds(doc: unknown): string[] {
  const out = new Set<string>();
  const walk = (n: Node | undefined): void => {
    if (!n || typeof n !== "object") return;
    if (n.type === "mention" && typeof n.attrs?.id === "string" && UUID.test(n.attrs.id)) out.add(n.attrs.id.toLowerCase());
    if (Array.isArray(n.content)) for (const c of n.content) walk(c);
  };
  walk(doc as Node);
  return [...out];
}

/** The people named in `after` and not in `before` (the ones to tell), without `actor`. */
export function freshMentions(before: unknown, after: unknown, actor: string): string[] {
  const had = new Set(mentionIds(before));
  return mentionIds(after).filter((id) => !had.has(id) && id !== actor.toLowerCase()).slice(0, MAX_FRESH);
}
