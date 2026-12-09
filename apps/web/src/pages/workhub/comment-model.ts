/** Pure rules of the comment box (design 6): who is really mentioned, and how a comment body is cut into plain and mention pieces. */

export interface Mentioned { id: string; name: string }

/** The text typed after an "@" right before the caret, or null when the caret is not inside a mention being typed. */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)@([^\s@]{0,40})$/.exec(before);
  if (!m) return null;
  return { start: before.length - m[2]!.length - 1, query: m[2]! };
}

/** The mentions that are still in the text (a person picked and then deleted from the text is not mentioned), once each. */
export function activeMentions(body: string, picks: Mentioned[]): Mentioned[] {
  const seen = new Set<string>();
  const out: Mentioned[] = [];
  for (const p of picks) {
    if (seen.has(p.id) || !body.includes(`@${p.name}`)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

export interface Piece { text: string; mention: boolean }

/** Cuts a body at every "@Name" of a person mentioned in it (longest name first, so "An Nguyen" wins over "An"). */
export function splitMentions(body: string, names: string[]): Piece[] {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (sorted.length === 0) return body ? [{ text: body, mention: false }] : [];
  const out: Piece[] = [];
  let i = 0;
  let plain = "";
  while (i < body.length) {
    const hit = body[i] === "@" ? sorted.find((n) => body.startsWith(n, i + 1)) : undefined;
    if (hit) {
      if (plain) out.push({ text: plain, mention: false });
      plain = "";
      out.push({ text: `@${hit}`, mention: true });
      i += hit.length + 1;
    } else {
      plain += body[i];
      i++;
    }
  }
  if (plain) out.push({ text: plain, mention: false });
  return out;
}

/** Roots (oldest first) with their replies (oldest first). A reply whose root is missing is shown as a root. */
export function threadsOf<T extends { id: string; parent_id: string | null }>(items: T[]): { root: T; replies: T[] }[] {
  const ids = new Set(items.map((x) => x.id));
  const roots = items.filter((x) => !x.parent_id || !ids.has(x.parent_id));
  return roots.map((root) => ({ root, replies: items.filter((x) => x.parent_id === root.id) }));
}
