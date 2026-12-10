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
  const walk = (n: Node | undefined): void => {
    if (!n || typeof n !== "object") return;
    for (const m of n.marks ?? []) {
      if (m?.type === ANCHOR_MARK && typeof m.attrs?.id === "string") found.set(m.attrs.id, (found.get(m.attrs.id) ?? "") + (typeof n.text === "string" ? n.text : ""));
    }
    if (Array.isArray(n.content)) for (const c of n.content) walk(c);
  };
  walk(doc as Node);
  return found;
}

/** State and current words of an anchor against the marks of the live content. */
export function anchorState(a: { mark_id: string; quote: string }, marks: Map<string, string>): { state: AnchorState; current: string | null } {
  const now = marks.get(a.mark_id);
  if (now === undefined) return { state: "removed", current: null };
  return { state: squash(now) === squash(a.quote) ? "ok" : "changed", current: now };
}
