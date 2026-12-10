import { z } from "zod";

/**
 * Comments on a piece of text (design module10 6, Stage 10I). The anchor is the ID of a mark inside the Tiptap JSON of the content, so it survives any edit of
 * the words around it:
 *   text node: { "type": "text", "text": "...", "marks": [{ "type": "commentAnchor", "attrs": { "id": "<mark_id>" } }] }
 * and the comment keeps `anchor = { region, mark_id, quote }` (`quote` = the words when the comment was written). The state is computed when the comments are read,
 * from the live content (one place: `anchorStates`): `ok` (the same words), `changed` ("đoạn gốc đã đổi"), `removed` ("đoạn đã bị xoá").
 */
export const ANCHOR_MARK = "commentAnchor";
export const ANCHOR_REGIONS = ["description", "result", "note"] as const;
export const AnchorIn = z.object({
  region: z.enum(ANCHOR_REGIONS),
  mark_id: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/, "Mã neo chỉ gồm chữ, số, gạch."),
  quote: z.string().trim().min(1).max(500),
});
export type AnchorT = z.output<typeof AnchorIn>;
/** The way ANY viewer comments on a piece of text: the position range in the content they see (ProseMirror positions) and the `version` of that content; the SERVER puts the mark in (`addAnchorMark`). */
export const AnchorRangeIn = z.object({
  region: z.enum(ANCHOR_REGIONS),
  from: z.number().int().min(0),
  to: z.number().int().min(1),
  quote: z.string().trim().min(1).max(500),
  content_version: z.number().int().min(0).describe("Phiên bản nội dung mà người bình luận đang xem (task: version của vùng; list: version của list). Lệch: conflict."),
});
export type AnchorRangeT = z.output<typeof AnchorRangeIn>;
export type AnchorState = "ok" | "changed" | "removed";

interface Node {
  type?: string;
  text?: string;
  marks?: { type?: string; attrs?: { id?: unknown } }[];
  content?: Node[];
}

const squash = (s: string): string => s.replace(/\s+/g, " ").trim();

/** Every anchor mark of a document: mark id -> the words it covers now (one walk). */
export function collectAnchors(doc: unknown): Map<string, string> {
  const found = new Map<string, string>();
  const lastBlock = new Map<string, Node>();
  const walk = (n: Node | undefined, parent: Node | undefined): void => {
    if (!n || typeof n !== "object") return;
    for (const m of n.marks ?? []) {
      if (m?.type === ANCHOR_MARK && typeof m.attrs?.id === "string") {
        const id = m.attrs.id;
        // Pieces of one mark in different blocks are told apart by a space, like the quote the person selected.
        const sep = lastBlock.has(id) && lastBlock.get(id) !== parent ? " " : "";
        found.set(id, (found.get(id) ?? "") + sep + (typeof n.text === "string" ? n.text : ""));
        if (parent) lastBlock.set(id, parent);
      }
    }
    if (Array.isArray(n.content)) for (const c of n.content) walk(c, n);
  };
  walk(doc as Node, undefined);
  return found;
}

/** State and current words of an anchor against the marks of the live content. */
export function anchorState(a: { mark_id: string; quote: string }, marks: Map<string, string>): { state: AnchorState; current: string | null } {
  const now = marks.get(a.mark_id);
  if (now === undefined) return { state: "removed", current: null };
  return { state: squash(now) === squash(a.quote) ? "ok" : "changed", current: now };
}

/** Nodes with no content, each one position wide (the rest of the node types have an opening and a closing position). Keep in step with the editor's extensions (`apps/web/src/components/rich-editor/extensions.tsx`). */
const LEAF_TYPES = new Set(["hardBreak", "horizontalRule", "image", "mention", "taskMention", "linkCard", "fileBlock"]);

/**
 * Puts a `commentAnchor` mark with id `markId` on the text between ProseMirror positions `from` and `to` of a Tiptap JSON document, WITHOUT changing a word.
 * Positions are counted like ProseMirror: the document has no opening position, a node with content is 2 wider than its content, a leaf is 1, a text is its length.
 * Returns the new document, or `null` when the range covers no text or the words there are not the `quote` the person selected (a stale or wrong range).
 */
export function addAnchorMark(doc: unknown, from: number, to: number, quote: string, markId: string): unknown | null {
  if (!doc || typeof doc !== "object" || from >= to) return null;
  const root = structuredClone(doc) as Node;
  let covered = "";
  let lastParent: Node | null = null;
  const mark = { type: ANCHOR_MARK, attrs: { id: markId } };
  const sizeOf = (n: Node): number => {
    if (typeof n.text === "string") return n.text.length;
    if (n.type && LEAF_TYPES.has(n.type)) return 1;
    return 2 + (n.content ?? []).reduce((s, c) => s + sizeOf(c), 0);
  };
  const walkChildren = (parent: Node, start: number): void => {
    if (!Array.isArray(parent.content)) return;
    const next: Node[] = [];
    let pos = start;
    for (const c of parent.content) {
      const size = sizeOf(c);
      if (typeof c.text === "string") {
        const a = Math.max(pos, from);
        const b = Math.min(pos + size, to);
        if (a < b) {
          const cut = (s: number, e: number): Node => ({ ...c, text: c.text!.slice(s - pos, e - pos) });
          if (a > pos) next.push(cut(pos, a));
          const mid = cut(a, b);
          mid.marks = [...(mid.marks ?? []), mark];
          next.push(mid);
          if (b < pos + size) next.push(cut(b, pos + size));
          if (lastParent !== null && lastParent !== parent) covered += " ";
          lastParent = parent;
          covered += mid.text;
        } else next.push(c);
      } else {
        if (pos < to && pos + size > from && !(c.type && LEAF_TYPES.has(c.type))) walkChildren(c, pos + 1);
        next.push(c);
      }
      pos += size;
    }
    parent.content = next;
  };
  if (to > sizeOf({ content: root.content }) - 2) return null;
  walkChildren(root, 0);
  const want = squash(quote);
  const got = squash(covered);
  if (got === "" || !(got === want || (quote.length >= 500 && got.startsWith(want)))) return null;
  return root;
}
