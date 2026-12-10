import { marked } from "marked";

/** Markdown in and out of the Notion-style editor (design module10 3.2). Pure functions: the editor and the tests both use them. */

export interface Node {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: Node[];
}

const esc = (s: string): string => s.replace(/([\\`*_~[\]])/g, "\\$1");

function inline(n: Node): string {
  switch (n.type) {
    case "text": {
      let t = n.text ?? "";
      const marks = new Set((n.marks ?? []).map((m) => m.type));
      if (marks.has("code")) t = "`" + t + "`";
      else t = esc(t);
      if (marks.has("bold")) t = "**" + t + "**";
      if (marks.has("italic")) t = "*" + t + "*";
      if (marks.has("strike")) t = "~~" + t + "~~";
      const link = (n.marks ?? []).find((m) => m.type === "link");
      if (link?.attrs?.href) t = "[" + t + "](" + String(link.attrs.href) + ")";
      return t;
    }
    case "hardBreak":
      return "  \n";
    case "mention":
      return "@" + String(n.attrs?.label ?? n.attrs?.id ?? "");
    case "taskMention":
      return "[[" + String(n.attrs?.label ?? n.attrs?.id ?? "") + "]]";
    case "image":
      return "![" + String(n.attrs?.alt ?? "") + "](" + String(n.attrs?.src ?? "") + ")";
    default:
      return (n.content ?? []).map(inline).join("");
  }
}

const prefix = (text: string, first: string, rest: string): string =>
  text.split("\n").map((l, i) => (i === 0 ? first : l ? rest : "") + l).join("\n");

function blocks(nodes: Node[] | undefined): string {
  return (nodes ?? []).map(block).filter((b) => b !== "").join("\n\n");
}

function cell(n: Node): string {
  return (n.content ?? []).map((b) => (b.content ?? []).map(inline).join("")).join(" ").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function table(n: Node): string {
  const rows = (n.content ?? []).map((r) => (r.content ?? []).map(cell));
  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) => "| " + Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ") + " |";
  return [line(rows[0]!), "| " + Array.from({ length: width }, () => "---").join(" | ") + " |", ...rows.slice(1).map(line)].join("\n");
}

function host(href: string): string {
  try { return new URL(href).hostname; } catch { return href; }
}

function block(n: Node): string {
  switch (n.type) {
    case "paragraph":
      return (n.content ?? []).map(inline).join("");
    case "heading":
      return "#".repeat(Math.min(6, Math.max(1, Number(n.attrs?.level ?? 2)))) + " " + (n.content ?? []).map(inline).join("");
    case "bulletList":
      return (n.content ?? []).map((li) => prefix(blocks(li.content), "- ", "  ")).join("\n");
    case "orderedList":
      return (n.content ?? []).map((li, i) => { const m = String(i + Number(n.attrs?.start ?? 1)) + ". "; return prefix(blocks(li.content), m, " ".repeat(m.length)); }).join("\n");
    case "taskList":
      return (n.content ?? []).map((li) => prefix(blocks(li.content), li.attrs?.checked ? "- [x] " : "- [ ] ", "  ")).join("\n");
    case "blockquote":
      return prefix(blocks(n.content), "> ", "> ");
    case "callout":
      return prefix(blocks(n.content), "> **Lưu ý:** ", "> ");
    case "toggle": {
      const [title, ...rest] = n.content ?? [];
      return "<details><summary>" + (title?.content ?? []).map(inline).join("") + "</summary>\n\n" + blocks(rest) + "\n\n</details>";
    }
    case "codeBlock":
      return "```" + String(n.attrs?.language ?? "") + "\n" + (n.content ?? []).map((c) => c.text ?? "").join("") + "\n```";
    case "horizontalRule":
      return "---";
    case "table":
      return table(n);
    case "image":
      return inline(n);
    case "linkCard":
      return "[" + String(n.attrs?.title || host(String(n.attrs?.href ?? ""))) + "](" + String(n.attrs?.href ?? "") + ")";
    case "fileBlock":
      return "File: " + String(n.attrs?.filename ?? "");
    default:
      return (n.content ?? []).length ? blocks(n.content) : "";
  }
}

/** A document as Markdown (GitHub flavour: task lists, tables, strike). Comment anchors are not exported. */
export function toMarkdown(doc: Node | null | undefined): string {
  return doc ? blocks(doc.content) + "\n" : "";
}

/** Does pasted plain text look like Markdown (a heading, list, task, quote, fence, table row, bold or a link) and not prose? */
export function looksLikeMarkdown(text: string): boolean {
  if (!text.includes("\n") && !/\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/|^#{1,6} |^[-*] |^\d+\. |^> |^```/.test(text)) return false;
  return /^(#{1,6} \S|[-*+] \S|\d+\. \S|> \S|```|\|.+\|\s*$|- \[[ xX]\] )/m.test(text) || /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|(^|\s)`[^`\n]+`/.test(text);
}

/** Markdown as HTML for the editor to parse. Task items get the attributes the task-list extension reads; raw HTML is left to the editor's schema, which keeps only what it knows. */
export function markdownToHtml(md: string): string {
  const html = marked.parse(md, { gfm: true, breaks: false, mangle: false, headerIds: false } as never) as string;
  const withItems = html.replace(/<li>(\s*<p>)?\s*<input (checked=""\s*)?disabled=""\s*type="checkbox">\s*/g, (_m, p, checked) => `<li data-type="taskItem" data-checked="${checked ? "true" : "false"}">${p ?? ""}`);
  return withItems.replace(/<ul>(\s*<li data-type="taskItem")/g, '<ul data-type="taskList">$1');
}
