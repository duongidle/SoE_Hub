import type { Editor } from "@tiptap/react";
import { resolveDriveLink } from "@/lib/google";

/**
 * A Google Drive link pasted into the editor (design module10 3.10): it goes in at once as a link, then the server is asked for the name of the file and the link
 * text becomes that name (the same link underneath). When the name cannot be had, or the text was changed meanwhile, the plain link stays.
 */
export async function pasteDriveLink(editor: Editor, url: string): Promise<void> {
  editor.chain().focus().insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
  let name: string | null = null;
  try {
    const r = await resolveDriveLink(url);
    name = r.resolved && r.name ? r.name : null;
  } catch {
    return;
  }
  if (!name || editor.isDestroyed) return;
  let at: { from: number; to: number } | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (at) return false;
    if (node.isText && node.text === url && node.marks.some((m) => m.type.name === "link" && m.attrs.href === url)) at = { from: pos, to: pos + node.nodeSize };
    return true;
  });
  if (at) editor.chain().insertContentAt(at, { type: "text", text: name, marks: [{ type: "link", attrs: { href: url } }] }).run();
}
