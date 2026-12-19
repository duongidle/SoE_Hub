import { z } from "zod";
import { FilterSchema, type FilterNode } from "@soe/shared";
import { FIELD_TYPES, PARAM_NAME, PATH_PATH, templateProblems } from "./external-request";

/** `soe-form/1`: the configuration of a form (design module7 8). One JSON document, kept as the draft and copied into `form_versions` on publish. */
export const FORM_SCHEMA = "soe-form/1";

/** Input kinds of a question. A column type, or `scale` (a number with labelled ends, design module7 2.3). */
export const INPUTS = ["text", "long_text", "number", "currency", "percent", "date", "datetime", "checkbox", "rating", "single_select", "multi_select", "email", "phone", "url", "attachment", "user", "relation", "scale"] as const;
export type Input = (typeof INPUTS)[number];

/** Column types a question of this input may be connected to (design module7 2.3a: only the types that fit). */
export function compatibleTypes(input: Input): string[] {
  return input === "scale" ? ["number"] : [input];
}
/** The column type a new column gets for this input. */
export const columnTypeOf = (input: Input): string => (input === "scale" ? "number" : input);
export const isSelect = (input: string) => input === "single_select" || input === "multi_select";
/** A question whose choices come from a data source (design module7 2.5 and 7S-2): a "single_select" that is kept as TEXT in a Văn bản column, not as an option of the column. */
export const isFromSource = (q: { options_from?: unknown }): boolean => !!q.options_from;
/** The column types a QUESTION may be connected to: a choice question with `options_from` goes to a text column (it saves the chosen words), every other question by its input. */
export const compatibleTypesOf = (q: { input: Input; options_from?: unknown }): string[] => (isFromSource(q) ? ["text"] : compatibleTypes(q.input));
/** The column type a new column gets for this question. */
export const columnTypeOfQuestion = (q: { input: Input; options_from?: unknown }): string => (isFromSource(q) ? "text" : columnTypeOf(q.input));

const BlockId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "Mã khối chỉ gồm chữ, số, - và _ (tối đa 40 ký tự).");
/** Key of a field of a data source: what blocks and questions point at (never the id of a column; design module7 7S-2). */
const SourceKey = z.string().regex(/^[a-z0-9_]{1,40}$/, "Khoá trường chỉ gồm chữ thường, số và _ (tối đa 40 ký tự).");
const Option = z.looseObject({ id: z.string().min(1).max(64).optional(), label: z.string().normalize("NFC").trim().min(1).max(200) });

export const QuestionSchema = z.looseObject({
  id: BlockId,
  type: z.literal("question"),
  input: z.enum(INPUTS),
  label: z.string().normalize("NFC").max(500).default(""),
  description: z.string().max(2000).optional(),
  hint: z.string().max(300).optional(),
  required: z.boolean().optional(),
  default: z.unknown().optional(),
  /** Key of the column this question writes (never sent to the person filling the form). */
  column_id: z.string().max(100).nullable().optional(),
  /** Short name of the question in a link (`?cong_ty=...`), design module7 2.3b. */
  param: z.string().regex(/^[a-z0-9_]{1,40}$/).optional(),
  /** Hidden field: the person does not see it, the value comes from the link and is always written. */
  hidden: z.boolean().optional(),
  /** Hidden "Filler" field (design module9 2): the server writes the person logged in, never the browser. Only a `user` question of an internal form. */
  fill_self: z.boolean().optional(),
  show_if: FilterSchema.optional(),
  options: z.array(Option).max(200).optional(),
  /** "When chosen, show...": option id -> ids of the blocks it reveals. */
  reveal: z.record(z.string(), z.array(BlockId).max(100)).optional(),
  scale: z.looseObject({ min: z.number().int().min(0).max(10), max: z.number().int().min(1).max(10), min_label: z.string().max(100).optional(), max_label: z.string().max(100).optional() }).optional(),
  unique_message: z.string().max(300).optional(),
  /** Quiz (design module7 6): the right answer (a server secret), the points, and the options of the check. */
  answer: z.unknown().optional(),
  points: z.number().min(0).max(1000).optional(),
  /** Multi-select: partial credit (right minus wrong, over the number of right answers). */
  partial: z.boolean().optional(),
  /** Short text: tell accents apart (by default only case and extra spaces are ignored). */
  match_accents: z.boolean().optional(),
  /** Hand-graded question: criteria with a scale, a weight and a floor (design module7 6.2). */
  rubric: z.array(z.looseObject({ id: BlockId, label: z.string().max(200).default(""), min: z.number().min(0).max(100).default(1), max: z.number().min(1).max(100).default(5), weight: z.number().min(0).max(1000).default(1), floor: z.number().min(0).max(100).optional() })).max(30).optional(),
  /** Game only (Module 14, `forms.kind = 'game'`): seconds to answer (5-240; a typed answer at least 20), 0-2000 points (any whole number; 0 = not scored), the picture of the question (a file id). Unset = the defaults of `GAME_DEFAULTS`. */
  time_limit: z.number().int().min(5).max(240).optional(),
  points_mode: z.number().int().min(0).max(2000).optional(),
  image: z.uuid().nullable().optional(),
  /** Data source (7S-2): the choices of this question are the values of field `key` of source `source_id`. The question is a single_select that is saved as text. */
  options_from: z.strictObject({ source_id: BlockId, key: SourceKey }).optional(),
  /** Data source (7S-2): the answer is filled from the result the person chose in source `source_id` (field `key`). `locked`: the server writes the value and ignores what the browser sends. */
  autofill: z.strictObject({ source_id: BlockId, key: SourceKey, locked: z.boolean().default(false) }).optional(),
  /** Data source (7S-2): the question only feeds a source (a parameter); it is not saved and needs no column. */
  param_only: z.boolean().optional(),
});
export type Question = z.infer<typeof QuestionSchema>;

/** Width of the columns of a row of two: equal, a third and two thirds, two thirds and a third. A row of three is always equal. */
export const ROW_RATIOS = ["1-1", "1-2", "2-1"] as const;
export type RowRatio = (typeof ROW_RATIOS)[number];
export interface RowColumn {
  id: string;
  blocks: Block[];
  [k: string]: unknown;
}
type BlockT =
  | Question
  | { id: string; type: "heading" | "text" | "image" | "divider" | "page_break"; [k: string]: unknown }
  | { id: string; type: "group"; title?: string; show_if?: FilterNode; blocks: BlockT[]; [k: string]: unknown }
  | { id: string; type: "row"; columns: RowColumn[]; ratio?: RowRatio; [k: string]: unknown }
  | ResultBlock;
export type Block = BlockT;
/** A block that shows the results of a data source (design module7 7S-2). Everything but `id`, `type` and `source_id` is a setting of the look. */
export interface ResultBlock {
  id: string;
  type: "result";
  source_id: string;
  mode?: "repeat" | "single";
  display?: "table" | "cards" | "list";
  fields?: { key: string; label?: string; hide_empty?: boolean }[];
  title_key?: string;
  per_row?: number;
  select?: boolean;
  detail_keys?: string[];
  idle_text?: string;
  empty_text?: string;
  variants?: { key: string; items: { value: string; bg?: string; border?: string; color?: string }[] };
  show_if?: FilterNode;
  [k: string]: unknown;
}

export const RESULT_MODES = ["repeat", "single"] as const;
export const RESULT_DISPLAYS = ["table", "cards", "list"] as const;
const Colour = z.string().regex(/^[A-Za-z0-9#_-]{1,40}$/, "Màu theo token của hệ thống.");
/** The block of results of a data source. Only the keys listed here leave the server (`publicConfig` copies exactly these). */
export const ResultSchema = z.looseObject({
  id: BlockId,
  type: z.literal("result"),
  source_id: BlockId,
  mode: z.enum(RESULT_MODES).default("repeat"),
  display: z.enum(RESULT_DISPLAYS).default("list"),
  fields: z.array(z.strictObject({ key: SourceKey, label: z.string().max(100).optional(), hide_empty: z.boolean().optional() })).max(60).default([]),
  title_key: SourceKey.optional(),
  per_row: z.number().int().min(1).max(3).optional(),
  select: z.boolean().optional(),
  detail_keys: z.array(SourceKey).max(60).optional(),
  idle_text: z.string().max(300).optional(),
  empty_text: z.string().max(300).optional(),
  variants: z.strictObject({ key: SourceKey, items: z.array(z.strictObject({ value: z.string().max(200), bg: Colour.optional(), border: Colour.optional(), color: Colour.optional() })).max(30) }).optional(),
  show_if: FilterSchema.optional(),
});
const RESULT_PUBLIC_KEYS = ["id", "type", "source_id", "mode", "display", "fields", "title_key", "per_row", "select", "detail_keys", "idle_text", "empty_text", "variants", "show_if"] as const;

const PlainBlock = z.looseObject({ id: BlockId, type: z.enum(["heading", "text", "image", "divider", "page_break"]) });
const PlainColumnBlock = z.looseObject({ id: BlockId, type: z.enum(["heading", "text", "image", "divider"]) });
const NOT_IN_COLUMN: Record<string, string> = { row: "Không đặt hàng trong một cột (hàng không lồng nhau).", group: "Không đặt nhóm trong một cột.", page_break: "Không đặt ngắt trang trong một cột." };
/** A block inside a column of a row: a question or a plain block; a row, a group and a page break are refused with a sentence that says why. */
const ColumnChild = z.discriminatedUnion("type", [QuestionSchema, PlainColumnBlock, ResultSchema], {
  error: (iss) => {
    const t = (iss.input as { type?: unknown } | null)?.type;
    return typeof t === "string" && NOT_IN_COLUMN[t] ? NOT_IN_COLUMN[t] : "Khối trong cột chưa hợp lệ.";
  },
});
/** A row of 2 or 3 columns, each holding a list of blocks. An empty column and a row of one column are refused: the editor folds them away before saving. */
const RowSchema = z
  .looseObject({
    id: BlockId,
    type: z.literal("row"),
    columns: z.array(z.looseObject({ id: BlockId, blocks: z.array(ColumnChild).min(1, "Cột không được để trống.").max(100) })).min(2, "Hàng cần 2 hoặc 3 cột.").max(3, "Hàng tối đa 3 cột."),
    ratio: z.enum(ROW_RATIOS, { error: 'Tỉ lệ cột chỉ nhận "1-1", "1-2" hoặc "2-1".' }).optional(),
  })
  .superRefine((r, ctx) => {
    if (r.ratio !== undefined && r.columns.length !== 2) ctx.addIssue({ code: "custom", path: ["ratio"], message: "Tỉ lệ cột chỉ dùng cho hàng hai cột." });
  });
/** A group holds questions, plain blocks and rows. Each list is read by its `type`, so a mistake inside a block is reported at the field, not as "Invalid input" on the block. */
const GroupSchema = z.looseObject({ id: BlockId, type: z.literal("group"), title: z.string().max(300).optional(), show_if: FilterSchema.optional(), blocks: z.array(z.discriminatedUnion("type", [QuestionSchema, PlainBlock, RowSchema, ResultSchema])).max(300) });
const BlockSchema = z.discriminatedUnion("type", [QuestionSchema, PlainBlock, RowSchema, GroupSchema, ResultSchema]) as unknown as z.ZodType<Block>;

/**
 * The ONE place that knows which blocks hold other blocks (design module7 7S-1): the lists of children of a block in reading order.
 * A group has one list; a row has one per column, the left column first. Flatten, visibility, the public copy, JSON and the option remap all walk the tree through this and `mapChildLists`.
 */
export function childLists(b: Block): Block[][] {
  if (b.type === "group") return [(b as { blocks: Block[] }).blocks];
  if (b.type === "row") return (b as { columns: RowColumn[] }).columns.map((c) => c.blocks);
  return [];
}
/** A copy of the block with every list of children replaced by `fn(list)`. A block without children comes back as it is. */
export function mapChildLists(b: Block, fn: (list: Block[]) => Block[]): Block {
  if (b.type === "group") return { ...b, blocks: fn((b as { blocks: Block[] }).blocks) } as Block;
  if (b.type === "row") return { ...b, columns: (b as { columns: RowColumn[] }).columns.map((c) => ({ ...c, blocks: fn(c.blocks) })) } as Block;
  return b;
}

/** Source ids are unique; inside a source the keys of fields are unique. */
function sourceIdIssues(sources: Source[], ctx: z.RefinementCtx): void {
  const ids = new Set<string>();
  sources.forEach((s, i) => {
    if (ids.has(s.id)) ctx.addIssue({ code: "custom", path: ["sources", i, "id"], message: `Mã nguồn "${s.id}" bị trùng.` });
    ids.add(s.id);
    if (s.kind === "external") {
      const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path: ["sources", i, ...path], message });
      for (const m of templateProblems(s)) bad(["url"], m);
      const names = new Set<string>();
      s.params.forEach((p, j) => {
        if (!PARAM_NAME.test(p.name)) bad(["params", j, "name"], "Tên tham số gồm chữ thường, số và _, bắt đầu bằng chữ.");
        if (names.has(p.name)) bad(["params", j, "name"], "Tên tham số \"" + p.name + "\" bị trùng.");
        names.add(p.name);
      });
      if (s.list_path !== "" && !PATH_PATH.test(s.list_path)) bad(["list_path"], "Đường dẫn tới danh sách kết quả không hợp lệ (dạng data.items).");
      if (s.id_path !== undefined && !PATH_PATH.test(s.id_path)) bad(["id_path"], "Đường dẫn tới trường mã không hợp lệ.");
      s.fields.forEach((fl, j) => {
        if (!PATH_PATH.test(fl.path)) bad(["fields", j, "path"], "Đường dẫn của trường không hợp lệ (dạng khach_hang.ten).");
      });
    }
    const keys = new Set<string>();
    s.fields.forEach((fl, j) => {
      if (keys.has(fl.key)) ctx.addIssue({ code: "custom", path: ["sources", i, "fields", j, "key"], message: `Khoá trường "${fl.key}" bị trùng trong nguồn.` });
      keys.add(fl.key);
    });
  });
}

/** Column ids must be unique and not equal a block id (the editor addresses a column by its id). Paths point at the column. */
function columnIdIssues(blocks: Block[], ctx: z.RefinementCtx): void {
  const blockIds = new Set<string>();
  const cols = new Map<string, string>();
  const rowsAt: { row: Block; path: (string | number)[] }[] = [];
  const walk = (list: Block[], path: (string | number)[]) =>
    list.forEach((b, i) => {
      blockIds.add(b.id);
      const here = [...path, i];
      if (b.type === "row") rowsAt.push({ row: b, path: here });
      else if (b.type === "group") walk((b as { blocks: Block[] }).blocks, [...here, "blocks"]);
    });
  walk(blocks, ["blocks"]);
  for (const { row, path } of rowsAt) {
    (row as { columns: RowColumn[] }).columns.forEach((c, j) => {
      const at = [...path, "columns", j, "id"];
      if (cols.has(c.id) || blockIds.has(c.id)) ctx.addIssue({ code: "custom", path: at, message: `Mã cột "${c.id}" bị trùng.` });
      cols.set(c.id, c.id);
    });
  }
}

/** Quiz mode (design module7 6.3). Only for a form with people logged in. */
export const QuizSchema = z.looseObject({
  enabled: z.boolean().default(false),
  scale: z.enum(["100", "raw"]).default("raw"),
  /** Pass mark: points (on the shown scale) or percent. No pass mark: the result stays empty. */
  pass: z.looseObject({ type: z.enum(["points", "percent"]), value: z.number().min(0) }).nullable().optional(),
  max_attempts: z.number().int().min(1).max(20).default(1),
  /** What the person sees: nothing, the score and pass/fail, or also the right answers once the form is closed. */
  show: z.enum(["none", "score", "score_answers"]).default("none"),
});
export type Quiz = z.infer<typeof QuizSchema>;

// ---------------------------------------------------------------------------------------------
// data sources (design module7 2.5-2.8, 7S-2). The ONE schema of a source; what leaves the server is made by `publicConfig`.
// ---------------------------------------------------------------------------------------------

export const SOURCE_KINDS = ["datahub", "internal", "external"] as const;
export const SOURCE_RUNS = ["auto", "button"] as const;
export const SOURCE_LIMIT_MAX = 500;
/** Operators a question may drive (design module7 2.5): the filter DSL of Module 0 without the ones that need no value or two values (a range is two questions: `gte` and `lte`). */
export const PARAM_OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "in", "nin", "contains", "starts_with"] as const;
const Label100 = z.string().normalize("NFC").trim().max(100);
const SourceBase = {
  id: BlockId,
  name: z.string().normalize("NFC").trim().min(1, "Nguồn cần có tên.").max(100),
  limit: z.number().int().min(1).max(SOURCE_LIMIT_MAX).default(50),
  run: z.enum(SOURCE_RUNS).default("auto"),
};
const DatahubSourceSchema = z.strictObject({
  ...SourceBase,
  kind: z.literal("datahub"),
  /** The table of the OWNER of the form (checked on save, publish and every run). `null`: not chosen yet, or dropped on import ("Chọn lại bảng"). */
  table_id: z.uuid().nullable().default(null),
  /** Conditions the owner fixes; the person filling the form never sees or changes them. Filter DSL on column keys. */
  fixed: FilterSchema.optional(),
  params: z.array(z.strictObject({ question_id: BlockId, column_id: z.string().max(100), op: z.enum(PARAM_OPS), required: z.boolean().optional() })).max(10).default([]),
  sort: z.array(z.strictObject({ column_id: z.string().max(100), dir: z.enum(["asc", "desc"]) })).max(3).default([]),
  fields: z.array(z.strictObject({ key: SourceKey, label: Label100.default(""), column_id: z.string().max(100) })).max(60).default([]),
});
const InternalParam = z
  .strictObject({ name: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), question_id: BlockId.optional(), value: z.union([z.string().max(300), z.number(), z.boolean()]).optional(), required: z.boolean().optional() })
  .refine((p) => (p.question_id !== undefined) !== (p.value !== undefined), { message: "Mỗi tham số lấy từ một câu hỏi hoặc từ một giá trị cố định." });
const InternalSourceSchema = z.strictObject({
  ...SourceBase,
  kind: z.literal("internal"),
  /** A query of the list in `internal-apis.ts` (design module7 2.5: queries only, never a command). */
  operation: z.string().max(80),
  params: z.array(InternalParam).max(10).default([]),
  fields: z.array(z.strictObject({ key: SourceKey, label: Label100.default(""), path: z.string().max(60) })).max(30).default([]),
});
/**
 * An API outside (design module7 2.5, 7S-4): an https address, the parameters of the URL and the body as TEMPLATES where `{name}` is a parameter (an answer, or a fixed value).
 * An answer only reaches a value of the URL query, a value inside the JSON body or one segment of the path; never the domain, a header, a name. The key of the API is not here:
 * `credential_id` points at a key kept (encrypted) in `form_source_credentials`, set on the web only.
 */
const ExternalSourceSchema = z.strictObject({
  ...SourceBase,
  kind: z.literal("external"),
  url: z.string().trim().min(1).max(500),
  method: z.enum(["GET", "POST"]).default("GET"),
  query: z.array(z.strictObject({ name: z.string().max(60), value: z.string().max(300) })).max(20).default([]),
  headers: z.array(z.strictObject({ name: z.string().max(60), value: z.string().max(300) })).max(10).default([]),
  body: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]).optional(),
  /** Where the list of results is in the JSON (`data.items`); empty = the JSON itself is the list. */
  list_path: z.string().max(200).default(""),
  /** The field that identifies a result. Without it a locked question cannot be checked by the server. */
  id_path: z.string().max(200).optional(),
  fields: z.array(z.strictObject({ key: SourceKey, label: Label100.default(""), path: z.string().max(200), type: z.enum(FIELD_TYPES).default("text") })).max(60).default([]),
  params: z.array(InternalParam).max(10).default([]),
  credential_id: z.uuid().optional(),
});
export const SourceSchema = z.discriminatedUnion("kind", [DatahubSourceSchema, InternalSourceSchema, ExternalSourceSchema]);
export type Source = z.infer<typeof SourceSchema>;
export type DatahubSource = z.infer<typeof DatahubSourceSchema>;
export type InternalSource = z.infer<typeof InternalSourceSchema>;
export type ExternalSource = z.infer<typeof ExternalSourceSchema>;

export const FormConfigSchema = z
  .looseObject({
  schema: z.literal(FORM_SCHEMA).default(FORM_SCHEMA),
  title: z.string().max(200).default(""),
  description: z.string().max(5000).default(""),
  appearance: z.looseObject({}).default({}),
  quiz: QuizSchema.optional(),
  /** Game only: `{ theme, music: { lobby, question, podium } }` (see `gameSettingsOf`). */
  game: z.looseObject({}).optional(),
  blocks: z.array(BlockSchema).max(500).default([]),
  /** Data sources of the form (7S-2), at most 10. Only the OWNER may change this list (`form/sources.ts` `assertSourcesUntouched`). */
  sources: z.array(SourceSchema).max(10).optional(),
  })
  .superRefine((cfg, ctx) => {
    columnIdIssues(cfg.blocks, ctx);
    sourceIdIssues(cfg.sources ?? [], ctx);
  });
export type FormConfig = z.infer<typeof FormConfigSchema>;

export const emptyConfig = (title = ""): FormConfig => FormConfigSchema.parse({ title });

/**
 * Every block in reading order with its position and the block that holds it (a group or a row). A group or a row comes before its children;
 * the columns of a row are read left to right, each from top to bottom: that order is the order of the response, the summary, the outline and "an earlier question".
 */
export interface Flat {
  block: Block;
  pos: number;
  parent: Flat | null;
}
export function flatten(blocks: Block[]): Flat[] {
  const out: Flat[] = [];
  const walk = (list: Block[], parent: Flat | null) => {
    for (const b of list) {
      const f: Flat = { block: b, pos: out.length, parent };
      out.push(f);
      for (const kids of childLists(b)) walk(kids, f);
    }
  };
  walk(blocks, null);
  return out;
}
/** The nearest group above a block (a row is skipped: it has no title or condition of its own). */
export function groupOf(f: Flat): Flat | null {
  for (let p = f.parent; p; p = p.parent) if (p.block.type === "group") return p;
  return null;
}
export const questionsOf = (cfg: FormConfig): Question[] => flatten(cfg.blocks).filter((f) => f.block.type === "question").map((f) => f.block as Question);

/**
 * Ids of the questions a condition may hide (design module7 2.4): their own `show_if` or their group's, or an option of an earlier question
 * that reveals them or their group. A hidden field (`hidden: true`) is never conditional: it is always written. One rule for the publish check
 * (a required column behind a condition) and the response summary (who was asked a checkbox).
 */
export function conditionalIds(cfg: FormConfig): Set<string> {
  const flat = flatten(cfg.blocks);
  const revealed = new Set(flat.flatMap((x) => (x.block.type === "question" ? Object.values((x.block as Question).reveal ?? {}).flat() : [])));
  const out = new Set<string>();
  for (const f of flat) {
    if (f.block.type !== "question" || (f.block as Question).hidden) continue;
    for (let g: Flat | null = f; g; g = g.parent) {
      if ((g.block as { show_if?: unknown }).show_if || revealed.has(g.block.id)) {
        out.add(f.block.id);
        break;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// conditions (design module7 2.4)
// ---------------------------------------------------------------------------------------------

const SUPPORTED_OPS = new Set(["eq", "neq", "gt", "gte", "lt", "lte", "in", "nin", "contains", "starts_with", "is_empty", "is_not_empty", "between"]);

export function isEmptyAnswer(v: unknown): boolean {
  return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

const num = (v: unknown): number | null => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  const x = num(a);
  const y = num(b);
  if (x !== null && y !== null && typeof a !== "boolean" && typeof b !== "boolean") return x === y;
  return String(a).toLowerCase() === String(b).toLowerCase();
};
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : isEmptyAnswer(v) ? [] : [v]);

function compare(have: unknown, want: unknown): number | null {
  const x = num(have);
  const y = num(want);
  if (x !== null && y !== null) return x - y;
  if (typeof have === "string" && typeof want === "string") return have < want ? -1 : have > want ? 1 : 0;
  return null;
}

/** Evaluates a filter node on the answers (question id -> value). Unsupported operators are rejected when the form is published, so they never get here. */
export function evalCondition(node: FilterNode, answers: Record<string, unknown>): boolean {
  if ("and" in node) return node.and.every((n) => evalCondition(n, answers));
  if ("or" in node) return node.or.some((n) => evalCondition(n, answers));
  const have = answers[node.field];
  const want = node.value;
  switch (node.op) {
    case "is_empty":
      return isEmptyAnswer(have);
    case "is_not_empty":
      return !isEmptyAnswer(have);
    case "eq":
      return Array.isArray(have) ? have.some((h) => same(h, want)) : !isEmptyAnswer(have) && same(have, want);
    case "neq":
      return Array.isArray(have) ? !have.some((h) => same(h, want)) : isEmptyAnswer(have) || !same(have, want);
    case "in":
      return asList(have).some((h) => asList(want).some((w) => same(h, w)));
    case "nin":
      return !asList(have).some((h) => asList(want).some((w) => same(h, w)));
    case "contains":
      return Array.isArray(have) ? have.some((h) => same(h, want)) : typeof have === "string" && typeof want === "string" && have.toLowerCase().includes(want.toLowerCase());
    case "starts_with":
      return typeof have === "string" && typeof want === "string" && have.toLowerCase().startsWith(want.toLowerCase());
    case "gt":
      return (compare(have, want) ?? NaN) > 0;
    case "gte":
      return (compare(have, want) ?? NaN) >= 0;
    case "lt":
      return (compare(have, want) ?? NaN) < 0;
    case "lte":
      return (compare(have, want) ?? NaN) <= 0;
    case "between": {
      const [a, b] = asList(want);
      return (compare(have, a) ?? NaN) >= 0 && (compare(have, b) ?? NaN) <= 0;
    }
    default:
      return false;
  }
}

/** The questions a node reads (`field`), or the operators it uses that a form does not support. */
export function conditionRefs(node: FilterNode, fields: string[] = [], badOps: string[] = []): { fields: string[]; badOps: string[] } {
  if ("and" in node) node.and.forEach((n) => conditionRefs(n, fields, badOps));
  else if ("or" in node) node.or.forEach((n) => conditionRefs(n, fields, badOps));
  else {
    fields.push(node.field);
    if (!SUPPORTED_OPS.has(node.op)) badOps.push(node.op);
  }
  return { fields, badOps };
}

// ---------------------------------------------------------------------------------------------
// option ids (design module7 2.4: conditions, "when chosen, show", answers and submitted values hold the option ID, never the name)
// ---------------------------------------------------------------------------------------------

/** The id of the option a value (an id, or a name as the link or an old form wrote it) stands for; null when the question has no such option. */
export function optionIdOf(q: Question, v: unknown): string | null {
  const s = String(v ?? "").trim();
  const o = (q.options ?? []).find((x) => x.id === s) ?? (q.options ?? []).find((x) => x.label.trim().toLowerCase() === s.toLowerCase());
  return o?.id ?? null;
}
/** A submitted value of a select question as option ids. Values that match nothing stay as they are (the column refuses them later). */
export function canonValue(q: Question, v: unknown): unknown {
  if (!isSelect(q.input) || isEmptyAnswer(v)) return v;
  const one = (x: unknown) => optionIdOf(q, x) ?? x;
  return Array.isArray(v) ? v.map(one) : one(v);
}
/** What a stored value of a select question shows as: the option names (an id nobody knows stays as it is). */
export function labelValue(q: Question, v: unknown): unknown {
  if (!isSelect(q.input) || isEmptyAnswer(v)) return v;
  const one = (x: unknown) => (q.options ?? []).find((o) => o.id === x)?.label ?? x;
  return Array.isArray(v) ? v.map(one) : one(v);
}
/** The leaves (`field op value`) of a condition. */
export function conditionLeaves(node: FilterNode, out: { field: string; op: string; value?: unknown }[] = []): { field: string; op: string; value?: unknown }[] {
  if ("and" in node) node.and.forEach((n) => conditionLeaves(n, out));
  else if ("or" in node) node.or.forEach((n) => conditionLeaves(n, out));
  else out.push(node as { field: string; op: string; value?: unknown });
  return out;
}
/** The same condition with the values of select questions turned into option ids (a value that is no option stays, and just never matches). */
function canonCondition(node: FilterNode, byId: Map<string, Question>): FilterNode {
  if ("and" in node) return { and: node.and.map((n) => canonCondition(n, byId)) } as FilterNode;
  if ("or" in node) return { or: node.or.map((n) => canonCondition(n, byId)) } as FilterNode;
  const q = byId.get(node.field);
  if (!q || !isSelect(q.input) || !("value" in node)) return node;
  const v = (node as { value?: unknown }).value;
  return { ...node, value: Array.isArray(v) ? v.map((x) => optionIdOf(q, x) ?? x) : (optionIdOf(q, v) ?? v) } as FilterNode;
}

/**
 * After the options of a question took the ids of a column (create, link, import), every reference to its options follows them (matched by label):
 * the "when chosen, show" keys, the right answer, and the conditions of any block that reads this question.
 */
export function remapOptionRefs(cfg: FormConfig, qid: string, oldOptions: { id?: string; label: string }[], newOptions: { id?: string; label: string }[]): FormConfig {
  const map = new Map<string, string>();
  for (const o of oldOptions) {
    const now = newOptions.find((n) => n.label.trim().toLowerCase() === o.label.trim().toLowerCase())?.id;
    if (!now) continue;
    if (o.id) map.set(o.id, now);
    map.set(o.label.trim().toLowerCase(), now); // a value written as a name (older forms, the JSON of a hand)
  }
  const one = (v: string) => map.get(v) ?? map.get(v.trim().toLowerCase()) ?? v;
  const m = (v: unknown): unknown => (Array.isArray(v) ? v.map(m) : typeof v === "string" ? one(v) : v);
  const cond = (n: FilterNode): FilterNode => {
    if ("and" in n) return { and: n.and.map(cond) } as FilterNode;
    if ("or" in n) return { or: n.or.map(cond) } as FilterNode;
    return n.field === qid && "value" in n ? ({ ...n, value: m((n as { value?: unknown }).value) } as FilterNode) : n;
  };
  const walk = (list: Block[]): Block[] =>
    list.map((b) => {
      const copy: Record<string, unknown> = { ...b };
      const own = (b as { show_if?: FilterNode }).show_if;
      if (own) copy.show_if = cond(own);
      if (b.type === "question" && b.id === qid) {
        const q = b as Question;
        if (q.reveal) copy.reveal = Object.fromEntries(Object.entries(q.reveal).map(([k, t]) => [one(k), t]));
        if (q.answer !== undefined && q.answer !== null) copy.answer = m(q.answer);
      }
      return mapChildLists(copy as Block, walk);
    });
  return { ...cfg, blocks: walk(cfg.blocks) };
}

/**
 * Which blocks the answers show (design module7 2.4). The server decides: a hidden question loses its value and is not required.
 * A block is shown when its group is shown, its own `show_if` holds, and (if some option of an earlier question reveals it) one of those options is chosen.
 * A hidden answer counts as empty for the blocks after it. Hidden FIELDS (`hidden: true`) are never subject to this: they are always kept.
 */
export function visibleBlocks(cfg: FormConfig, rawGiven: Record<string, unknown>): { visible: Set<string>; answers: Record<string, unknown> } {
  const flat = flatten(cfg.blocks);
  const byId = new Map(questionsOf(cfg).map((q) => [q.id, q] as const));
  const given: Record<string, unknown> = { ...rawGiven };
  for (const [id, q] of byId) if (id in given) given[id] = canonValue(q, given[id]);
  const revealers = new Map<string, { q: string; opt: string }[]>();
  for (const f of flat) {
    const q = f.block;
    if (q.type !== "question") continue;
    for (const [key, targets] of Object.entries((q as Question).reveal ?? {})) {
      const opt = optionIdOf(q as Question, key) ?? key;
      for (const t of targets) revealers.set(t, [...(revealers.get(t) ?? []), { q: q.id, opt }]);
    }
  }
  const visible = new Set<string>();
  const answers: Record<string, unknown> = {};
  const shown = new Map<string, boolean>();
  for (const f of flat) {
    const b = f.block;
    const own = (b as { show_if?: FilterNode }).show_if;
    let ok = !f.parent || shown.get(f.parent.block.id) === true;
    if (ok && own) ok = evalCondition(canonCondition(own, byId), answers);
    const rv = revealers.get(b.id);
    if (ok && rv) ok = rv.some((r) => asList(answers[r.q]).some((h) => same(h, r.opt)));
    if (b.type === "question" && (b as Question).hidden) ok = true;
    shown.set(b.id, ok);
    if (ok) visible.add(b.id);
    if (b.type === "question" && ok && !isEmptyAnswer(given[b.id])) answers[b.id] = given[b.id];
  }
  return { visible, answers };
}

// ---------------------------------------------------------------------------------------------
// what the person filling the form gets (design module7 3.3)
// ---------------------------------------------------------------------------------------------

/** Fields of a question that only the server may know. The public copy never holds a table id, a column key, an answer key or the settings of a data source. */
const SERVER_ONLY = ["column_id", "answer", "answers", "correct", "points", "explanation", "grading", "source", "scoring", "rubric", "partial", "match_accents", "fill_self"] as const;

/**
 * The fields of each source that something on the form uses: a result block (its fields, title, detail and variant keys), a choice question (`options_from`) or an autofill
 * question. THE definition of "a field that leaves the server": the public copy, what a run returns and the exposure box of a public form all read it (design module7 7S-2).
 */
export function usedSourceKeys(cfg: FormConfig): Map<string, Set<string>> {
  const used = new Map<string, Set<string>>();
  const add = (sourceId: string, ...keys: (string | undefined)[]) => {
    const set = used.get(sourceId) ?? new Set<string>();
    for (const k of keys) if (k) set.add(k);
    used.set(sourceId, set);
  };
  for (const { block } of flatten(cfg.blocks)) {
    if (block.type === "result") {
      const r = block as ResultBlock;
      add(r.source_id, ...(r.fields ?? []).map((x) => x.key), r.title_key, ...(r.detail_keys ?? []), r.variants?.key);
    } else if (block.type === "question") {
      const q = block as Question;
      if (q.options_from) add(q.options_from.source_id, q.options_from.key);
      if (q.autofill) add(q.autofill.source_id, q.autofill.key);
    }
  }
  return used;
}

/** What a source of the public copy says about itself: the name, how it runs, which questions drive it and the labels of the fields that are used. No table, column, condition, operation or unused field. */
function publicSource(s: Source, keys: Set<string>) {
  const params =
    s.kind === "datahub"
      ? s.params.map((p) => ({ question_id: p.question_id, required: p.required === true }))
      : s.params.flatMap((p) => (p.question_id ? [{ question_id: p.question_id, required: p.required === true }] : []));
  return {
    id: s.id,
    name: s.name,
    run: s.run,
    limit: s.limit,
    params,
    fields: s.fields.filter((x) => keys.has(x.key)).map((x) => ({ key: x.key, label: x.label })),
  };
}

export function publicConfig(cfg: FormConfig, disabled: Set<string>): Record<string, unknown> {
  const clean = (list: Block[]): Block[] =>
    list
      .filter((b) => !(b.type === "question" && disabled.has(b.id)))
      .flatMap((b): Block[] => {
        if (b.type === "group") return [mapChildLists(b, clean)];
        if (b.type === "row") {
          // switching questions off may empty a column: the empty columns go, a row of one column becomes plain blocks
          const row = b as { columns: RowColumn[]; ratio?: RowRatio };
          const cols = row.columns.map((c) => ({ ...c, blocks: clean(c.blocks) })).filter((c) => c.blocks.length > 0);
          if (cols.length <= 1) return cols[0]?.blocks ?? [];
          const { ratio: _ratio, ...rest } = b as Record<string, unknown>;
          return [{ ...rest, columns: cols, ...(cols.length === 2 && row.columns.length === 2 && row.ratio ? { ratio: row.ratio } : {}) } as unknown as Block];
        }
        if (b.type === "result") return [Object.fromEntries(RESULT_PUBLIC_KEYS.filter((k) => k in b).map((k) => [k, (b as Record<string, unknown>)[k]])) as unknown as Block];
        if (b.type !== "question") return [b];
        const copy: Record<string, unknown> = { ...b };
        for (const k of SERVER_ONLY) delete copy[k];
        return [copy as Block];
      });
  const { quiz: _quiz, sources: _sources, ...rest } = cfg as FormConfig & { quiz?: unknown };
  const used = usedSourceKeys(cfg);
  const sources = (cfg.sources ?? []).filter((s) => used.has(s.id)).map((s) => publicSource(s, used.get(s.id)!));
  return { ...rest, blocks: clean(cfg.blocks), ...(sources.length ? { sources } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Game (Module 14): a form with `kind = 'game'`. The ONE place the rules of a game are checked (design module14 4).
// ---------------------------------------------------------------------------------------------

export const GAME_DEFAULTS = { time_limit: 20, points_mode: 1000 } as const;
export const GAME_LIMITS = { questions: 100, label: 120, option: 75, accepted: 20, options_min: 2, options_max: 6, accepted_max: 4, time_min: 5, time_max: 240, time_min_typed: 20 } as const;
export const GAME_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const GAME_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const GAME_AUDIO_MAX_BYTES = 10 * 1024 * 1024;
/** MP3, M4A, OGG: the types a browser reports for them (M4A shows as either `audio/mp4` or `audio/x-m4a`). */
export const GAME_AUDIO_TYPES = ["audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/ogg"] as const;
/** Ready-made looks (design module14, "nhạc và theme"): the ids the screens know. The first is the default. */
export const GAME_THEMES = ["soe", "ocean", "forest", "sunset", "night", "red", "tet"] as const;
export type GameTheme = (typeof GAME_THEMES)[number];
export const GAME_MUSIC_SLOTS = ["lobby", "question", "podium"] as const;
export type GameMusicSlot = (typeof GAME_MUSIC_SLOTS)[number];
const AUDIO_EXT = /\.(mp3|m4a|ogg|oga|opus|aac|wav)$/i;

/** One music slot: an uploaded file, a direct link to an audio file, or a YouTube video. */
export type GameMusic = { kind: "file"; file_id: string } | { kind: "url"; url: string } | { kind: "youtube"; video_id: string; start?: number };
/** Who may play (design module14 14.1): `internal` = a signed-in account of SoE Hub (guests too), `public` = anybody with the PIN. */
export const GAME_ACCESS = ["internal", "public"] as const;
export type GameAccess = (typeof GAME_ACCESS)[number];
/** What a public game may ask at the door, besides the nickname (always asked): the fixed fields and up to three the owner names. */
export const GAME_FIELD_KEYS = ["full_name", "email", "phone", "company", "extra1", "extra2", "extra3"] as const;
export type GameFieldKey = (typeof GAME_FIELD_KEYS)[number];
export const GAME_FIELD_LABELS: Record<Exclude<GameFieldKey, "extra1" | "extra2" | "extra3">, string> = { full_name: "Họ tên", email: "Email", phone: "Số điện thoại", company: "Công ty" };
export const GAME_FIELD_VALUE_MAX = 200;
export const GAME_EXTRA_LABEL_MAX = 40;
export interface GameField {
  key: GameFieldKey;
  /** The name of the box: fixed for the four standard fields, chosen by the owner for `extra1-3`. */
  label: string;
  required: boolean;
}
/** Names the result tables already use as a column (Tổng kết and Chi tiết): a box of the owner may not take one, or its answers would land in that column. */
const RESERVED_FIELD_LABELS = ["người chơi", "biệt danh", "điểm", "hạng", "số câu đúng", "số câu", "phòng", "ngày chơi", "khoá game", "tổng kết", "câu số", "câu hỏi", "loại câu", "đáp án đã chọn", "đúng/sai", "thời gian trả lời (giây)"];
export interface GameSettings {
  theme: GameTheme;
  music: Record<GameMusicSlot, GameMusic | null>;
  access: GameAccess;
  /** In the order the owner dragged them; empty for an internal game. */
  fields: GameField[];
}

/** The 11-character id of a YouTube video from the link forms people paste (watch, youtu.be, shorts, embed, live, music.youtube.com); null for anything else. */
export function parseYoutubeId(raw: string): { video_id: string; start?: number } | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
  const ID = /^[A-Za-z0-9_-]{11}$/;
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.split("/")[1] ?? null;
  else if (host === "youtube.com" || host === "music.youtube.com" || host === "youtube-nocookie.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts[0] === "watch") id = u.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(parts[0] ?? "")) id = parts[1] ?? null;
  } else return null;
  if (!id || !ID.test(id)) return null;
  const t = u.searchParams.get("t") ?? u.searchParams.get("start");
  const start = t && /^\d{1,5}$/.test(t) ? Number(t) : t && /^(\d+h)?(\d+m)?(\d+s)?$/.test(t) && t !== "" ? Number(/(\d+)h/.exec(t)?.[1] ?? 0) * 3600 + Number(/(\d+)m/.exec(t)?.[1] ?? 0) * 60 + Number(/(\d+)s/.exec(t)?.[1] ?? 0) : undefined;
  return start && start > 0 && start <= 43200 ? { video_id: id, start } : { video_id: id };
}

/**
 * One music slot of a config, checked and made canonical: a link to YouTube becomes a `youtube` slot with the video id taken out. Returns the slot
 * (null = empty) or a message. The ONE place the rules of a music slot live (publish checks it, the room snapshot uses it).
 */
export function normalizeMusic(raw: unknown): { ok: true; music: GameMusic | null } | { ok: false; message: string } {
  if (raw === undefined || raw === null) return { ok: true, music: null };
  const m = raw as { kind?: unknown; file_id?: unknown; url?: unknown; video_id?: unknown; start?: unknown };
  if (m.kind === "file") {
    return typeof m.file_id === "string" && /^[0-9a-f-]{36}$/i.test(m.file_id) ? { ok: true, music: { kind: "file", file_id: m.file_id } } : { ok: false, message: "tệp nhạc không hợp lệ." };
  }
  if (m.kind === "youtube") {
    if (typeof m.video_id !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(m.video_id)) return { ok: false, message: "link YouTube không hợp lệ." };
    const start = typeof m.start === "number" && Number.isInteger(m.start) && m.start > 0 && m.start <= 43200 ? m.start : undefined;
    return { ok: true, music: start ? { kind: "youtube", video_id: m.video_id, start } : { kind: "youtube", video_id: m.video_id } };
  }
  if (m.kind === "url") {
    if (typeof m.url !== "string" || m.url.length > 1000) return { ok: false, message: "link nhạc không hợp lệ." };
    const yt = parseYoutubeId(m.url);
    if (yt) return { ok: true, music: { kind: "youtube", ...yt } };
    let u: URL;
    try {
      u = new URL(m.url.trim());
    } catch {
      return { ok: false, message: "link nhạc không hợp lệ." };
    }
    if (u.protocol !== "https:") return { ok: false, message: "link nhạc phải bắt đầu bằng https." };
    if (!AUDIO_EXT.test(u.pathname)) return { ok: false, message: "link nhạc phải là tệp MP3, M4A, OGG hoặc link YouTube." };
    return { ok: true, music: { kind: "url", url: u.toString() } };
  }
  return { ok: false, message: "nguồn nhạc không hợp lệ." };
}

/** The theme and the music of a game config, canonical (an unknown theme or a bad slot reads as the default or empty; `checkGame` reports them at publish). */
export function gameSettingsOf(cfg: FormConfig): GameSettings {
  const g = (cfg as { game?: { theme?: unknown; music?: Record<string, unknown>; access?: unknown; fields?: unknown } }).game;
  const theme = (GAME_THEMES as readonly string[]).includes(g?.theme as string) ? (g!.theme as GameTheme) : "soe";
  const music = { lobby: null, question: null, podium: null } as GameSettings["music"];
  for (const s of GAME_MUSIC_SLOTS) {
    const n = normalizeMusic(g?.music?.[s]);
    music[s] = n.ok ? n.music : null;
  }
  const access: GameAccess = g?.access === "public" ? "public" : "internal";
  return { theme, music, access, fields: access === "public" ? gameFieldsOf(g?.fields).fields : [] };
}

/** The boxes of the door of a public game, canonical (a wrong entry is dropped here; `checkGame` reports it at publish). */
export function gameFieldsOf(raw: unknown): { fields: GameField[]; problems: string[] } {
  const fields: GameField[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  const names = new Set<string>();
  if (raw === undefined || raw === null) return { fields, problems };
  if (!Array.isArray(raw)) return { fields, problems: ["danh sách ô thông tin không hợp lệ."] };
  for (const x of raw) {
    const f = (x ?? {}) as { key?: unknown; label?: unknown; required?: unknown };
    const key = f.key as GameFieldKey;
    if (!(GAME_FIELD_KEYS as readonly string[]).includes(key as string) || seen.has(key)) {
      problems.push("ô thông tin không hợp lệ hoặc bị trùng.");
      continue;
    }
    seen.add(key);
    const extra = key.startsWith("extra");
    const label = extra ? (typeof f.label === "string" ? f.label.replace(/\s+/g, " ").trim() : "") : GAME_FIELD_LABELS[key as keyof typeof GAME_FIELD_LABELS];
    if (extra) {
      const lower = label.toLowerCase();
      if (!label || label.length > GAME_EXTRA_LABEL_MAX) problems.push(`tên ô tự đặt gồm 1-${GAME_EXTRA_LABEL_MAX} ký tự.`);
      else if (RESERVED_FIELD_LABELS.includes(lower) || Object.values(GAME_FIELD_LABELS).some((l) => l.toLowerCase() === lower) || names.has(lower)) problems.push(`tên ô "${label}" trùng một cột có sẵn của bảng kết quả hoặc một ô khác.`);
      names.add(lower);
    }
    fields.push({ key, label, required: f.required === true });
  }
  return { fields, problems };
}

export interface GameIssue {
  code: string;
  message: string;
  block_id?: string;
}

/** The kind of a game question, as the screens name it. A poll has no right answer; a quiz or typed answer may have 0 points. */
export type GameKind = "quiz" | "multi" | "true_false" | "poll" | "type_answer";
export function gameKindOf(q: Question): GameKind {
  if (q.input === "text") return "type_answer";
  if (q.answer === undefined || q.answer === null) return "poll";
  if (q.input === "multi_select") return "multi";
  const labels = (q.options ?? []).map((o) => o.label.trim().toLowerCase());
  return labels.length === 2 && labels.includes("đúng") && labels.includes("sai") ? "true_false" : "quiz";
}

/** The questions of a game (the blocks that are questions, in reading order). A game config has no groups, so no flattening is needed. */
export const gameQuestions = (cfg: FormConfig): Question[] => cfg.blocks.filter((b): b is Question => b.type === "question");

/** Rules of a game config, run when it is published. Returns the issues (empty = fine). Image files are checked apart (they need the database): `checkGameFiles` in `modules/game/files.ts`. */
export function checkGame(cfg: FormConfig): GameIssue[] {
  const issues: GameIssue[] = [];
  const add = (code: string, message: string, block_id?: string) => issues.push({ code, message, block_id });
  const qs: Question[] = [];
  if (cfg.sources?.length) add("game_sources", "Game không dùng nguồn dữ liệu.");
  for (const b of cfg.blocks) {
    if (b.type === "result") add("game_result", "Game không dùng khối kết quả tra cứu.", b.id);
    if (b.type === "group" || b.type === "page_break" || b.type === "row") add("game_flat", "Game chỉ có các câu hỏi liền nhau, không dùng nhóm, hàng nhiều cột hay ngắt trang.", b.id);
    else if (b.type === "question") qs.push(b as Question);
  }
  if (qs.length === 0) add("game_empty", "Game chưa có câu hỏi nào.");
  if (qs.length > GAME_LIMITS.questions) add("game_too_many", `Game tối đa ${GAME_LIMITS.questions} câu.`);
  const seen = new Set<string>();
  for (const q of qs) {
    const bad = (code: string, message: string) => add(code, `Câu "${q.label || q.id}": ${message}`, q.id);
    if (seen.has(q.id)) bad("game_duplicate_id", "mã câu bị trùng.");
    seen.add(q.id);
    if (q.show_if || q.reveal) bad("game_condition", "game không dùng điều kiện hiện hay ẩn.");
    if (q.column_id) bad("game_column", "game không nối vào cột bảng.");
    if (q.options_from || q.autofill || q.param_only) bad("game_sources", "game không lấy dữ liệu từ nguồn.");
    if (!["single_select", "multi_select", "text"].includes(q.input)) {
      bad("game_input", "loại câu này chưa dùng được trong game.");
      continue;
    }
    if (!q.label.trim()) bad("game_label", "câu hỏi chưa có nội dung.");
    else if (q.label.length > GAME_LIMITS.label) bad("game_label", `câu hỏi tối đa ${GAME_LIMITS.label} ký tự.`);
    const typed = q.input === "text";
    const time = q.time_limit ?? GAME_DEFAULTS.time_limit;
    if (time < (typed ? GAME_LIMITS.time_min_typed : GAME_LIMITS.time_min) || time > GAME_LIMITS.time_max) bad("game_time", typed ? "thời gian từ 20 đến 240 giây." : "thời gian từ 5 đến 240 giây.");
    const points = q.points_mode ?? GAME_DEFAULTS.points_mode;
    const hasAnswer = q.answer !== undefined && q.answer !== null;
    if (typed) {
      const list = Array.isArray(q.answer) ? q.answer : [];
      if (list.length < 1 || list.length > GAME_LIMITS.accepted_max || !list.every((x) => typeof x === "string" && x.trim() !== "" && x.length <= GAME_LIMITS.accepted)) bad("game_answer", `cần 1 đến ${GAME_LIMITS.accepted_max} đáp án chấp nhận, mỗi đáp án tối đa ${GAME_LIMITS.accepted} ký tự.`);
      continue;
    }
    const opts = q.options ?? [];
    if (opts.length < GAME_LIMITS.options_min || opts.length > GAME_LIMITS.options_max) bad("game_options", `cần từ ${GAME_LIMITS.options_min} đến ${GAME_LIMITS.options_max} đáp án.`);
    const ids = new Set<string>();
    for (const o of opts) {
      if (!o.id) bad("game_option_id", "mỗi đáp án cần một mã.");
      else if (ids.has(o.id)) bad("game_option_id", "mã đáp án bị trùng.");
      else ids.add(o.id);
      if (o.label.length > GAME_LIMITS.option) bad("game_option_label", `đáp án tối đa ${GAME_LIMITS.option} ký tự.`);
    }
    if (hasAnswer) {
      const list = Array.isArray(q.answer) ? q.answer : [q.answer];
      const known = list.length > 0 && list.every((x) => typeof x === "string" && ids.has(x));
      if (q.input === "single_select" && (Array.isArray(q.answer) || !known)) bad("game_answer", "chọn một đáp án đúng trong các đáp án của câu.");
      else if (q.input === "multi_select" && !known) bad("game_answer", "chọn ít nhất một đáp án đúng trong các đáp án của câu.");
    } else if (points !== 0) bad("game_points", "câu có điểm phải có đáp án đúng. Câu bình chọn dùng mức 0 điểm.");
  }
  const g = (cfg as { game?: { theme?: unknown; music?: Record<string, unknown>; access?: unknown; fields?: unknown } }).game;
  if (g?.access !== undefined && !(GAME_ACCESS as readonly string[]).includes(g.access as string)) add("game_access", "Ai được chơi phải là Nội bộ hoặc Công khai.");
  if (g?.access === "public") for (const p of gameFieldsOf(g.fields).problems) add("game_fields", `Thông tin người chơi: ${p}`);
  if (g?.theme !== undefined && !(GAME_THEMES as readonly string[]).includes(g.theme as string)) add("game_theme", "Giao diện game không có trong danh sách.");
  const slotName: Record<GameMusicSlot, string> = { lobby: "Sảnh chờ", question: "Lúc trả lời câu hỏi", podium: "Bục vinh danh" };
  for (const s of GAME_MUSIC_SLOTS) {
    const n = normalizeMusic(g?.music?.[s]);
    if (!n.ok) add("game_music", `Nhạc "${slotName[s]}": ${n.message}`);
  }
  return issues;
}
