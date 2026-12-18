import type { FilterCondition, FilterNode } from "@soe/shared";
import { nameKey } from "./lists";
import type { Positions } from "./filters";

/**
 * The expression mode of the advanced filter (design module10 9.5): a text such as
 *   `ưu tiên = Cao AND (tag ~ khách/ngân-hàng OR hạn < 7d)`
 * is read into the SAME structure as the editor builds (`FilterNode`, at most one group inside the top group). This file is PURE: names are not looked up
 * here (`prepareAdv` does it); a custom field the text names is written `cf:<name>` until then.
 *
 *  - AND / OR (also VÀ / HOẶC), parentheses; AND binds tighter than OR.
 *  - condition: `<field> <op> <value>`; ops `=` `!=` `<` `<=` `>` `>=` `~` (contains for text; "is, or is under" for tags, lists, people...) `!~`;
 *    `<field> in (a, b)`; `<field> between <a> and <b>`; `<field> trống` / `is empty` / `không trống` / `is not empty`; a yes/no field alone (`inbox`, `lặp`).
 *  - a value may have spaces (`ưu tiên = trung bình`); quote it (`"..."`) when it holds a bracket, comma, operator or the word AND / OR.
 *  - a field is a name from the table below (with or without accents, Vietnamese or English), or `[Tên trường]` for a custom field, or a bare name that is none of those.
 * A syntax error carries its place: `ExprError { pos, len }` (characters of the text).
 */
export class ExprError extends Error {
  constructor(message: string, readonly pos: number, readonly len: number) {
    super(message);
  }
}

const ALIASES: Record<string, string[]> = {
  name: ["ten", "name", "tieu de"],
  kind: ["loai", "kind"],
  priority: ["uu tien", "priority"],
  status: ["trang thai", "status"],
  due: ["han", "han chot", "thoi han", "due", "deadline"],
  plan: ["lich lam", "plan"],
  assignee: ["nguoi nhan", "assignee", "nhan"],
  assigner: ["nguoi giao", "assigner", "giao"],
  approver: ["nguoi duyet", "approver"],
  watcher: ["nguoi theo doi", "theo doi", "watcher"],
  estimate: ["gio du kien", "uoc luong", "gio uoc luong", "estimate"],
  list: ["list", "danh sach"],
  section: ["nhom", "nhom cong viec", "section"],
  deal: ["deal"],
  source: ["nguon", "source"],
  list_status: ["trang thai list", "list status", "list_status"],
  folder: ["thu muc", "folder"],
  tag: ["tag", "the"],
  recurring: ["lap", "co lap", "recurring"],
  has_plan: ["co lich lam", "has plan", "has_plan"],
  inbox: ["inbox"],
};
const FIELD_OF = new Map<string, string>();
for (const [field, names] of Object.entries(ALIASES)) for (const n of names) FIELD_OF.set(n, field);
const BOOLEAN_FIELDS = new Set(["recurring", "has_plan", "inbox"]);
const TEXT_FIELDS = new Set(["name", "source"]);

type Tok = { k: "(" | ")" | "," | "op" | "word" | "bracket" | "end"; text: string; pos: number; len: number; quoted?: boolean };

const OPS = ["!=", "<>", "<=", ">=", "==", "!~", "=", "<", ">", "~"];

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(" || ch === ")" || ch === ",") {
      out.push({ k: ch, text: ch, pos: i, len: 1 });
      i++;
      continue;
    }
    const op = OPS.find((o) => s.startsWith(o, i));
    if (op) {
      out.push({ k: "op", text: op, pos: i, len: op.length });
      i += op.length;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "“") {
      const close = ch === "“" ? "”" : ch;
      const end = s.indexOf(close, i + 1);
      if (end < 0) throw new ExprError("Thiếu dấu đóng ngoặc kép.", i, s.length - i);
      out.push({ k: "word", text: s.slice(i + 1, end), pos: i, len: end + 1 - i, quoted: true });
      i = end + 1;
      continue;
    }
    if (ch === "[") {
      const end = s.indexOf("]", i + 1);
      if (end < 0) throw new ExprError("Thiếu dấu ].", i, s.length - i);
      out.push({ k: "bracket", text: s.slice(i + 1, end).trim(), pos: i, len: end + 1 - i });
      i = end + 1;
      continue;
    }
    let j = i;
    while (j < s.length && !/[\s(),=<>~"“[]/.test(s[j]!) && !(s[j] === "!" && (s[j + 1] === "=" || s[j + 1] === "~"))) j++;
    if (j === i) {
      out.push({ k: "word", text: ch, pos: i, len: 1 });
      i++;
      continue;
    }
    out.push({ k: "word", text: s.slice(i, j), pos: i, len: j - i });
    i = j;
  }
  out.push({ k: "end", text: "", pos: s.length, len: 0 });
  return out;
}

const isKw = (t: Tok, ...kw: string[]): boolean => t.k === "word" && !t.quoted && kw.includes(nameKey(t.text));
const isAnd = (t: Tok): boolean => isKw(t, "and", "va") || (t.k === "word" && !t.quoted && t.text === "&&");
const isOr = (t: Tok): boolean => isKw(t, "or", "hoac") || (t.k === "word" && !t.quoted && t.text === "||");

export function parseExpr(text: string): { tree: FilterNode; positions: Positions } {
  const toks = tokenize(text);
  const positions: Positions = new WeakMap();
  const groupAt = new WeakMap<object, number>();
  let p = 0;
  const peek = (): Tok => toks[p]!;
  const next = (): Tok => toks[p++]!;
  const fail = (m: string, t: Tok = peek()): never => {
    throw new ExprError(m, t.pos, Math.max(t.len, 1));
  };

  const parseOr = (): FilterNode => {
    const parts: FilterNode[] = [parseAnd()];
    while (isOr(peek())) {
      next();
      parts.push(parseAnd());
    }
    return parts.length === 1 ? parts[0]! : { or: parts };
  };
  const parseAnd = (): FilterNode => {
    const parts: FilterNode[] = [parseAtom()];
    while (isAnd(peek())) {
      next();
      parts.push(parseAtom());
    }
    return parts.length === 1 ? parts[0]! : { and: parts };
  };
  const parseAtom = (): FilterNode => {
    const t = peek();
    if (t.k === "(") {
      next();
      const inner = parseOr();
      if (peek().k !== ")") fail("Thiếu dấu ) đóng nhóm.", t);
      next();
      if (!("field" in inner)) groupAt.set(inner, t.pos);
      return inner;
    }
    return parseCondition();
  };

  const valueWords = (stop: (t: Tok) => boolean): { text: string; pos: number; len: number } => {
    const first = peek();
    const parts: string[] = [];
    let end = first.pos;
    while (!stop(peek()) && (peek().k === "word" || peek().k === "bracket")) {
      const t = next();
      parts.push(t.text);
      end = t.pos + t.len;
    }
    if (parts.length === 0) fail("Thiếu giá trị.", toks[p - 1]!);
    return { text: parts.join(" "), pos: first.pos, len: end - first.pos };
  };
  const stopValue = (t: Tok): boolean => t.k === "end" || t.k === ")" || t.k === "," || t.k === "op" || isAnd(t) || isOr(t);

  const parseCondition = (): FilterNode => {
    const start = peek();
    if (start.k === "end") fail("Thiếu điều kiện.", { ...start, pos: Math.max(0, start.pos - 1), len: 1 });
    // The field: a bracketed custom field, or the words before an operator or a keyword.
    const emptyAhead = (i: number): number => {
      // [is|la] [not|khong] [empty|trong|trống] : the length of such a tail starting at toks[i], or 0.
      let k = i;
      if (isKw(toks[k]!, "is", "la")) k++;
      if (isKw(toks[k]!, "not", "khong")) k++;
      const w = toks[k]!;
      const empty = w.k === "word" && !w.quoted && (nameKey(w.text) === "empty" || (nameKey(w.text) === "trong" && toks[k + 1]!.k !== "("));
      return empty ? k + 1 - i : 0;
    };
    const words: Tok[] = [];
    if (peek().k === "bracket") words.push(next());
    else {
      while (peek().k === "word" && !peek().quoted) {
        const t = peek();
        const kw = nameKey(t.text);
        if (isAnd(t) || isOr(t)) break;
        if (words.length > 0 && (kw === "in" || kw === "between" || (kw === "trong" && toks[p + 1]!.k === "(") || emptyAhead(p) > 0 || ((kw === "is" || kw === "la") && words.length > 0))) break;
        words.push(next());
      }
    }
    if (words.length === 0) fail("Thiếu tên cột.");
    const fieldPos = words[0]!.pos;
    const fieldLen = words[words.length - 1]!.pos + words[words.length - 1]!.len - fieldPos;
    const phrase = words.map((w) => w.text).join(" ");
    const canonical = words[0]!.k === "bracket" ? undefined : FIELD_OF.get(nameKey(phrase)) ?? (nameKey(phrase).startsWith("cf_") && /^cf_[0-9a-f]{32}$/.test(phrase) ? phrase : undefined);
    const field = canonical ?? `cf:${phrase}`;
    const node = (op: FilterCondition["op"], value?: unknown, v?: { pos: number; len: number }): FilterCondition => {
      const c = { field, op, ...(value === undefined ? {} : { value }) } as FilterCondition;
      positions.set(c, { pos: fieldPos, len: fieldLen, ...(v ? { vpos: v.pos, vlen: v.len } : {}) });
      return c;
    };
    const t = peek();
    // [is] [not] empty
    const e = emptyAhead(p);
    if (e > 0) {
      const negated = toks.slice(p, p + e).some((x) => isKw(x, "not", "khong"));
      p += e;
      return node(negated ? "is_not_empty" : "is_empty");
    }
    if (t.k === "op") {
      next();
      const v = valueWords(stopValue);
      const text1 = v.text;
      let op: FilterCondition["op"];
      const textField = TEXT_FIELDS.has(field) || (canonical === undefined && (t.text === "~" || t.text === "!~"));
      switch (t.text) {
        case "=":
        case "==":
          op = "eq";
          break;
        case "!=":
        case "<>":
          op = "neq";
          break;
        case "<":
          op = "lt";
          break;
        case "<=":
          op = "lte";
          break;
        case ">":
          op = "gt";
          break;
        case ">=":
          op = "gte";
          break;
        case "~":
          op = TEXT_FIELDS.has(field) || textField ? "contains" : "in";
          break;
        default:
          if (TEXT_FIELDS.has(field)) fail("Dấu !~ không dùng cho cột chữ.", t);
          op = "nin";
      }
      const value = op === "in" || op === "nin" ? [text1] : text1;
      return node(op, value, v);
    }
    if (isKw(t, "in") || (isKw(t, "trong") && toks[p + 1]!.k === "(")) {
      next();
      if (peek().k !== "(") fail("Sau \"in\" cần danh sách trong ngoặc, ví dụ in (a, b).");
      const listOpen = next();
      const values: string[] = [];
      let span: { pos: number; len: number } | undefined;
      for (;;) {
        const v = valueWords(stopValue);
        values.push(v.text);
        span = span ? { pos: span.pos, len: v.pos + v.len - span.pos } : v;
        if (peek().k === ",") {
          next();
          continue;
        }
        break;
      }
      if (peek().k !== ")") fail("Thiếu dấu ) đóng danh sách.", listOpen);
      next();
      return node("in", values, span);
    }
    if (isKw(t, "between")) {
      next();
      const a = valueWords((x) => stopValue(x));
      if (!isAnd(peek())) fail('Thiếu "AND" giữa hai giá trị của between.');
      next();
      const b = valueWords(stopValue);
      return node("between", [a.text, b.text], { pos: a.pos, len: b.pos + b.len - a.pos });
    }
    if (canonical && BOOLEAN_FIELDS.has(canonical)) return node("eq", true);
    return fail(`Sau cột "${phrase}" cần một phép so sánh (=, !=, <, >, ~, in, trống).`, t.k === "end" ? { ...t, pos: Math.max(0, t.pos - 1), len: 1 } : t);
  };

  if (text.trim() === "") throw new ExprError("Biểu thức trống.", 0, 1);
  const tree = parseOr();
  if (peek().k !== "end") fail(peek().k === ")" ? "Thừa dấu )." : "Không hiểu chỗ này: cần AND, OR hoặc hết biểu thức.");
  // One group inside the top group at most: report the bracket that makes the third level.
  const walk = (n: FilterNode, depth: number): void => {
    if ("field" in n) return;
    if (depth > 2) throw new ExprError("Chỉ lồng được một cấp nhóm trong ngoặc.", groupAt.get(n) ?? 0, 1);
    for (const ch of "and" in n ? n.and : n.or) walk(ch, depth + 1);
  };
  walk(tree, 1);
  return { tree, positions };
}

// ---- back to text -----------------------------------------------------------------------------------------------------------------------------

const LABEL: Record<string, string> = {
  name: "tên", kind: "loại", priority: "ưu tiên", status: "trạng thái", due: "hạn", plan: "lịch làm", assignee: "người nhận", assigner: "người giao", approver: "người duyệt",
  watcher: "người theo dõi", estimate: "giờ dự kiến", list: "list", section: "nhóm", deal: "deal", source: "nguồn", list_status: "trạng thái list", folder: "thư mục", tag: "tag",
  recurring: "lặp", has_plan: "có lịch làm", inbox: "inbox",
};
const VALUE_LABEL: Record<string, Record<string, string>> = {
  priority: { high: "Cao", medium: "Trung bình", low: "Thấp" },
  status: { todo: "Cần làm", doing: "Đang làm", review: "Chờ duyệt", done: "Xong", wont_do: "Không làm", cancelled: "Huỷ" },
  kind: { task: "Việc", meeting: "Họp" },
  list_status: { active: "Đang chạy", paused: "Tạm dừng", done: "Xong", archived: "Lưu trữ" },
};
const OP_TEXT: Record<string, string> = { eq: "=", neq: "!=", lt: "<", lte: "<=", gt: ">", gte: ">=" };

/** The text of a stored filter. `nameOf(field, id)` gives the name of a list, person, tag, folder or group; `cfName(field)` the name of a custom field (for ids it does not know, the id stays). */
export function formatExpr(tree: FilterNode, nameOf: (field: string, id: string) => string | undefined, cfName: (field: string) => string | undefined): string {
  const quote = (s: string): string => (/[(),=<>~"'[\]]|(^|\s)(and|or|va|hoac)(\s|$)/i.test(s) || s.trim() !== s ? `"${s.replace(/"/g, "'")}"` : s);
  const value = (field: string, x: unknown): string => {
    if (typeof x === "boolean") return x ? "có" : "không";
    if (typeof x === "number") return String(x);
    const s = String(x);
    const lab = VALUE_LABEL[field]?.[s];
    if (lab) return lab;
    if (/^[+-]?\d+d$/.test(s) && (field === "due" || field === "plan" || field.startsWith("cf_"))) return s === "0d" ? "hôm nay" : s.replace(/^\+/, "");
    return quote(nameOf(field, s) ?? s);
  };
  const cond = (c: FilterCondition): string => {
    const label = c.field.startsWith("cf_") ? `[${cfName(c.field) ?? c.field}]` : (LABEL[c.field] ?? c.field);
    if (c.op === "is_empty") return `${label} trống`;
    if (c.op === "is_not_empty") return `${label} không trống`;
    if (c.op === "in" || c.op === "nin") {
      const list = (Array.isArray(c.value) ? c.value : [c.value]).map((x) => value(c.field, x));
      if (list.length === 1 && c.op === "in" && !TEXT_FIELDS.has(c.field)) return `${label} ~ ${list[0]}`;
      if (list.length === 1 && c.op === "nin") return `${label} !~ ${list[0]}`;
      return `${label} ${c.op === "nin" ? "not in" : "in"} (${list.join(", ")})`;
    }
    if (c.op === "between" && Array.isArray(c.value)) return `${label} between ${value(c.field, c.value[0])} AND ${value(c.field, c.value[1])}`;
    if (c.op === "contains") return `${label} ~ ${value(c.field, c.value)}`;
    if (typeof c.value === "boolean" && c.op === "eq" && c.value && BOOLEAN_FIELDS.has(c.field)) return label;
    return `${label} ${OP_TEXT[c.op] ?? c.op} ${value(c.field, c.value)}`;
  };
  const group = (n: FilterNode, top: boolean): string => {
    if ("field" in n) return cond(n);
    const items = "and" in n ? n.and : n.or;
    const text = items.map((x) => group(x, false)).join("and" in n ? " AND " : " OR ");
    return top || items.length === 1 ? text : `(${text})`;
  };
  return group(tree, true);
}
