// How a question is called in the editor: by its title (the position changes with groups, hidden and conditional questions, so no "Câu 3").
// Where two questions share a title, the picker adds where each one sits (its group, else its page, else its kind).
import { BLOCK_NAME } from "./kinds";
import { type Block, childLists, type FormConfig, kindLabel, type Question } from "./model";

export const NO_TITLE = "(chưa có tiêu đề)";
export const questionTitle = (q: { label?: string | null }): string => (q.label ?? "").trim() || NO_TITLE;

/** Names of the questions and groups of a form for the Logic pickers: "Tiêu đề", or "Tiêu đề · Nhóm X" / "· Trang 2" / "· Một lựa chọn" when titles repeat. */
export function pickerNames(cfg: FormConfig): Map<string, string> {
  type Entry = { b: Block; base: string; where: string; kind: string };
  const entries: Entry[] = [];
  const pageCount = 1 + cfg.blocks.filter((b) => b.type === "page_break").length;
  let page = 1;
  const walk = (list: Block[], group: string | null) => {
    for (const b of list) {
      if (b.type === "page_break") { page += 1; continue; }
      if (b.type === "group") {
        const title = String(b.title ?? "").trim() || BLOCK_NAME.group!;
        entries.push({ b, base: `Nhóm: ${title}`, where: pageCount > 1 ? `Trang ${page}` : "", kind: "" });
        walk(childLists(b)[0]!, title);
      } else if (b.type === "row") {
        childLists(b).forEach((l) => walk(l, group));
      } else if (b.type === "question") {
        const q = b as Question;
        entries.push({ b, base: questionTitle(q), where: group ? `Nhóm ${group}` : pageCount > 1 ? `Trang ${page}` : "", kind: kindLabel(q.input) });
      }
    }
  };
  walk(cfg.blocks, null);
  const count = new Map<string, number>();
  for (const e of entries) count.set(e.base, (count.get(e.base) ?? 0) + 1);
  const out = new Map<string, string>();
  const dup = entries.filter((e) => (count.get(e.base) ?? 0) > 1);
  const withWhere = new Map<string, number>();
  for (const e of dup) { const k = e.base + "|" + (e.where || e.kind); withWhere.set(k, (withWhere.get(k) ?? 0) + 1); }
  for (const e of entries) {
    if ((count.get(e.base) ?? 0) <= 1) { out.set(e.b.id, e.base); continue; }
    const first = e.where || e.kind;
    // the group or page alone still repeats: add the kind as well
    const extra = e.where && e.kind && (withWhere.get(e.base + "|" + first) ?? 0) > 1 ? ` · ${e.kind}` : "";
    out.set(e.b.id, `${e.base} · ${first}${extra}`.replace(/ · $/, ""));
  }
  return out;
}
