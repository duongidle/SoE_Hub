// The body of a Knowledge article inside a result's detail pane: the read-only view of the editor (the document was cleaned by the server).
// A picture the viewer cannot load (a stranger on a public form) is hidden, never drawn as a broken image. Loaded on demand: the editor is heavy.
import type { JSONContent } from "@tiptap/react";
import { RichView } from "../library/common";

export default function DocView({ doc }: { doc: JSONContent }) {
  return (
    <div data-testid="result-doc" className="min-w-0 overflow-hidden" onErrorCapture={(e) => { const t = e.target as HTMLElement; if (t.tagName === "IMG") t.style.display = "none"; }}>
      <RichView doc={doc} />
    </div>
  );
}
