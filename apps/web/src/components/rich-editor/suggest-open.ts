/** True while a suggestion list (menu "/", "@"; marked `data-editor-suggest` in suggest.tsx) is on screen: Esc must close it first, not the drawer or dialog around the editor. */
export function suggestMenuOpen(doc: Pick<Document, "querySelector"> = document): boolean {
  return doc.querySelector("[data-editor-suggest]") !== null;
}
