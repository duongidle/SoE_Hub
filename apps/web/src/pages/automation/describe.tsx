import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo, type ReactNode } from "react";
import { decodeColumnKey, findVariables, type Flow, type FlowNode } from "@soe/shared";
import { getTable } from "@/lib/datahub/api";
import { cn } from "@/lib/utils";
import { AU, auSheet, useConnections, useDatahubTables, useMyLists, useSheetSources, useTableNames, useTemplates, type Catalog, type OutputField } from "./api";
import { api } from "@/lib/api";
import { isSheetType, sheetLabel } from "./sheet-model";
import { usePeopleByIds } from "../workhub/api";
import { shownDate } from "./date-text";
import { STATUS_LABEL } from "../workhub/model";
import { fixedChoicesOf } from "./field-kinds";

/** A sentence in pieces: plain words, a value (bold), a variable (chip). */
export type Seg = { k: "t"; s: string } | { k: "v"; s: string } | { k: "chip"; s: string; bad?: boolean } | { k: "dim"; s: string };
const t = (s: string): Seg => ({ k: "t", s });
const v = (s: string): Seg => ({ k: "v", s });

export const plain = (segs: Seg[]): string => segs.map((s) => s.s).join("");

/** The sentence as it is drawn: values bold, variables as chips. */
export function Describe({ segs, className }: { segs: Seg[]; className?: string }): ReactNode {
  return (
    <span className={className}>
      {segs.map((s, i) =>
        s.k === "t" ? <span key={i}>{s.s}</span> : s.k === "dim" ? <i key={i} data-testid="desc-dim" className="text-faint">{s.s}</i> : s.k === "v" ? <b key={i} className={cn("font-medium text-foreground", s.s === "…" && "text-faint")}>{s.s}</b> : (
          <span key={i} data-testid="desc-chip" className={cn("mx-px inline-block max-w-full rounded-full border px-1.5 align-baseline text-xs leading-[18px]", s.bad ? "border-bad-border bg-bad-bg text-bad" : "border-primary-border bg-primary-soft text-primary")}>{s.s}</span>
        ),
      )}
    </span>
  );
}

// ---- names the web already has (tables, columns, lists, forms, people...) -----------------------------------------------------------------

const PENDING = "…";
export interface Lookups {
  catalog: Catalog | undefined;
  table: (id: unknown) => string;
  column: (tableId: unknown, key: string) => string;
  list: (id: unknown) => string;
  form: (id: unknown) => string;
  template: (id: unknown) => string;
  connection: (id: unknown) => string;
  person: (id: unknown) => string;
  /** "File › Trang" of a Google Sheet step (the file alone while the tabs are not known). */
  sheet?: (source: unknown, tab: unknown) => string;
  /** The Manager of the tree whose Deals table this is (made from the tree's Deals template); null for any other table. */
  dealTree?: (tableId: unknown) => string | null;
}
const isId = (x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(x);

const configsOf = (flows: Flow[]): Record<string, unknown>[] => flows.flatMap((f) => f.nodes.map((n) => n.config));
const walk = (x: unknown, fn: (k: string, v: unknown) => void): void => {
  if (Array.isArray(x)) x.forEach((i) => walk(i, fn));
  else if (x && typeof x === "object") for (const [k, val] of Object.entries(x)) { fn(k, val); walk(val, fn); }
};

/**
 * Loads, once for a set of flows, the names the sentences need. Until a name is loaded the sentence shows "…", never the code.
 * Table and column names come from the server first (`automation.automation.table_names`: the Deals table of a tree is not in every viewer's Datahub list), then from the person's own Datahub.
 */
export function useLookups(flows: Flow[], catalog: Catalog | undefined): Lookups {
  const configs = configsOf(flows);
  const tableIds = new Set<string>();
  const peopleIds = new Set<string>();
  const need = { forms: false, templates: false, conns: false, sheets: false };
  for (const f of flows) for (const n of f.nodes) {
    if (n.type === "trigger.form.submitted") need.forms = true;
    if (n.type === "task.apply_template") need.templates = true;
    if (n.type === "http.request") need.conns = true;
    if (isSheetType(n.type)) need.sheets = true;
  }
  for (const c of configs) walk(c, (k, val) => {
    if ((k === "table_id" || k === "row_table_id") && isId(val)) tableIds.add(val);
    if ((k === "user_id" || k === "assignee_id") && isId(val)) peopleIds.add(val);
  });
  const tables = useDatahubTables();
  const lists = useMyLists();
  const forms = useQuery({ queryKey: [AU, "forms-names"], enabled: need.forms, staleTime: 60_000, queryFn: () => import("../form/model").then((m) => m.listForms(false)) });
  const templates = useTemplates(need.templates);
  const conns = useConnections();
  const people = usePeopleByIds([...peopleIds]);
  const sheetSources = useSheetSources(need.sheets);
  const sheetIds = need.sheets ? [...new Set(flows.flatMap((f) => f.nodes.filter((n) => isSheetType(n.type) && typeof n.config.source_id === "string").map((n) => n.config.source_id as string)))].sort() : [];
  const sheetTabs = useQueries({ queries: sheetIds.map((id) => ({ queryKey: auSheet.tabs(id), staleTime: 60_000, retry: false, queryFn: () => api<{ name: string; tabs: { sheet_id: number; title: string }[] }>("GET", `/automation-sheet-sources/${id}/tabs`) })) });
  const sheetSig = sheetSources.dataUpdatedAt + "|" + sheetTabs.map((q) => q.dataUpdatedAt).join();
  const ids = [...tableIds].sort();
  const idsKey = ids.join();
  const served = useTableNames(ids);
  const named = new Map((served.data ?? []).map((x) => [x.id, x] as const));
  // A table the server did not name and that is not in the person's Datahub list is not asked for (the answer would be a 404 in the console).
  const readable = (id: string) => !named.has(id) && !!tables.data?.some((t) => t.id === id);
  const cols = useQueries({ queries: ids.map((id) => ({ queryKey: [AU, "table-meta", id], enabled: !served.isLoading && readable(id), staleTime: 60_000, queryFn: () => getTable(id).then((tb) => ({ name: tb.name, columns: tb.columns })) })) });
  const sig = cols.map((c) => c.dataUpdatedAt).join() + (served.dataUpdatedAt ?? 0);
  return useMemo(() => {
    const pick = (loaded: boolean, name: string | undefined, gone: string) => (name ? name : loaded ? gone : PENDING);
    const metaOf = (id: string) => named.get(id) ?? cols[ids.indexOf(id)]?.data;
    // Names are final once the server answered and the person's own tables are known.
    const settled = !served.isLoading && !!tables.data;
    return {
      catalog,
      table: (id) => {
        if (!isId(id)) return PENDING;
        const name = metaOf(id)?.name ?? tables.data?.find((x) => x.id === id)?.name;
        return name ?? (settled && !cols[ids.indexOf(id)]?.isFetching ? "bảng không xem được" : PENDING);
      },
      column: (tid, key) => {
        const cs = typeof tid === "string" ? metaOf(tid)?.columns : undefined;
        if (!cs) return typeof tid === "string" && settled && !cols[ids.indexOf(tid)]?.isFetching ? "một cột" : PENDING;
        return cs.find((c) => c.key === key)?.name ?? "cột đã xoá";
      },
      list: (id) => (!isId(id) ? PENDING : pick(!!lists.data || lists.isError, lists.data?.find((x) => x.id === id)?.name, lists.isError ? "một list" : "list đã xoá")),
      form: (id) => (!isId(id) ? PENDING : pick(!!forms.data || forms.isError, forms.data?.items.find((x) => x.id === id)?.name, forms.isError ? "một form" : "form đã xoá")),
      template: (id) => (!isId(id) ? PENDING : pick(!!templates.data || templates.isError, templates.data?.find((x) => x.id === id)?.name, templates.isError ? "một mẫu" : "mẫu đã xoá")),
      connection: (id) => (!isId(id) ? PENDING : pick(!!conns.data || conns.isError, conns.data?.find((x) => x.id === id)?.name, conns.isError ? "một khoá API" : "khoá API đã xoá")),
      person: (id) => (!isId(id) ? PENDING : people.get(id)?.full_name ?? PENDING),
      sheet: (source, tab) => {
        if (typeof source !== "string" || !source) return PENDING;
        const file = sheetSources.data?.find((s) => s.id === source)?.name ?? (sheetSources.data || sheetSources.isError ? "file không dùng được" : null);
        const title = typeof tab === "number" ? sheetTabs[sheetIds.indexOf(source)]?.data?.tabs.find((x) => x.sheet_id === tab)?.title ?? null : null;
        return sheetLabel(file, title);
      },
      dealTree: (id) => (isId(id) ? named.get(id)?.deal_tree ?? null : null),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, tables.data, lists.data, lists.isError, forms.data, forms.isError, templates.data, templates.isError, conns.data, conns.isError, people, sig, idsKey, served.isLoading, sheetSig]);
}

// ---- operations: the name and the group come from the catalog (the server makes them) --------------------------------------------------

export function opInfo(name: string, cat: Catalog | undefined): { group: string; title: string } | null {
  const op = cat?.operations.find((o) => o.name === name);
  return op ? { group: op.group_label, title: op.label } : null;
}

// ---- values and variables ----------------------------------------------------------------------------------------------------------------

const NUM = /^-?\d{4,}(\.\d+)?$/;
const showValue = (x: unknown): string => {
  if (x == null || x === "") return "(trống)";
  const s = typeof x === "string" ? x : typeof x === "number" || typeof x === "boolean" ? String(x) : "…";
  return NUM.test(s) ? Number(s).toLocaleString("vi-VN") : s;
};

/** A big number the way people say it: 500000000 -> "500 triệu", 1500000000 -> "1,5 tỷ" (only for round numbers; others keep the dots). */
export const compactNumber = (s: string): string | null => {
  if (!NUM.test(s)) return null;
  const n = Number(s);
  const unit = Math.abs(n) >= 1e9 ? { d: 1e9, w: "tỷ" } : Math.abs(n) >= 1e6 ? { d: 1e6, w: "triệu" } : null;
  if (!unit) return null;
  const x = n / unit.d;
  return Math.abs(x * 10 - Math.round(x * 10)) < 1e-9 ? `${String(Math.round(x * 10) / 10).replace(".", ",")} ${unit.w}` : null;
};

const ENUM: Record<string, string> = { open: "Đang mở", won: "Won", lost: "Lost", disqualified: "Disqualified", converted: "Convert", cancelled: "Huỷ", approved: "được duyệt", returned: "bị trả lại" };
/** Names of the fixed words a step holds (a comparison, a status, a kind of recipient...): the one table every screen reads, never the code. */
export const ENUM_LABELS: Record<string, string> = {
  eq: "bằng", neq: "khác", gt: "lớn hơn", gte: "lớn hơn hoặc bằng", lt: "nhỏ hơn", lte: "nhỏ hơn hoặc bằng", contains: "chứa", not_contains: "không chứa", starts_with: "bắt đầu bằng", ends_with: "kết thúc bằng",
  empty: "để trống", not_empty: "không trống", in: "nằm trong", all: "Tất cả điều kiện", any: "Một trong các điều kiện", before: "Trước", after: "Sau", minute: "Phút", hour: "Giờ", day: "Ngày", week: "Tuần", month: "Tháng",
  hourly: "Mỗi giờ", daily: "Mỗi ngày", weekly: "Mỗi tuần", monthly: "Mỗi tháng", list: "Danh sách", count: "Số lần", duration: "Khoảng thời gian", until: "Đến thời điểm", succeeded: "Thành công",
  failed: "Thất bại", open: "Đang mở", won: "Won", lost: "Lost", disqualified: "Disqualified", converted: "Convert", cancelled: "Huỷ", approved: "Được duyệt", returned: "Bị trả lại", none: "Không có", json: "JSON", form: "Form",
  rules: "Quy tắc", formula: "Công thức", fixed: "Cố định", user: "Một người", column: "Người ở cột", deal_leading: "Leading của deal", deal_participants: "Người tham gia deal",
  deal_leader: "Leader của deal", deal_payment: "Đợt thanh toán", leader: "Leader của người chạy", manager: "Manager", closed: "Đã đóng", reopen: "Mở lại", true: "Có", false: "Không",
};

/** The words for a code: the table above, then the statuses of Workhub (a task), else the code itself. */
export const enumLabel = (code: string): string => ENUM_LABELS[code] ?? STATUS_LABEL[code] ?? code;
/** Keys of a step that hold one of those words. */
const ENUM_KEYS = new Set(["status", "to_status", "decision", "kind", "unit", "direction", "mode", "frequency", "match", "body_mode", "op"]);
/**
 * A value of a step as a person reads it, for the screens that list settings (the tab "Kiểm tra", "Bước này đã định làm"): the name of a table, a list, a person...
 * for an id, the title of an operation, the words of a status. null: nothing special, the value shows as it is.
 */
export function namedValue(type: string, key: string, val: string, lk: Lookups, uuidOnly = false): string | null {
  const by: Record<string, (id: unknown) => string> = { table_id: lk.table, row_table_id: lk.table, list_id: lk.list, form_id: lk.form, template_id: lk.template, connection_id: lk.connection, user_id: lk.person, assignee_id: lk.person };
  if (by[key] && !val.includes("{") && (!uuidOnly || isId(val))) return by[key]!(val);
  if (key === "operation") return opInfo(val, lk.catalog)?.title ?? null;
  const fixed = fixedChoicesOf(type, key)?.find((c) => c.value === val);
  if (fixed) return fixed.label;
  if (ENUM_KEYS.has(key) || key === "status") { const l = enumLabel(val); return l !== val ? l : null; }
  return null;
}
const fixedWord = (type: string, key: string, x: unknown): unknown => (typeof x === "string" ? fixedChoicesOf(type, key)?.find((ch) => ch.value === x)?.label ?? x : x);
export const OP_LABEL: Record<string, string> = { eq: "bằng", neq: "khác", gt: "lớn hơn", gte: "lớn hơn hoặc bằng", lt: "nhỏ hơn", lte: "nhỏ hơn hoặc bằng", contains: "chứa", not_contains: "không chứa", starts_with: "bắt đầu bằng", ends_with: "kết thúc bằng", empty: "trống", not_empty: "không trống", in: "nằm trong" };
const UNIT: Record<string, string> = { minute: "phút", hour: "giờ", day: "ngày", week: "tuần", month: "tháng" };
const WEEKDAY = ["Chủ nhật", "thứ hai", "thứ ba", "thứ tư", "thứ năm", "thứ sáu", "thứ bảy"];

export const stepName = (node: FlowNode, cat: Catalog | undefined, lk?: Lookups): string =>
  (node.label && node.label !== node.id ? node.label : "") || (node.type === "operation.call" && typeof node.config.operation === "string" ? opInfo(node.config.operation, cat)?.title ?? "" : "") || (node.type === "trigger.row.created" && lk?.dealTree?.(node.config.table_id) ? "Có deal mới" : "") || cat?.nodes.find((n) => n.type === node.type)?.label || "Bước";

/** The label of a field of a step's output ("Vốn", "Giá trị cũ"); the code of a column is turned into its name. */
/** `free`: the name is only what the sender called the field (a key of a webhook body, a JSON answer, a script output), not a name the app knows. */
function fieldLabelOf(fields: OutputField[], path: string, config: Record<string, unknown>, lk: Lookups): { s: string; free: boolean } | null {
  for (const f of fields) {
    if (f.path === path) return { s: f.label, free: false };
    if (!path.startsWith(f.path + ".")) continue;
    const rest = path.slice(f.path.length + 1).split(".");
    const d = f.dynamic;
    if (d?.kind === "table_columns") {
      const tid = d.table_id ?? config.table_id;
      const name = typeof tid === "string" ? lk.column(tid, rest[0]!) : /^c_[0-9a-f]+$/.test(rest[0]!) ? "cột của deal" : rest[0]!;
      const tail = rest[1] === "old" ? " (cũ)" : rest[1] === "new" ? " (mới)" : "";
      return { s: name + tail, free: false };
    }
    if (d?.kind === "sheet_columns") {
      // The column goes in the path encoded when its name has an accent, a space or a dot; the person reads the name as the sheet has it.
      const name = decodeColumnKey(rest[0]!) ?? rest[0]!;
      return { s: name, free: false };
    }
    if (f.children) { const hit = fieldLabelOf(f.children, path, config, lk); if (hit) return hit; }
    const last = rest[rest.length - 1];
    return last ? { s: last, free: true } : null;
  }
  return null;
}

/** "Tên bước › Trường" for a variable of the text. */
export function varLabel(flow: Flow, lk: Lookups, nodeId: string, path: string): { s: string; bad: boolean; field: string; free: boolean } {
  const node = flow.nodes.find((n) => n.id === nodeId);
  if (!node) return { s: "biến không còn", bad: true, field: path, free: false };
  const def = lk.catalog?.nodes.find((n) => n.type === node.type);
  const hit = fieldLabelOf(def?.output_fields ?? [], path, node.config, lk);
  const field = hit?.s ?? path.split(".").pop() ?? path;
  return { s: `${stepName(node, lk.catalog)} › ${field}`, bad: false, field, free: hit?.free ?? true };
}

/** Text that may hold variables, as pieces: the words stay, each {id.path} becomes a chip. */
export function templateSegs(text: unknown, flow: Flow, lk: Lookups, bracket = false, brief = false, card = false): Seg[] {
  const show = (x: unknown): string => (brief && (typeof x === "string" || typeof x === "number") ? compactNumber(String(x)) : null) ?? showValue(x);
  if (typeof text !== "string") return [v(show(text))];
  if (text === "") return [v("(trống)")];
  const out: Seg[] = [];
  let at = 0;
  const refs = bracket ? [...text.matchAll(/\[([A-Za-z][A-Za-z0-9_-]{0,31})\.([A-Za-z0-9_.[\]-]+)\]/g)].map((m) => ({ raw: m[0], nodeId: m[1]!, path: m[2]!, start: m.index!, end: m.index! + m[0].length })) : findVariables(text);
  for (const r of refs) {
    if (r.start > at) out.push(v(show(text.slice(at, r.start))));
    const l = varLabel(flow, lk, r.nodeId, r.path);
    // Brief: a variable is just the name of its field ("Giá trị"), not "Step › Field"; a field the app has no name for (a key the sender chose, such as `gia_tri`) keeps its step: "Có deal mới › gia_tri".
    // Card: also without a note in brackets ("Lần nhắc thứ (từ 0)" -> "Lần nhắc thứ"); "(cũ)" and "(mới)" say which value, so they stay.
    out.push(brief && !l.bad && l.free ? v(l.s) : brief && !l.bad ? v(card ? l.field.replace(/\s*\((?!cũ\)|mới\))[^)]*\)\s*$/, "") : l.field) : { k: "chip", s: l.s, bad: l.bad });
    at = r.end;
  }
  if (at < text.length) out.push(v(show(text.slice(at))));
  return out;
}

interface Rule { left?: string; op?: string; right?: string }
interface Cond { mode?: string; match?: string; rules?: Rule[]; formula?: string }
/** One condition as a sentence: "Vốn lớn hơn 1.000.000"; `short` keeps the first rule and counts the rest. */
const BRIEF_OP: Record<string, string> = { eq: "là", neq: "khác", gt: "trên", gte: "từ", lt: "dưới", lte: "tối đa", contains: "chứa", not_contains: "không chứa", starts_with: "bắt đầu bằng", ends_with: "kết thúc bằng", empty: "trống", not_empty: "có giá trị", in: "thuộc" };
/** `brief`: for chips and the story: "Giá trị từ 500 triệu" (the field's name, a short word for the comparison, a number as people say it). */
/** `card`: the line under a step's name on the canvas: signs for the comparison ("Giá trị ≥ 500 triệu"). */
const CARD_OP: Record<string, string> = { eq: "=", neq: "≠", gt: ">", gte: "≥", lt: "<", lte: "≤", contains: "chứa", not_contains: "không chứa", starts_with: "bắt đầu bằng", ends_with: "kết thúc bằng", empty: "trống", not_empty: "có giá trị", in: "thuộc" };
export function conditionSegs(c: unknown, flow: Flow, lk: Lookups, short: boolean, brief = false, card = false): Seg[] {
  const cond = (c ?? {}) as Cond;
  // A condition nobody filled in says so (one sentence for the card, the story and the list), never "(trống) = (trống)".
  const unfilled: Seg[] = card ? [{ k: "dim", s: "Chưa chọn điều kiện" }] : [t("(điều kiện chưa điền)")];
  if (cond.mode === "formula") return (cond.formula ?? "").trim() ? [t("thoả công thức đã nhập")] : unfilled;
  const rules = (cond.rules ?? []).filter((r) => (r.left ?? "").trim() !== "");
  if (rules.length === 0) return unfilled;
  const word = (op: string | undefined) => (card ? CARD_OP : brief ? BRIEF_OP : OP_LABEL)[op ?? "eq"] ?? "";
  const one = (r: Rule): Seg[] => {
    const noRight = r.op === "empty" || r.op === "not_empty";
    return [...templateSegs(r.left ?? "", flow, lk, false, brief, card), t(` ${word(r.op)}${noRight ? "" : " "}`), ...(noRight ? [] : templateSegs(r.right ?? "", flow, lk, false, brief, card))];
  };
  const joiner = cond.match === "any" ? " hoặc " : " và ";
  if (short || rules.length === 1) {
    const first = one(rules[0]!);
    return rules.length > 1 ? [...first, t(`${joiner}${rules.length - 1} điều kiện nữa`)] : first;
  }
  return rules.flatMap((r, i) => (i ? [t(joiner), ...one(r)] : one(r)));
}

const host = (url: unknown): string => {
  if (typeof url !== "string" || !url) return "…";
  try { const u = new URL(url); return (u.host + (u.pathname === "/" ? "" : u.pathname)).slice(0, 60); } catch { return url.replace(/^https?:\/\//, "").slice(0, 60); }
};

const recipientSegs = (r: Record<string, unknown>, flow: Flow, lk: Lookups): Seg => {
  switch (r.kind) {
    case "user": return v(lk.person(r.user_id));
    case "manager": return v("Manager");
    case "leader": return v("Leader");
    case "deal_leading": return v("Leading của deal");
    case "deal_participants": return v("Người tham gia deal");
    case "deal_leader": return v("Leader của deal");
    case "column": return v(`người ở cột ${typeof r.table_id === "string" ? lk.column(r.table_id, String(r.column ?? "")) : "…"}`);
    default: return v("…");
  }
};
void recipientSegs;

// ---- the body of a card on the canvas: label / value pairs (one place: the words come from here, the canvas only draws them) ----------------

/** One line of the body of a card: a small grey label and the value under it (words, or a chip "Step › Field" for a variable). */
export interface CardRow { label: string; segs: Seg[] }

/**
 * What a step has set, as label / value pairs in the order of importance (the card shows the first three and counts the rest).
 * Only what is filled in: a step with nothing set has no rows. Never a code of a node, a column or a command, never an ISO date.
 */
export function cardRows(node: FlowNode, flow: Flow, lk: Lookups): CardRow[] {
  const c = node.config as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const out: CardRow[] = [];
  const word = (key: string, x: unknown): unknown => fixedWord(node.type, key, x);
  const filled = (x: unknown): boolean => x !== undefined && x !== null && x !== "" && !(Array.isArray(x) && x.length === 0);
  const row = (label: string, segs: Seg[]): void => { if (segs.length && plain(segs).trim() !== "") out.push({ label, segs }); };
  const val = (label: string, x: unknown): void => { if (filled(x)) row(label, templateSegs(x, flow, lk)); };
  const day = (label: string, x: unknown): void => { if (filled(x)) row(label, templateSegs(typeof x === "string" ? shownDate(x) : x, flow, lk)); };
  const table = (label: string, id: unknown): void => { if (filled(id)) row(label, [v(lk.table(id))]); };
  const columns = (label: string, keys: unknown, tid: unknown): void => { if (Array.isArray(keys) && keys.length) row(label, [v(keys.map((k) => lk.column(tid, String(k))).join(", "))]); };
  const written = (): void => { const keys = Object.keys((c.values ?? {}) as object); if (keys.length) row("Ghi vào cột", [v(keys.map((k) => lk.column(c.table_id, k)).join(", "))]); };
  const sentence = (label: string): void => row(label, describeNode(node, flow, lk, { brief: true }));
  const sheet = (): void => { if (filled(c.source_id)) row("Trang tính", [v(lk.sheet?.(c.source_id, c.sheet_id) ?? PENDING)]); };
  const sheetCols = (): void => { const keys = Object.keys((c.values ?? {}) as object); if (keys.length) row("Ghi vào cột", [v(keys.join(", "))]); };
  switch (node.type) {
    case "trigger.row.created": table("Bảng", c.table_id); break;
    case "trigger.row.updated":
    case "trigger.row.changed": table("Bảng", c.table_id); columns("Cột", c.columns, c.table_id); break;
    case "trigger.row.deleted": table("Bảng", c.table_id); break;
    case "trigger.deal.status_changed": if (Array.isArray(c.to) && c.to.length) row("Chuyển sang", [v(c.to.map((x: string) => ENUM[x] ?? x).join(", "))]); break;
    case "trigger.form.submitted": if (filled(c.form_id)) row("Form", [v(lk.form(c.form_id))]); break;
    case "trigger.task.created": if (filled(c.list_id)) row("List", [v(lk.list(c.list_id))]); break;
    case "trigger.task.status_changed": if (filled(c.to_status)) row("Chuyển sang", [v(String(word("to_status", c.to_status)))]); if (filled(c.list_id)) row("List", [v(lk.list(c.list_id))]); break;
    case "trigger.task.decided": row("Kết quả", [v(c.decision === "approved" ? "Được duyệt" : c.decision === "returned" ? "Bị trả lại" : "Duyệt hoặc trả lại")]); break;
    case "trigger.date_offset": table("Bảng", c.table_id); if (filled(c.column) && typeof c.amount === "number") sentence("Nhắc"); break;
    case "trigger.schedule": sentence("Chạy"); break;
    case "trigger.manual": if (filled(c.table_id)) table("Bảng", c.table_id); break;
    case "trigger.sheet.row_added": sheet(); break;
    case "sheet.row.find_one": sheet(); if (filled(c.column)) row("Tìm ở cột", [v(String(c.column))]); val("Giá trị", c.value); break;
    case "sheet.row.create": sheet(); sheetCols(); break;
    case "sheet.row.update": sheet(); if (filled(c.column)) row("Tìm ở cột", [v(String(c.column))]); sheetCols(); break;
    case "trigger.webhook":
    case "trigger.deal.payment_confirmed":
    case "trigger.deal.participants_changed": sentence("Chạy khi"); break;
    case "logic.condition":
    case "logic.filter": if (filled(c.condition) && c.condition?.mode !== undefined) row("Điều kiện", conditionSegs(c.condition, flow, lk, true, true, true).filter((s) => s.k !== "dim")); break;
    case "logic.loop": if (c.source === "count") val("Số lần", c.count); else val("Lặp qua", c.list); break;
    case "logic.delay": if (c.mode === "until") day("Chờ tới", c.until); else if (filled(c.amount)) row("Chờ", [v(`${c.amount} ${UNIT[String(c.unit)] ?? ""}`.trim())]); break;
    case "logic.set_variable": { const names = Array.isArray(c.variables) ? c.variables.map((x: { name?: string }) => x.name).filter(Boolean) : []; if (names.length) row("Biến", [v(names.join(", "))]); break; }
    case "logic.stop": row("Kết thúc", [v(c.status === "failed" ? "Báo lỗi" : "Thành công")]); break;
    case "data.row.find_one":
    case "data.row.find_many": table("Bảng", c.table_id); if (filled(c.filter)) row("Điều kiện", [v("Có lọc")]); break;
    case "data.row.delete": table("Bảng", c.table_id); break;
    case "data.row.create":
    case "data.row.update": table("Bảng", c.table_id); written(); break;
    case "data.row.upsert": table("Bảng", c.table_id); if (filled(c.key_column)) row("Theo cột", [v(lk.column(c.table_id, String(c.key_column)))]); written(); break;
    case "deal.upsert": val("Mã deal ngoài", c.external_id); if (filled(c.source)) row("Nguồn", [v(String(c.source))]); break;
    case "payment.match": val("Số tiền", c.amount); break;
    case "payment.confirm": val("Số tiền", c.amount); val("Đợt", c.payment_id); break;
    case "task.create": {
      val("Tiêu đề", c.title);
      if (filled(c.assignee_id)) row("Giao cho", isId(c.assignee_id) ? [v(lk.person(c.assignee_id))] : templateSegs(c.assignee_id, flow, lk));
      const spec = (c.due_at ?? null) as { mode?: string; value?: unknown; formula?: string } | null;
      if (spec) {
        const days = spec.mode === "formula" ? /^\s*(?:TODAY|NOW)\(\)\s*\+\s*(\d+)\s*$/i.exec(spec.formula ?? "") : null;
        if (days) row("Hạn", [v(`Sau ${days[1]} ngày`)]);
        else if (spec.mode === "formula") row("Hạn", [v("Theo công thức")]);
        else day("Hạn", spec.value);
      }
      if (filled(c.list_id)) row("List", [v(lk.list(c.list_id))]);
      break;
    }
    case "task.apply_template": if (filled(c.template_id)) row("Mẫu", [v(lk.template(c.template_id))]); table("Bảng", c.row_table_id); break;
    case "task.set_status": val("Trạng thái", word("status", c.status)); break;
    case "comment.create": val("Nội dung", c.body); break;
    case "notify.send": {
      const rs = Array.isArray(c.recipients) ? c.recipients : [];
      if (rs.length) row("Người nhận", rs.map((r: Record<string, unknown>) => recipientSegs(r, flow, lk)).flatMap((s: Seg, i: number) => (i ? [t(", "), s] : [s])));
      val("Tiêu đề", c.title);
      break;
    }
    case "operation.call": { const o = typeof c.operation === "string" ? opInfo(c.operation, lk.catalog) : null; if (o) row("Thao tác", [v(o.title)]); break; }
    case "http.request": if (filled(c.url)) row("Gọi", [v(String(c.method ?? "GET")), t(" "), v(host(c.url))]); break;
    case "webhook.respond": row("Mã trả lời", [v(String(c.status ?? 200))]); break;
    case "code.js": if (filled(c.code)) row("Mã", [v("JavaScript")]); break;
    default: break;
  }
  return out;
}

/** What a step does, in one sentence. Never a code of a node, a column or a command. */
export function describeNode(node: FlowNode, flow: Flow, lk: Lookups, opts: { short?: boolean; /** chips and the story: no times, no "Step › Field", numbers as people say them */ brief?: boolean; /** the one short line under the name of a card: brief, no chips, signs for comparisons, the main fact of the step */ card?: boolean } = {}): Seg[] {
  const c = node.config as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const short = opts.short ?? true;
  const tb = (id: unknown) => v(lk.table(id));
  const card = !!opts.card;
  const brief = !!opts.brief || card;
  const T = (x: unknown) => templateSegs(x, flow, lk, false, brief, card);
  const cond = (x: unknown) => conditionSegs(x, flow, lk, short || card, brief, card);
  const cols = (keys: unknown, tid: unknown): Seg[] => (Array.isArray(keys) && keys.length ? [t(" (cột "), v(keys.map((k) => lk.column(tid, String(k))).join(", ")), t(")")] : []);
  const written = (): Seg[] => {
    const keys = Object.keys((c.values ?? {}) as object);
    return keys.length ? [t(": "), v(keys.map((k) => lk.column(c.table_id, k)).join(", "))] : [];
  };
  const sheetName = (): Seg => v(c.source_id ? lk.sheet?.(c.source_id, c.sheet_id) ?? PENDING : "…");
  const sheetWritten = (): Seg[] => { const keys = Object.keys((c.values ?? {}) as object); return keys.length ? [t(": "), v(keys.join(", "))] : []; };
  if (card) {
    const dot = (parts: Seg[][]): Seg[] => parts.filter((p) => p.length).flatMap((p, i) => (i ? [t(" · "), ...p] : p));
    const textOf = (x: unknown): Seg[] => (x === undefined || x === null || x === "" ? [] : T(x));
    switch (node.type) {
      case "logic.condition":
      case "logic.filter": return cond(c.condition);
      case "notify.send": {
        const rs = Array.isArray(c.recipients) ? c.recipients : [];
        return [t("→ "), ...(rs.length ? rs.map((r: Record<string, unknown>) => recipientSegs(r, flow, lk)).flatMap((s: Seg, i: number) => (i ? [t(", "), s] : [s])) : [v("…")])];
      }
      case "task.create": {
        const who = c.assignee_id ? (isId(c.assignee_id) ? [v(lk.person(c.assignee_id))] : T(c.assignee_id)) : [];
        const spec = (c.due_at ?? null) as { mode?: string; value?: unknown; formula?: string } | null;
        const days = spec?.mode === "formula" ? /^\s*(?:TODAY|NOW)\(\)\s*\+\s*(\d+)\s*$/i.exec(spec.formula ?? "") : null;
        const due: Seg[] = !spec ? [] : days ? [t(`hạn ${days[1]} ngày`)] : spec.mode === "formula" ? [t("hạn theo công thức")] : [t("hạn "), ...textOf(typeof spec.value === "string" ? shownDate(spec.value) : spec.value)];
        return dot([textOf(c.title), who.length ? [t("giao "), ...who] : [], due]);
      }
      case "data.row.find_one":
      case "data.row.find_many":
      case "data.row.delete": return [tb(c.table_id)];
      case "data.row.create":
      case "data.row.update":
      case "data.row.upsert": return dot([[tb(c.table_id)], written().slice(1)]);
      case "trigger.sheet.row_added": return [sheetName()];
      case "sheet.row.find_one": return dot([[sheetName()], c.column ? [t(`cột ${c.column}`)] : []]);
      case "sheet.row.create": return dot([[sheetName()], sheetWritten().slice(1)]);
      case "sheet.row.update": return dot([[sheetName()], sheetWritten().slice(1)]);
      case "http.request": return [v(String(c.method ?? "GET")), t(" "), v(host(c.url))];
      case "operation.call": { const o = typeof c.operation === "string" ? opInfo(c.operation, lk.catalog) : null; return [v(o ? o.title : c.operation ? PENDING : "…")]; }
      default: break;
    }
  }
  switch (node.type) {
    case "trigger.row.created": {
      // The Deals table of a tree reads as deals (a person thinks "a new deal", not "a new row of the table Deals").
      const tree = lk.dealTree?.(c.table_id);
      if (tree) return brief ? [t("Khi có deal mới")] : [t("Khi có dòng mới ở bảng "), tb(c.table_id), t(` của cây ${tree}`)];
      return [t("Khi có dòng mới ở "), tb(c.table_id)];
    }
    case "trigger.row.updated": return [t("Khi dòng ở "), tb(c.table_id), t(" thay đổi"), ...cols(c.columns, c.table_id)];
    case "trigger.row.changed": return [t("Khi có dòng mới hoặc thay đổi ở "), tb(c.table_id), ...cols(c.columns, c.table_id)];
    case "trigger.row.deleted": return [t("Khi dòng ở "), tb(c.table_id), t(" bị xoá")];
    case "trigger.deal.status_changed": return Array.isArray(c.to) && c.to.length ? [t("Khi deal chuyển sang "), v(c.to.map((x: string) => ENUM[x] ?? x).join(", "))] : [t("Khi deal đổi trạng thái")];
    case "trigger.deal.payment_confirmed": return [t("Khi tiền về một đợt thanh toán")];
    case "trigger.deal.participants_changed": return [t("Khi người tham gia deal đổi")];
    case "trigger.form.submitted": return [t("Khi có người nộp form "), v(lk.form(c.form_id))];
    case "trigger.task.created": return [t("Khi có việc mới"), ...(c.list_id ? [t(" ở "), v(lk.list(c.list_id))] : [])];
    case "trigger.task.status_changed": return [t("Khi việc chuyển sang "), v(c.to_status ? String(fixedWord(node.type, "to_status", c.to_status)) : "trạng thái khác"), ...(c.list_id ? [t(" ở "), v(lk.list(c.list_id))] : [])];
    case "trigger.task.decided": return [t("Khi việc "), v(c.decision === "approved" ? "được duyệt" : c.decision === "returned" ? "bị trả lại" : "được duyệt hoặc trả lại")];
    case "trigger.date_offset": {
      const n = Number(c.amount ?? 0);
      const col = c.column ? lk.column(c.table_id, String(c.column)) : "…";
      const colText = col === "…" ? col : col.charAt(0).toLowerCase() + col.slice(1);
      const span = `${n} ${UNIT[String(c.unit ?? "day")] ?? ""}`.trim();
      const head: Seg[] = n === 0 ? [t("Đúng "), t(colText)] : c.direction === "after" ? [t("Khi đã qua "), v(span), t(" kể từ "), t(colText)] : [t("Khi còn "), v(span), t(" tới "), t(colText)];
      if (brief) return Array.isArray(c.more) && c.more.length ? [...head, t(` (${c.more.length + 1} lần nhắc)`)] : head;
      const more = Array.isArray(c.more) && c.more.length ? [t(` và ${c.more.length} lần nhắc nữa`)] : [];
      return [...head, ...(c.at_time ? [t(", lúc "), v(String(c.at_time))] : []), ...more];
    }
    case "trigger.schedule": {
      const time = c.time ? [t(" lúc "), v(String(c.time))] : [];
      if (c.frequency === "hourly") return [t("Mỗi giờ, vào phút "), v(String(c.minute ?? 0))];
      if (c.frequency === "daily") return [t("Mỗi ngày"), ...time];
      if (c.frequency === "weekly") return [t("Mỗi "), v(c.weekday != null ? WEEKDAY[Number(c.weekday)] ?? "…" : "…"), ...time];
      if (c.frequency === "monthly") return [t("Ngày "), v(String(c.day_of_month ?? "…")), t(" hàng tháng"), ...time];
      return [t("Theo lịch")];
    }
    case "trigger.sheet.row_added": return [t("Khi có dòng mới trong "), sheetName()];
    case "sheet.row.find_one": return [t("Tìm dòng trong "), sheetName(), ...(c.column ? [t(" có cột "), v(String(c.column)), t(" bằng "), ...T(c.value ?? "")] : [])];
    case "sheet.row.create": return [t("Thêm dòng vào "), sheetName(), ...sheetWritten()];
    case "sheet.row.update": return [t("Sửa dòng trong "), sheetName(), ...(c.column ? [t(" theo cột "), v(String(c.column))] : []), ...sheetWritten()];
    case "trigger.webhook": return [t("Khi hệ thống ngoài gọi vào địa chỉ riêng của automation")];
    case "trigger.manual": return [t("Khi bấm nút chạy tay"), ...(c.table_id ? [t(" ở "), tb(c.table_id)] : [])];
    case "logic.condition": return brief ? cond(c.condition) : [t("Nếu "), ...cond(c.condition)];
    case "logic.filter": return [t("Chỉ tiếp tục nếu "), ...cond(c.condition)];
    case "logic.loop": return c.source === "count" ? [t("Lặp "), v(String(c.count ?? "…")), t(" lần")] : [t("Với mỗi phần tử của "), ...T(c.list ?? "")];
    case "logic.delay": return c.mode === "until" ? [t("Chờ tới "), ...T(typeof c.until === "string" ? shownDate(c.until) : c.until ?? "")] : [t("Chờ "), v(`${c.amount ?? "…"} ${UNIT[String(c.unit)] ?? ""}`.trim())];
    case "logic.set_variable": { const names = Array.isArray(c.variables) ? c.variables.map((x: { name?: string }) => x.name).filter(Boolean) : []; return [t("Đặt biến "), v(names.length ? names.join(", ") : "…")]; }
    case "logic.stop": return c.status === "failed" ? [t("Dừng lượt chạy và báo lỗi")] : [t("Kết thúc lượt chạy ở đây")];
    case "data.row.find_one": return [t("Tìm một dòng ở "), tb(c.table_id), ...(c.filter ? [t(" có điều kiện")] : [])];
    case "data.row.find_many": return [t("Tìm các dòng ở "), tb(c.table_id), ...(c.filter ? [t(" có điều kiện")] : [])];
    case "data.row.create": return [t("Thêm dòng vào "), tb(c.table_id), ...written()];
    case "data.row.update": return [t("Sửa dòng ở "), tb(c.table_id), ...written()];
    case "data.row.upsert": return [t("Thêm hoặc sửa dòng ở "), tb(c.table_id), t(" theo cột "), v(c.key_column ? lk.column(c.table_id, String(c.key_column)) : "…")];
    case "data.row.delete": return [t("Xoá dòng ở "), tb(c.table_id)];
    case "deal.upsert": return [t("Thêm hoặc sửa deal có mã ngoài "), ...T(c.external_id ?? ""), t(" từ nguồn "), v(c.source ? String(c.source) : "…")];
    case "payment.match": return [t("Gợi ý đợt thanh toán khớp số tiền "), ...T(c.amount ?? "")];
    case "payment.confirm": return [t("Xác nhận tiền về "), ...T(c.amount ?? ""), t(" cho đợt "), ...T(c.payment_id ?? "")];
    case "task.create": return [t("Tạo việc "), ...T(c.title ?? ""), ...(c.assignee_id ? [t(" cho "), ...(isId(c.assignee_id) ? [v(lk.person(c.assignee_id))] : T(c.assignee_id))] : []), ...(c.list_id ? [t(" ở "), v(lk.list(c.list_id))] : [])];
    case "task.apply_template": return [t("Áp mẫu "), v(lk.template(c.template_id)), t(" vào dòng ở "), tb(c.row_table_id)];
    case "task.set_status": return [t("Đổi trạng thái việc thành "), ...T(fixedWord(node.type, "status", c.status) ?? "")];
    case "comment.create": return [t("Bình luận vào việc: "), ...T(c.body ?? "")];
    case "notify.send": {
      const rs = Array.isArray(c.recipients) ? c.recipients : [];
      const who = rs.length ? rs.map((r: Record<string, unknown>) => recipientSegs(r, flow, lk)) : [v("…")];
      return [t("Gửi thông báo cho "), ...who.flatMap((s: Seg, i: number) => (i ? [t(", "), s] : [s]))];
    }
    case "operation.call": { const o = typeof c.operation === "string" ? opInfo(c.operation, lk.catalog) : null; return [t("Gọi thao tác "), v(o ? `${o.group} › ${o.title}` : c.operation ? PENDING : "…")]; }
    case "http.request": return [t("Gọi "), v(String(c.method ?? "GET")), t(" "), v(host(c.url))];
    case "webhook.respond": return [t("Trả lời webhook với mã "), v(String(c.status ?? 200))];
    case "code.js": return [t("Chạy mã JavaScript")];
    default: return [];
  }
}
