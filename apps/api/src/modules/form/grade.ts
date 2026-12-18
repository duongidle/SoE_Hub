import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, toActorRef, type Actor } from "@soe/shared";
import type { Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import type { HandlerCtx } from "../../core/types";
import { loadTableAccess } from "../datahub/access";
import { applyRowOps } from "../datahub/rows";
import { getRow, listRows } from "../datahub/rows-read";
import { ROW_EVENTS } from "../datahub/shared";
import { TableSchema } from "../datahub/table-schema";
import { assertColumnKey } from "../datahub/types";
import { userIdsOf } from "../datahub/user-values";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { conditionalIds, flatten, groupOf, labelValue, questionsOf, type FormConfig, type Quiz } from "./config";
import { avgScoreSql, isGraded, isManual, RESULT_LABEL, rubricPoints, scoreCells, summarize, totals, round, type ItemScore, type Result } from "./quiz";
import { Id, liveColumns, loadFormRow, ownerCtx, responseCount, stateOf, tableAlive, versionConfig, type FormRow } from "./shared";

type Raw = Record<string, unknown>;
type Ctx = HandlerCtx<Actor>;

/** The people who may grade a quiz: the owner and the ones the owner named (design module7 6.2). */
export const graderIds = (f: FormRow): string[] => [f.ownerId, ...(f.options.graders ?? [])];

interface ScoreRow {
  response_id: string;
  form_id: string;
  form_version: number;
  row_id: string | null;
  user_id: string | null;
  attempt_no: number;
  score: number;
  max_score: number;
  result: Result;
  floor_failed: boolean;
  details: ItemScore[];
  comment: string | null;
  graded_by: string | null;
  graded_at: string | Date | null;
  created_at: string | Date;
}

async function loadScore(db: Executor, responseId: string): Promise<ScoreRow> {
  const r = await db.execute(sql`/*scope:system*/ SELECT * FROM form_scores WHERE response_id = ${responseId}::uuid`);
  if (!r.rows[0]) throw new AppError("not_found", "Không tìm thấy bài làm.");
  return r.rows[0] as unknown as ScoreRow;
}

const iso = (d: string | Date | null) => (d ? new Date(d).toISOString() : null);

async function formOf(db: Executor, id: string): Promise<FormRow> {
  const f = await loadFormRow(db, sql`id = ${id}::uuid`);
  if (!f) throw new AppError("not_found", "Không tìm thấy form.");
  return f;
}

/** Closed means what people meet (the owner closed it, the dates, the response limit): then the right answers may show (design module7 6.3). */
async function isClosed(db: Executor, f: FormRow): Promise<boolean> {
  return stateOf(f, { now: new Date(), responses: await responseCount(db, f.id), tableAlive: f.tableId ? await tableAlive(db, f.tableId) : true }).state === "closed";
}

export interface QuizSubmitView {
  response_id: string;
  attempt: number;
  score: number;
  max: number;
  result: string | null;
  pending: boolean;
  items?: { question_id: string; points: number; max: number; correct: boolean | null; comment: string | null }[];
  correct_answers?: Record<string, unknown>;
  comment?: string | null;
}

/** What the person who took the quiz may see (design module7 6.3: nothing / score and pass-fail / also the right answers once the form is closed). */
export async function quizView(db: Executor, f: FormRow, responseId: string): Promise<QuizSubmitView | null> {
  const sc = await loadScore(db, responseId);
  const cfg = await versionConfig(db, f.id, sc.form_version);
  const quiz = cfg?.quiz;
  if (!cfg || !quiz?.enabled || quiz.show === "none") return null;
  const sum = summarize(quiz, { score: sc.score, max: sc.max_score, pending: sc.result === "pending", floorFailed: sc.floor_failed });
  const out: QuizSubmitView = { response_id: sc.response_id, attempt: sc.attempt_no, score: sum.score, max: sum.max, result: RESULT_LABEL[sc.result], pending: sc.result === "pending" };
  if (quiz.show === "score_answers" && (await isClosed(db, f))) {
    out.items = sc.details.map((i) => ({ question_id: i.question_id, points: round(i.points), max: i.max, correct: i.correct ?? null, comment: i.comment ?? null }));
    out.correct_answers = Object.fromEntries(questionsOf(cfg).filter((q) => isGraded(q) && q.answer !== undefined && q.answer !== null).map((q) => [q.id, labelValue(q, q.answer)]));
    out.comment = sc.comment;
  }
  return out;
}

/** A response waits for a grader: the owner and the people named are told (design module7 7). */
export async function notifyGraders(ctx: { db: Executor; actor: Actor | null }, f: FormRow, responseId: string, takerId: string): Promise<void> {
  const [u] = (await ctx.db.execute(sql`SELECT full_name FROM users WHERE /*scope:system*/ id = ${takerId}::uuid`)).rows as { full_name: string | null }[];
  await notify.send(ctx.db as never, {
    type: NOTIFICATION_TYPES.formGradePending,
    recipients: graderIds(f),
    actor: ctx.actor ? toActorRef(ctx.actor) : null,
    object: { type: "form_response", id: responseId },
    sourceEventId: stableId("form.grade.pending", responseId),
    render: () => ({ title: "Bài kiểm tra chờ chấm", body: `${u?.full_name ?? "Một người"} vừa nộp bài "${f.name}" và đang chờ chấm.`, link: `/form/cham-bai?response=${responseId}`, data: { form_id: f.id, response_id: responseId } }),
  });
}

async function nameOf(db: Executor, userId: string): Promise<string | null> {
  const [u] = (await db.execute(sql`SELECT full_name FROM users WHERE /*scope:system*/ id = ${userId}::uuid`)).rows as { full_name: string | null }[];
  return u?.full_name ?? null;
}

async function ownerAccess(ctx: { db: Executor }, f: FormRow) {
  if (!f.tableId) throw new AppError("conflict", "Form này chưa có bảng đích.", { reason: "no_table" });
  const acc = await loadTableAccess(ownerCtx(ctx, f) as never, f.tableId, "owner");
  return { acc, schema: await TableSchema.load(ctx.db, acc) };
}

async function assertGrader(ctx: Ctx, f: FormRow): Promise<void> {
  if (!graderIds(f).includes(ctx.actor.userId)) throw new AppError("forbidden", "Bạn không phải người chấm của form này.", { reason: "not_grader" });
}

const quizOfScore = async (db: Executor, sc: ScoreRow): Promise<{ cfg: FormConfig; quiz: Quiz }> => {
  const cfg = await versionConfig(db, sc.form_id, sc.form_version);
  if (!cfg?.quiz?.enabled) throw new AppError("conflict", "Form này không còn là bài kiểm tra.");
  return { cfg, quiz: cfg.quiz };
};

const CriteriaIn = z.record(z.string().max(60), z.number().min(0).max(100));
const ItemIn = z.object({ question_id: z.string().max(60), points: z.number().min(0).max(1000).optional(), criteria: CriteriaIn.optional(), comment: z.string().max(2000).optional() });
const GradeItemOut = z.object({ question_id: z.string(), label: z.string(), input: z.string(), manual: z.boolean(), graded: z.boolean(), max: z.number(), points: z.number(), answer: z.unknown(), expected: z.unknown(), correct: z.boolean().nullable(), comment: z.string().nullable(), criteria: z.record(z.string(), z.number()).nullable(), rubric: z.array(z.unknown()).nullable() });
const LinkOut = { owner: z.boolean(), table_id: Id.nullable(), datahub_id: Id.nullable() };
const ListItemOut = z.object({ ...LinkOut, response_id: Id, form_id: Id, form_name: z.string(), user_id: Id.nullable(), user_name: z.string().nullable(), attempt: z.number().int(), result: z.string().nullable(), score: z.number(), max: z.number(), submitted_at: z.string(), graded_at: z.string().nullable() });

/** Shortcuts for the grading page: only the owner gets the editor and the response table (the same table the form list links to); another grader gets none. */
async function linkOf(db: Executor, f: FormRow, me: string): Promise<{ owner: boolean; table_id: string | null; datahub_id: string | null }> {
  if (f.ownerId !== me || !f.tableId) return { owner: f.ownerId === me, table_id: null, datahub_id: null };
  const r = await db.execute(sql`SELECT t.datahub_id FROM dh_tables t JOIN dh_datahubs d ON d.id = t.datahub_id WHERE /*scope:system*/ t.id = ${f.tableId}::uuid AND t.deleted_at IS NULL AND d.deleted_at IS NULL`);
  const row = r.rows[0] as { datahub_id: string } | undefined;
  return { owner: true, table_id: row ? f.tableId : null, datahub_id: row?.datahub_id ?? null };
}

/** What the person answered, by question id, read from their own row (the owner's table access, as the grader view does). */
async function ownAnswers(ctx: Ctx, f: FormRow, responseId: string): Promise<Record<string, unknown>> {
  const sc = await loadScore(ctx.db, responseId);
  if (!sc.row_id || !f.tableId) return {};
  try {
    const { acc, schema } = await ownerAccess(ctx, f);
    const data = (await getRow(ctx.db, acc, schema, sc.row_id, { labels: true })).data;
    const cfg = await versionConfig(ctx.db, f.id, sc.form_version);
    return Object.fromEntries(questionsOf(cfg!).filter((q) => q.column_id).map((q) => [q.id, data[q.column_id!] ?? null]));
  } catch (e) {
    if (e instanceof AppError && (e.code === "not_found" || e.code === "conflict")) return {};
    throw e;
  }
}


// ---------------------------------------------------------------------------------------------
// response page, Google Forms style (design module7 7): shared pieces of summary / question / get
// ---------------------------------------------------------------------------------------------

const MAX_RESPONDENTS = 50;
const isSelectInput = (input: string) => input === "single_select" || input === "multi_select";
const NUMERIC = new Set(["number", "currency", "percent", "rating", "scale"]);
const LEVELS = new Set(["rating", "scale"]);
const TEXTS = new Set(["text", "long_text", "email", "phone", "url"]);
const DATES = new Set(["date", "datetime"]);
const TOP_PEOPLE = 5;
/** The steps of a rating (1 to 5 stars, as the form shows) or of a scale (its min to max). */
const levelRange = (q: { input: string; scale?: { min: number; max: number } }): [number, number] => (q.input === "rating" ? [1, 5] : [q.scale?.min ?? 1, q.scale?.max ?? 5]);

const OptionStatOut = z.object({
  label: z.string(), count: z.number().int(), percent: z.number(),
  correct: z.boolean().optional(),
  respondents: z.array(z.object({ row_id: Id, name: z.string().nullable() })).optional(),
  respondent_total: z.number().int().optional(),
});
const QuestionStatOut = z.object({
  question_id: z.string(), label: z.string(), input: z.string(), index: z.number().int(), section: z.string().nullable(), answered: z.number().int(),
  options: z.array(OptionStatOut).optional(),
  number: z.object({ avg: z.number(), min: z.number(), max: z.number() }).optional(),
  latest: z.array(z.string()).optional(),
  levels: z.array(z.object({ value: z.number(), count: z.number().int(), percent: z.number() })).optional(),
  yes_no: z.object({ yes: z.number().int(), no: z.number().int() }).optional(),
  range: z.object({ min: z.string(), max: z.string() }).optional(),
  files: z.number().int().optional(),
  people: z.object({ top: z.array(z.object({ label: z.string(), count: z.number().int(), percent: z.number() })), others: z.number().int() }).optional(),
  correct_rate: z.number().nullable().optional(),
  expected: z.unknown().optional(),
});
type QuestionStat = z.infer<typeof QuestionStatOut>;

/** Names of people by id, one query. */
async function userNames(db: Executor, ids: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const uniq = [...new Set(ids)];
  if (!uniq.length) return out;
  for (const p of (await db.execute(sql`/*scope:system*/ SELECT id, full_name FROM users WHERE id = ANY(${`{${uniq.join(",")}}`}::uuid[])`)).rows as { id: string; full_name: string | null }[]) out.set(p.id, p.full_name);
  return out;
}
/** A "user" answer (one id, or a list) as the name(s). */
function personValue(v: unknown, names: Map<string, string | null>): unknown {
  const ids = userIdsOf(v);
  if (!ids.length) return null;
  return typeof v === "string" ? (names.get(v) ?? v) : ids.map((id) => names.get(id) ?? id);
}

/**
 * Section of each question: the title of its group when the group has one, else the nearest heading (or titled page break) before it in reading order.
 * A page break without a title does not start a section (decision 05/12, module7-quyet-dinh-khi-code.md).
 */
function sectionsOf(cfg: FormConfig): Map<string, string | null> {
  const out = new Map<string, string | null>();
  let cur: string | null = null;
  for (const fl of flatten(cfg.blocks)) {
    const b = fl.block as { id: string; type: string; text?: unknown; title?: unknown };
    if (b.type === "heading" || b.type === "page_break") {
      const t = String((b.type === "heading" ? b.text : b.title) ?? "").trim();
      if (t) cur = t;
    } else if (b.type === "question") {
      const g = (groupOf(fl)?.block as { title?: unknown } | undefined)?.title;
      out.set(b.id, typeof g === "string" && g.trim() ? g.trim() : cur);
    }
  }
  return out;
}

interface Live { pub: FormConfig; cols: Awaited<ReturnType<typeof liveColumns>>; qs: ReturnType<typeof questionsOf>; sec: Map<string, string | null> }
/** The questions a response page shows: the published version's questions whose column is still alive, in reading order. */
async function liveQuestions(db: Executor, f: FormRow): Promise<Live> {
  const pub = f.publishedVersion ? ((await versionConfig(db, f.id, f.publishedVersion)) ?? f.draft) : f.draft;
  const cols = await liveColumns(db, f.tableId);
  return { pub, cols, qs: questionsOf(pub).filter((q) => q.column_id && cols.has(q.column_id)), sec: sectionsOf(pub) };
}

type Opts = { options?: { id?: string; label: string }[] };
/** Option names of the question's column (id -> name), so a stored id finds the option the form shows. */
const optionNamesOf = (cols: Live["cols"], q: { column_id?: string | null }) => new Map<string, string>((cols.get(q.column_id!)?.options ?? []).map((o) => [o.id, o.name] as [string, string]));
/** Index of the configured option a stored value (id or name) stands for; -1 when none. */
function optionAt(q: Opts, v: unknown): number {
  const s = String(v ?? "").trim();
  const opts = q.options ?? [];
  const i = opts.findIndex((o) => o.id === s);
  return i >= 0 ? i : opts.findIndex((o) => o.label.trim().toLowerCase() === s.toLowerCase());
}
const slotOf = (q: Opts, v: string, names: Map<string, string>): number => {
  const i = optionAt(q, v);
  return i >= 0 ? i : (names.has(v) ? optionAt(q, names.get(v)) : -1);
};
/** Key that joins a stored value to its option row: "o<index>" for a configured option, "x:<label>" for a value the form does not list. */
const optionSlot = (q: Opts, v: string, names: Map<string, string>): string => {
  const i = slotOf(q, v, names);
  return i >= 0 ? "o" + i : "x:" + (names.get(v) ?? v);
};
const slotKey = (q: Opts, o: { label: string }, n: number): string => (n < (q.options?.length ?? 0) ? "o" + n : "x:" + o.label);

/**
 * Statistics of the given questions: one query for the totals and every answered/number figure, one for all option counts,
 * one for the latest texts, one for the right-answer rate of a quiz. Not one query per question (a real form has 120+ questions).
 */
async function questionStats(db: Executor, f: FormRow, live: Live, subset: Live["qs"], from: ReturnType<typeof sql>, where: ReturnType<typeof sql>): Promise<{ head: { total: number; today: number; last_at: string | null }; questions: QuestionStat[] }> {
  const day = sql`date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'`;
  const keyOf = (q: { column_id?: string | null }) => sql.raw(`'${assertColumnKey(q.column_id!)}'`);
  const cols: ReturnType<typeof sql>[] = [];
  subset.forEach((q, n) => {
    const k = keyOf(q);
    const a = sql.raw("a" + n);
    if (NUMERIC.has(q.input)) {
      const isNum = sql`jsonb_typeof(data->${k}) = 'number'`;
      const v = sql`(data->>${k})::double precision`;
      cols.push(sql`(count(*) FILTER (WHERE ${isNum}))::int AS ${a}, avg(${v}) FILTER (WHERE ${isNum}) AS ${sql.raw("v" + n)}, min(${v}) FILTER (WHERE ${isNum}) AS ${sql.raw("lo" + n)}, max(${v}) FILTER (WHERE ${isNum}) AS ${sql.raw("hi" + n)}`);
    } else {
      cols.push(sql`(count(*) FILTER (WHERE data->${k} IS NOT NULL AND data->${k} NOT IN ('null'::jsonb, '""'::jsonb, '[]'::jsonb)))::int AS ${a}`);
      if (q.input === "checkbox") cols.push(sql`(count(*) FILTER (WHERE data->${k} = 'true'::jsonb))::int AS ${sql.raw("y" + n)}, (count(*) FILTER (WHERE data->${k} = 'false'::jsonb))::int AS ${sql.raw("no" + n)}`);
      if (DATES.has(q.input)) {
        const isStr = sql`jsonb_typeof(data->${k}) = 'string' AND data->>${k} <> ''`;
        cols.push(sql`min(data->>${k}) FILTER (WHERE ${isStr}) AS ${sql.raw("lo" + n)}, max(data->>${k}) FILTER (WHERE ${isStr}) AS ${sql.raw("hi" + n)}`);
      }
      if (q.input === "attachment") cols.push(sql`(coalesce(sum(jsonb_array_length(data->${k})) FILTER (WHERE jsonb_typeof(data->${k}) = 'array'), 0) + count(*) FILTER (WHERE jsonb_typeof(data->${k}) = 'string' AND data->>${k} <> ''))::int AS ${sql.raw("f" + n)}`);
    }
  });
  const h = (await db.execute(sql`SELECT count(*)::int AS total, (count(*) FILTER (WHERE created_at >= ${day}))::int AS today, max(created_at) AS last_at${cols.length ? sql`, ` : sql``}${sql.join(cols, sql`, `)} FROM ${from} WHERE ${where}`)).rows[0] as Raw;
  // option counts of every select question in one statement
  const counts = new Map<number, Map<string, number>>();
  // ...and of every rating/scale step and every person of a "user" question, in the same statement
  const selects = subset.map((q, n) => ({ q, n })).filter((x) => isSelectInput(x.q.input) || LEVELS.has(x.q.input) || x.q.input === "user");
  if (selects.length) {
    const parts = selects.map(({ q, n }) => {
      const k = keyOf(q);
      if (LEVELS.has(q.input)) return sql`SELECT ${sql.raw(String(n))} AS n, data->>${k} AS v, count(*)::int AS c FROM ${from} WHERE ${where} AND jsonb_typeof(data->${k}) = 'number' GROUP BY data->>${k}`;
      // both shapes of a "user" cell (one id, or a list of { id, attrs }) through the SQL twin of userIdsOf (migration 0017)
      if (q.input === "user") return sql`SELECT ${sql.raw(String(n))} AS n, e AS v, count(*)::int AS c FROM ${from}, unnest(soe_dh_ids(data->${k})) e WHERE ${where} AND e IS NOT NULL AND e <> '' GROUP BY e`;
      return q.input === "multi_select"
        ? sql`SELECT ${sql.raw(String(n))} AS n, e AS v, count(*)::int AS c FROM ${from}, jsonb_array_elements_text(CASE WHEN jsonb_typeof(data->${k}) = 'array' THEN data->${k} ELSE '[]'::jsonb END) e WHERE ${where} AND e <> '' GROUP BY e`
        : sql`SELECT ${sql.raw(String(n))} AS n, data->>${k} AS v, count(*)::int AS c FROM ${from} WHERE ${where} AND data->>${k} IS NOT NULL AND data->>${k} <> '' GROUP BY data->>${k}`;
    });
    for (const r of (await db.execute(sql.join(parts, sql` UNION ALL `))).rows as { n: number; v: string; c: number }[]) {
      const m = counts.get(Number(r.n)) ?? new Map<string, number>();
      m.set(r.v, r.c);
      counts.set(Number(r.n), m);
    }
  }
  // the 3 latest answers of every text question in one statement
  const latest = new Map<number, string[]>();
  const texts = subset.map((q, n) => ({ q, n })).filter((x) => TEXTS.has(x.q.input));
  if (texts.length) {
    const parts = texts.map(({ q, n }) => {
      const t = sql`data->>${keyOf(q)}`;
      return sql`(SELECT ${sql.raw(String(n))} AS n, left(${t}, 200) AS t FROM ${from} WHERE ${where} AND ${t} IS NOT NULL AND ${t} <> '' ORDER BY created_at DESC, id DESC LIMIT 3)`;
    });
    for (const r of (await db.execute(sql.join(parts, sql` UNION ALL `))).rows as { n: number; t: string }[]) latest.set(Number(r.n), [...(latest.get(Number(r.n)) ?? []), r.t]);
  }
  // names of the people the "user" questions picked
  const people = subset.flatMap((q, n) => (q.input === "user" ? [...(counts.get(n)?.keys() ?? [])] : []));
  const names = people.length ? await userNames(db, people.filter((id) => /^[0-9a-f-]{36}$/i.test(id))) : new Map<string, string | null>();
  // quiz: share of the graded papers that got the question right (one place that computes it: form_scores.details)
  const quizOn = !!live.pub.quiz?.enabled;
  const rate = new Map<string, number>();
  if (quizOn) {
    for (const r of (await db.execute(sql`/*scope:system*/ SELECT d->>'question_id' AS qid, (count(*) FILTER (WHERE d->>'correct' = 'true'))::int AS ok, (count(*) FILTER (WHERE d->>'correct' IS NOT NULL))::int AS n FROM form_scores s, jsonb_array_elements(s.details) d WHERE s.form_id = ${f.id}::uuid AND s.result <> 'pending' AND s.row_id IN (SELECT id FROM ${from} WHERE ${where}) GROUP BY 1`)).rows as { qid: string; ok: number; n: number }[]) if (r.n > 0) rate.set(r.qid, round((r.ok / r.n) * 100));
  }
  const conditional = conditionalIds(live.pub);
  const questions = subset.map((q, n): QuestionStat => {
    const base: QuestionStat = { question_id: q.id, label: q.label, input: q.input, index: live.qs.indexOf(q) + 1, section: live.sec.get(q.id) ?? null, answered: Number(h["a" + n] ?? 0) };
    const auto = quizOn && isGraded(q) && !isManual(q) && q.answer !== undefined && q.answer !== null;
    if (quizOn) {
      base.correct_rate = auto ? (rate.get(q.id) ?? null) : null;
      base.expected = auto ? (labelValue(q, q.answer) ?? null) : null;
    }
    if (isSelectInput(q.input)) {
      const names = optionNamesOf(live.cols, q);
      const opts = q.options ?? [];
      const right = new Set(auto ? (Array.isArray(q.answer) ? q.answer : [q.answer]).map((x) => optionAt(q, x)).filter((x) => x >= 0) : []);
      const per = new Array<number>(opts.length).fill(0);
      const strange = new Map<string, number>();
      for (const [v, c] of counts.get(n) ?? []) {
        const i = slotOf(q, v, names);
        if (i >= 0) per[i]! += c;
        else strange.set(names.get(v) ?? v, (strange.get(names.get(v) ?? v) ?? 0) + c);
      }
      const pct = (c: number) => (base.answered ? round((c / base.answered) * 100) : 0);
      base.options = [
        ...opts.map((o, i) => ({ label: o.label, count: per[i]!, percent: pct(per[i]!), ...(quizOn ? { correct: right.has(i) } : {}) })),
        ...[...strange].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([label, c]) => ({ label, count: c, percent: pct(c), ...(quizOn ? { correct: false } : {}) })),
      ];
    } else if (NUMERIC.has(q.input) && base.answered > 0) {
      base.number = { avg: round(Number(h["v" + n])), min: Number(h["lo" + n]), max: Number(h["hi" + n]) };
    } else if (TEXTS.has(q.input)) {
      base.latest = latest.get(n) ?? [];
    } else if (q.input === "checkbox") {
      // An untouched box is not stored, and neither is a question a condition hid: the stored data cannot tell them apart.
      // Asked of everyone: every response without a tick is "no". Behind a condition: only a stored false is "no" (decision V1.2-F-A).
      // "answered" follows the same rule (yes + no), so the card's count and its bar always agree.
      const yes = Number(h["y" + n] ?? 0);
      const no = conditional.has(q.id) ? Number(h["no" + n] ?? 0) : Math.max(0, Number(h.total ?? 0) - yes);
      base.yes_no = { yes, no };
      base.answered = yes + no;
    } else if (DATES.has(q.input) && h["lo" + n]) {
      base.range = { min: String(h["lo" + n]), max: String(h["hi" + n]) };
    } else if (q.input === "attachment") {
      base.files = Number(h["f" + n] ?? 0);
    } else if (q.input === "user") {
      const all = [...(counts.get(n) ?? [])].map(([id, c]) => ({ label: names.get(id) ?? id, count: c })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
      base.people = { top: all.slice(0, TOP_PEOPLE).map((p) => ({ ...p, percent: base.answered ? round((p.count / base.answered) * 100) : 0 })), others: Math.max(0, all.length - TOP_PEOPLE) };
    }
    if (LEVELS.has(q.input)) {
      const [lo, hi] = levelRange(q as { input: string; scale?: { min: number; max: number } });
      const per = new Map<number, number>();
      for (const [v, c] of counts.get(n) ?? []) per.set(Number(v), (per.get(Number(v)) ?? 0) + c);
      const steps = Array.from({ length: Math.max(0, hi - lo + 1) }, (_, j) => lo + j);
      for (const v of [...per.keys()].filter((v) => !steps.includes(v)).sort((a, b) => a - b)) steps.push(v);
      base.levels = steps.map((v) => ({ value: v, count: per.get(v) ?? 0, percent: base.answered ? round(((per.get(v) ?? 0) / base.answered) * 100) : 0 }));
    }
    return base;
  });
  return { head: { total: h.total as number, today: h.today as number, last_at: h.last_at ? new Date(h.last_at as string | Date).toISOString() : null }, questions };
}

export const gradeOperations = [
  defineQuery({
    name: "form.grade.list",
    summary: "Bài kiểm tra cần tôi chấm (form của tôi hoặc form chủ giao cho tôi chấm). Mặc định chỉ bài chờ chấm; `status=all` lấy cả bài đã chấm.",
    permission: "form:response:submit",
    aiAllowed: true,
    menu: "form",
    list: true,
    input: z.object({ form_id: Id.optional(), status: z.enum(["pending", "all"]).default("pending"), limit: z.coerce.number().int().min(1).max(200).default(100) }),
    output: ListItemOut,
    http: { method: "GET", path: "/grading" },
    handler: async (ctx, i) => {
      const me = ctx.actor.userId;
      const r = await ctx.db.execute(sql`SELECT s.response_id, s.form_id, f.name AS form_name, s.user_id, u.full_name AS user_name, s.attempt_no, s.result, s.score, s.max_score, s.floor_failed, s.form_version, s.created_at, s.graded_at
        FROM form_scores s JOIN forms f ON f.id = s.form_id LEFT JOIN users u ON u.id = s.user_id
        WHERE /*scope:system*/ f.deleted_at IS NULL AND (f.owner_id = ${me}::uuid OR f.options->'graders' @> ${JSON.stringify([me])}::jsonb)
          ${i.form_id ? sql`AND s.form_id = ${i.form_id}::uuid` : sql``} ${i.status === "pending" ? sql`AND s.result = 'pending'` : sql``}
        ORDER BY s.created_at, s.response_id LIMIT ${i.limit}`);
      const quizzes = new Map<string, Quiz | undefined>();
      const links = new Map<string, Awaited<ReturnType<typeof linkOf>>>();
      const items = [];
      for (const s of r.rows as Raw[]) {
        const key = `${s.form_id}:${s.form_version}`;
        if (!quizzes.has(key)) quizzes.set(key, (await versionConfig(ctx.db, s.form_id as string, s.form_version as number))?.quiz);
        if (!links.has(s.form_id as string)) links.set(s.form_id as string, await linkOf(ctx.db, await formOf(ctx.db, s.form_id as string), me));
        const quiz = quizzes.get(key);
        const sum = quiz ? summarize(quiz, { score: s.score as number, max: s.max_score as number, pending: s.result === "pending", floorFailed: !!s.floor_failed }) : { score: s.score as number, max: s.max_score as number };
        items.push({
          ...links.get(s.form_id as string)!, response_id: s.response_id as string, form_id: s.form_id as string, form_name: s.form_name as string, user_id: (s.user_id as string | null) ?? null, user_name: (s.user_name as string | null) ?? null, attempt: s.attempt_no as number,
          result: RESULT_LABEL[s.result as Result], score: sum.score, max: sum.max, submitted_at: iso(s.created_at as Date)!, graded_at: iso(s.graded_at as Date | null),
        });
      }
      return { items, nextCursor: null, total: items.length };
    },
  }),

  defineQuery({
    name: "form.grade.get",
    summary: "Mở một bài để chấm: từng câu có câu trả lời của người làm, điểm tự động (đã chấm), điểm tối đa, phiếu chấm tiêu chí, đáp án đúng.",
    description: "Chỉ chủ form và người chủ giao chấm. Câu tự luận/tải file (có điểm tối đa) chưa chấm có `graded: false`.",
    permission: "form:response:submit",
    aiAllowed: true,
    menu: "form",
    input: z.object({ response_id: Id }),
    output: z.object({ ...LinkOut, response_id: Id, form_id: Id, form_name: z.string(), user_id: Id.nullable(), user_name: z.string().nullable(), attempt: z.number().int(), result: z.string().nullable(), score: z.number(), max: z.number(), pending: z.boolean(), comment: z.string().nullable(), items: z.array(GradeItemOut), submitted_at: z.string() }),
    http: { method: "GET", path: "/grading/:response_id" },
    handler: async (ctx, i) => {
      const sc = await loadScore(ctx.db, i.response_id);
      const f = await formOf(ctx.db, sc.form_id);
      await assertGrader(ctx, f);
      const { cfg, quiz } = await quizOfScore(ctx.db, sc);
      const { acc, schema } = await ownerAccess(ctx, f);
      let data: Record<string, unknown> = {};
      if (sc.row_id) {
        try {
          data = (await getRow(ctx.db, acc, schema, sc.row_id, { labels: true })).data;
        } catch (e) {
          if (!(e instanceof AppError && e.code === "not_found")) throw e;
        }
      }
      const byId = new Map(sc.details.map((d) => [d.question_id, d]));
      const items = questionsOf(cfg)
        .filter((q) => byId.has(q.id))
        .map((q) => {
          const d = byId.get(q.id)!;
          return { question_id: q.id, label: q.label, input: q.input, manual: d.manual, graded: d.graded, max: d.max, points: d.points, answer: q.column_id ? (data[q.column_id] ?? null) : null, expected: d.manual ? null : (labelValue(q, q.answer) ?? null), correct: d.correct ?? null, comment: d.comment ?? null, criteria: d.criteria ?? null, rubric: q.rubric ?? null };
        });
      const sum = summarize(quiz, { score: sc.score, max: sc.max_score, pending: sc.result === "pending", floorFailed: sc.floor_failed });
      const [u] = sc.user_id ? ((await ctx.db.execute(sql`SELECT full_name FROM users WHERE /*scope:system*/ id = ${sc.user_id}::uuid`)).rows as { full_name: string | null }[]) : [];
      return { ...(await linkOf(ctx.db, f, ctx.actor.userId)), response_id: sc.response_id, form_id: f.id, form_name: f.name, user_id: sc.user_id, user_name: u?.full_name ?? null, attempt: sc.attempt_no, result: RESULT_LABEL[sc.result], score: sum.score, max: sum.max, pending: sc.result === "pending", comment: sc.comment, items, submitted_at: iso(sc.created_at)! };
    },
  }),

  defineCommand({
    name: "form.grade.submit",
    summary: "Chấm bài: điểm từng câu tự luận/tải file (`points`, hoặc `criteria` theo phiếu chấm) kèm nhận xét. Chấm hết các câu thì có kết quả Đạt/Không đạt và cập nhật dòng ở bảng đích.",
    description: "Chỉ chủ form và người chủ giao chấm. Câu có phiếu chấm thì gửi `criteria` (mã tiêu chí → điểm); điểm = tổng điểm tiêu chí × trọng số, quy về điểm tối đa của câu. Một tiêu chí dưới điểm sàn thì Không đạt dù tổng đủ. Chấm lại được.",
    permission: "form:response:submit",
    aiAllowed: true,
    menu: "form",
    emits: [...ROW_EVENTS, "form.response.graded"],
    input: z.object({ response_id: Id, items: z.array(ItemIn).min(1).max(200), comment: z.string().max(5000).optional() }),
    output: z.object({ response_id: Id, score: z.number(), max: z.number(), result: z.string().nullable(), pending: z.boolean() }),
    http: { method: "POST", path: "/grading/:response_id", status: 201 },
    handler: async (ctx, i) => {
      const sc = await loadScore(ctx.db, i.response_id);
      const f = await formOf(ctx.db, sc.form_id);
      await assertGrader(ctx, f);
      const { cfg, quiz } = await quizOfScore(ctx.db, sc);
      const qs = new Map(questionsOf(cfg).map((q) => [q.id, q]));
      const items = sc.details.map((d) => ({ ...d }));
      for (const g of i.items) {
        const q = qs.get(g.question_id);
        const item = items.find((d) => d.question_id === g.question_id);
        if (!q || !item || !isManual(q)) throw new AppError("validation_error", `Câu "${g.question_id}" không phải câu chấm tay của bài này.`, { question_id: g.question_id });
        if (q.rubric?.length) {
          if (!g.criteria) throw new AppError("validation_error", `Câu "${q.label}" chấm theo phiếu tiêu chí: gửi \`criteria\`.`, { question_id: g.question_id });
          const ids = new Set(q.rubric.map((c) => c.id));
          for (const k of Object.keys(g.criteria)) if (!ids.has(k)) throw new AppError("validation_error", `Tiêu chí "${k}" không có trong phiếu chấm.`, { question_id: g.question_id });
          const r = rubricPoints(q, g.criteria);
          Object.assign(item, { points: r.points, criteria: g.criteria, floor_failed: r.floor_failed });
        } else {
          if (g.points === undefined) throw new AppError("validation_error", `Câu "${q.label}": gửi \`points\`.`, { question_id: g.question_id });
          if (g.points > item.max) throw new AppError("validation_error", `Điểm câu "${q.label}" tối đa ${item.max}.`, { question_id: g.question_id });
          Object.assign(item, { points: g.points });
        }
        item.graded = true;
        item.comment = g.comment ?? item.comment ?? null;
      }
      const t = totals(items);
      const sum = summarize(quiz, t);
      const now = new Date();
      const done = !t.pending;
      await ctx.db.execute(sql`/*scope:system*/ UPDATE form_scores SET score = ${t.score}, max_score = ${t.max}, result = ${sum.result}, floor_failed = ${t.floorFailed}, details = ${JSON.stringify(items)}::jsonb, comment = ${i.comment ?? sc.comment},
        graded_by = ${done ? ctx.actor.userId : sc.graded_by}::uuid, graded_at = ${done ? now.toISOString() : null}::timestamptz WHERE response_id = ${sc.response_id}::uuid`);
      if (sc.row_id && f.tableId) {
        const { acc, schema } = await ownerAccess(ctx, f);
        const cols = await liveColumns(ctx.db, f.tableId);
        const wctx = { db: ctx.db, actor: ctx.actor, emit: ctx.emit, audit: ctx.audit, requestId: ctx.requestId } as Pick<HandlerCtx, "db" | "actor" | "emit" | "audit" | "requestId">;
        try {
          const row = await getRow(ctx.db, acc, schema, sc.row_id, {});
          await applyRowOps(wctx, acc, schema, [{ op: "update", id: sc.row_id, version: row.version as number, data: scoreCells(cols, { ...sum, graderName: done ? await nameOf(ctx.db, ctx.actor.userId) : null, gradedAt: done ? now : null }) }]);
        } catch (e) {
          if (!(e instanceof AppError && e.code === "not_found")) throw e; // the row was deleted: the score is kept in `form_scores`
        }
      }
      ctx.audit({ type: "form", id: f.id, details: { response_id: sc.response_id, graded: done } });
      if (done) await ctx.emit("form.response.graded", { aggregateType: "form", aggregateId: f.id, payload: { form_id: f.id, response_id: sc.response_id } });
      if (done && sc.result === "pending" && sc.user_id && quiz.show !== "none") {
        await notify.send(ctx.db as never, {
          type: NOTIFICATION_TYPES.formGraded,
          recipients: [sc.user_id],
          actor: toActorRef(ctx.actor),
          object: { type: "form", id: f.id },
          sourceEventId: stableId("form.graded", sc.response_id),
          render: () => ({ title: "Bài kiểm tra đã chấm xong", body: `Bài "${f.name}" của bạn đã được chấm: ${sum.score}/${sum.max}${sum.result === "pass" ? " (Đạt)" : sum.result === "fail" ? " (Không đạt)" : ""}.`, link: `/form/bai-lam?code=${f.code}`, data: { form_id: f.id, response_id: sc.response_id } }),
        });
      }
      return { response_id: sc.response_id, score: sum.score, max: sum.max, result: RESULT_LABEL[sum.result], pending: !done };
    },
  }),

  defineQuery({
    name: "form.quiz.mine",
    summary: "Kết quả các lần làm bài kiểm tra của tôi theo mã link: điểm, Đạt/Không đạt/Chờ chấm, và đáp án đúng khi form đã đóng và chủ cho xem.",
    description: "Chỉ hiện những gì thiết lập \"người làm bài thấy\" cho phép; nếu là \"không thấy gì\" thì danh sách rỗng (chỉ có số lần đã làm).",
    permission: "form:response:submit",
    aiAllowed: true,
    menu: "form",
    input: z.object({ code: z.string().min(4).max(40) }),
    output: z.object({ name: z.string(), state: z.string(), attempts_used: z.number().int(), max_attempts: z.number().int().nullable(), attempts: z.array(z.unknown()) }),
    http: { method: "GET", path: "/fill/:code/mine" },
    handler: async (ctx, i) => {
      const f = await loadFormRow(ctx.db, sql`code = ${i.code}`);
      if (!f) throw new AppError("not_found", "Không tìm thấy form.");
      const rs = (await ctx.db.execute(sql`/*scope:system*/ SELECT s.response_id, s.attempt_no, s.created_at FROM form_scores s WHERE s.form_id = ${f.id}::uuid AND s.user_id = ${ctx.actor.userId}::uuid ORDER BY s.attempt_no`)).rows as { response_id: string; attempt_no: number; created_at: Date }[];
      const cfg = await versionConfig(ctx.db, f.id, f.publishedVersion);
      const attempts = [];
      for (const r of rs) {
        const v = await quizView(ctx.db, f, r.response_id);
        if (!v) continue;
        // With the answers shown (closed form): each item also carries the question and what this person answered.
        if (v.items && cfg) {
          const mine = await ownAnswers(ctx, f, r.response_id);
          const sc = await loadScore(ctx.db, r.response_id);
          const qs = new Map(questionsOf((await versionConfig(ctx.db, f.id, sc.form_version)) ?? cfg).map((q) => [q.id, q]));
          attempts.push({ ...v, items: v.items.map((i) => ({ ...i, label: qs.get(i.question_id)?.label ?? i.question_id, answer: mine[i.question_id] ?? null })), submitted_at: iso(r.created_at) });
        } else attempts.push({ ...v, submitted_at: iso(r.created_at) });
      }
      const state = stateOf(f, { now: new Date(), responses: await responseCount(ctx.db, f.id), tableAlive: f.tableId ? await tableAlive(ctx.db, f.tableId) : true }).state;
      return { name: f.name, state, attempts_used: rs.length, max_attempts: cfg?.quiz?.enabled ? cfg.quiz.max_attempts : null, attempts };
    },
  }),

  defineQuery({
    name: "form.quiz.forms",
    summary: "Các bài kiểm tra tôi đã làm: mỗi form một dòng (tên, mã link, trạng thái, số lần, lần gần nhất theo mức chủ cho xem).",
    description: "Dùng cho trang \"Bài làm của tôi\"; chi tiết từng lần ở `form.quiz.mine`.",
    permission: "form:response:submit",
    aiAllowed: true,
    menu: "form",
    list: true,
    input: z.object({}),
    output: z.object({ form_id: Id, code: z.string(), name: z.string(), state: z.string(), attempts_used: z.number().int(), max_attempts: z.number().int().nullable(), last: z.unknown() }),
    http: { method: "GET", path: "/quiz/mine" },
    handler: async (ctx) => {
      const rs = (await ctx.db.execute(sql`/*scope:system*/ SELECT s.form_id, count(*)::int AS n, (array_agg(s.response_id ORDER BY s.attempt_no DESC))[1] AS last_id, max(s.created_at) AS last_at FROM form_scores s JOIN forms f ON f.id = s.form_id WHERE s.user_id = ${ctx.actor.userId}::uuid AND f.deleted_at IS NULL GROUP BY s.form_id ORDER BY max(s.created_at) DESC LIMIT 200`)).rows as { form_id: string; n: number; last_id: string; last_at: Date }[];
      const items = [];
      for (const r of rs) {
        const f = await formOf(ctx.db, r.form_id);
        const cfg = await versionConfig(ctx.db, f.id, f.publishedVersion);
        const v = await quizView(ctx.db, f, r.last_id);
        const state = stateOf(f, { now: new Date(), responses: await responseCount(ctx.db, f.id), tableAlive: f.tableId ? await tableAlive(ctx.db, f.tableId) : true }).state;
        items.push({ form_id: f.id, code: f.code, name: f.name, state, attempts_used: r.n, max_attempts: cfg?.quiz?.enabled ? cfg.quiz.max_attempts : null, last: v ? { score: v.score, max: v.max, result: v.result, pending: v.pending, submitted_at: iso(r.last_at) } : null });
      }
      return { items, nextCursor: null, total: items.length };
    },
  }),

  defineQuery({
    name: "form.response.list",
    summary: "Phản hồi của form (dòng của bảng đích, đọc bằng quyền chủ): câu trả lời theo mã câu hỏi; bài kiểm tra có thêm điểm và kết quả. Phân trang.",
    permission: "form:form:create",
    aiAllowed: true,
    menu: "form",
    list: true,
    input: z.object({ form_id: Id, limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().max(2000).optional(), search: z.string().max(200).optional() }),
    output: z.object({ row_id: Id, created_at: z.string(), created_by: z.string().nullable(), answers: z.record(z.string(), z.unknown()), quiz: z.unknown().nullable() }),
    listExtra: z.object({ questions: z.array(z.object({ question_id: z.string(), label: z.string(), input: z.string() })).describe("Các câu có cột nối, theo thứ tự đọc.") }),
    http: { method: "GET", path: "/forms/:form_id/responses" },
    handler: async (ctx, i) => {
      const f = await formOf(ctx.db, i.form_id);
      if (f.ownerId !== ctx.actor.userId) throw new AppError("not_found", "Không tìm thấy form.");
      const cfg = f.draft;
      const pub = f.publishedVersion ? ((await versionConfig(ctx.db, f.id, f.publishedVersion)) ?? cfg) : cfg;
      const cols = await liveColumns(ctx.db, f.tableId);
      const qs = questionsOf(pub).filter((q) => q.column_id && cols.has(q.column_id));
      if (!f.tableId) return { items: [], nextCursor: null, total: 0, extra: { questions: [] } };
      const { acc, schema } = await ownerAccess(ctx, f);
      const res = await listRows(ctx.db, acc, schema, { limit: i.limit, cursor: i.cursor, search: i.search, labels: true, includeTotal: true, sort: "_created_at:desc", fields: ["_created_at", "_created_by", ...qs.map((q) => q.column_id!)].join(",") });
      const scores = new Map<string, Raw>();
      const ids = res.items.map((r) => r.id as string);
      if (ids.length) for (const s of (await ctx.db.execute(sql`/*scope:system*/ SELECT row_id, score, max_score, result, floor_failed, attempt_no, form_version FROM form_scores WHERE form_id = ${f.id}::uuid AND row_id = ANY(${`{${ids.join(",")}}`}::uuid[])`)).rows as Raw[]) scores.set(s.row_id as string, s);
      const quiz = pub.quiz?.enabled ? pub.quiz : null;
      // "user" questions store person ids (one id, or a list with attributes): show names, one query for the whole page.
      const personQs = qs.filter((q) => q.input === "user");
      const names = new Map<string, string>();
      if (personQs.length) {
        const pids = [...new Set(res.items.flatMap((r) => personQs.flatMap((q) => userIdsOf(r.data[q.column_id!]))))];
        for (const [id, n] of await userNames(ctx.db, pids)) names.set(id, n ?? id);
      }
      const personName = (v: unknown) => { const ids = userIdsOf(v); if (!ids.length) return null; return typeof v === "string" ? (names.get(v) ?? v) : ids.map((id) => names.get(id) ?? id); };
      const items = res.items.map((r) => {
        const s = scores.get(r.id as string);
        const answers = Object.fromEntries(qs.map((q) => [q.id, q.input === "user" ? personName(r.data[q.column_id!]) : (r.data[q.column_id!] ?? null)]));
        const sum = s && quiz ? summarize(quiz, { score: s.score as number, max: s.max_score as number, pending: s.result === "pending", floorFailed: !!s.floor_failed }) : null;
        return { row_id: r.id as string, created_at: new Date(r.created_at as string | Date).toISOString(), created_by: (r.created_by as string | null) ?? null, answers, quiz: s && sum ? { score: sum.score, max: sum.max, result: RESULT_LABEL[s.result as Result], attempt: s.attempt_no } : null };
      });
      return { items, nextCursor: res.nextCursor, total: res.total, extra: { questions: qs.map((q) => ({ question_id: q.id, label: q.label, input: q.input })) } };
    },
  }),

  defineQuery({
    name: "form.response.summary",
    summary: "Tóm tắt phản hồi của form: tổng, hôm nay (giờ Việt Nam), phản hồi gần nhất, thống kê MỌI câu (có cột nối còn sống) và điểm bài kiểm tra.",
    description: "Tính bằng SQL trên đúng các dòng mà `form.response.list` đọc (bằng quyền chủ form, không tính dòng đã xoá); cả form là vài truy vấn, không phải mỗi câu một truy vấn. Mỗi câu có `index` (số thứ tự, từ 1) và `section` (tiêu đề phần gần nhất phía trước). Câu chọn một/nhiều: MỌI lựa chọn theo thứ tự cấu hình (kể cả 0 lượt), giá trị lạ nối cuối; mẫu số là số phản hồi có trả lời câu đó (chọn nhiều thì tổng % có thể quá 100). Câu số/tiền/phần trăm/sao/thang: `number` (trung bình, nhỏ nhất, lớn nhất). Câu sao (1–5) và thang (min–max của câu): thêm `levels`, MỌI bậc theo thứ tự (kể cả 0 lượt), giá trị lạ nối cuối, % trên số người trả lời. Câu văn bản/đoạn văn/email/điện thoại/đường dẫn: `latest`, 3 câu trả lời mới nhất, cắt 200 ký tự. Câu đánh dấu (checkbox): `yes_no` { yes, no }; câu ai cũng được hỏi thì mọi phản hồi không tích là `no`, câu có điều kiện hiện (show_if, “khi chọn thì hiện”, của câu hoặc nhóm) thì chỉ đếm `no` khi đã lưu false (người không thấy câu không bị tính). Câu ngày/ngày giờ: `range` { min, max } (chuỗi như đã lưu; không có khi chưa ai trả lời). Câu đính kèm: `files`, tổng số file. Câu người dùng: `people` { top: 5 người được chọn nhiều nhất (tên, lượt, % trên số người trả lời), others: số người khác ngoài top }. Bài kiểm tra: mỗi lựa chọn có `correct`, mỗi câu chấm tự động có `correct_rate` (% bài đã chấm làm đúng) và `expected` (đáp án đúng; chỉ chủ form đọc được lệnh này); điểm trung bình và tỉ lệ đạt của bài đã chấm, bài chờ chấm đếm riêng.",
    permission: "form:form:create",
    aiAllowed: true,
    menu: "form",
    input: z.object({ form_id: Id }),
    output: z.object({
      total: z.number().int(),
      today: z.number().int(),
      last_at: z.string().nullable(),
      question_count: z.number().int(),
      questions: z.array(QuestionStatOut),
      quiz: z.object({ graded: z.number().int(), pending: z.number().int(), avg_score: z.number().nullable(), max_score: z.number().nullable(), pass_rate: z.number().nullable() }).nullable(),
    }),
    http: { method: "GET", path: "/forms/:form_id/responses/summary" },
    handler: async (ctx, i) => {
      const f = await formOf(ctx.db, i.form_id);
      if (f.ownerId !== ctx.actor.userId) throw new AppError("not_found", "Không tìm thấy form.");
      const empty = { total: 0, today: 0, last_at: null, question_count: 0, questions: [], quiz: null };
      if (!f.tableId) return empty;
      const live = await liveQuestions(ctx.db, f);
      const { acc } = await ownerAccess(ctx, f);
      const from = sql`${acc.rel()} dh_rows`;
      const where = sql`${acc.rows()} AND deleted_at IS NULL`;
      const { head, questions } = await questionStats(ctx.db, f, live, live.qs, from, where);
      const pub = live.pub;
      let quiz: { graded: number; pending: number; avg_score: number | null; max_score: number | null; pass_rate: number | null } | null = null;
      if (pub.quiz?.enabled) {
        const hundred = pub.quiz.scale === "100";
        const s = (await ctx.db.execute(sql`/*scope:system*/ SELECT
            (count(*) FILTER (WHERE s.result = 'pending'))::int AS pending,
            (count(*) FILTER (WHERE s.result <> 'pending'))::int AS graded,
            ${avgScoreSql(sql`${hundred}::boolean`)} AS avg_score,
            avg(s.max_score) FILTER (WHERE s.result <> 'pending') AS avg_max,
            (count(*) FILTER (WHERE s.result = 'pass'))::int AS pass_n,
            (count(*) FILTER (WHERE s.result IN ('pass', 'fail')))::int AS judged
          FROM form_scores s WHERE s.form_id = ${f.id}::uuid AND s.row_id IN (SELECT id FROM ${from} WHERE ${where})`)).rows[0] as Raw;
        quiz = { graded: s.graded as number, pending: s.pending as number, avg_score: s.avg_score === null ? null : round(Number(s.avg_score)), max_score: s.avg_score === null ? null : hundred ? 100 : round(Number(s.avg_max)), pass_rate: (s.judged as number) > 0 ? round(((s.pass_n as number) / (s.judged as number)) * 100) : null };
      }
      return { ...head, question_count: questions.length, questions, quiz };
    },
  }),

  defineQuery({
    name: "form.response.question",
    summary: "Một câu hỏi của form xem theo phản hồi: thống kê của câu như trong tóm tắt; câu chọn có người chọn từng lựa chọn; các câu khác có danh sách câu trả lời kèm tên người điền (phân trang).",
    description: "Chỉ chủ form. Mọi câu: đúng các trường thống kê của câu đó trong `form.response.summary` (cùng hàm tính: `number`, `levels`, `latest`, `yes_no`, `range`, `files`, `people`, điểm bài kiểm tra), cộng `total` (số phản hồi có trả lời câu). Câu chọn: mỗi lựa chọn có `respondents` (tối đa 50 người, mới nhất trước) cùng `respondent_total`. Các câu khác: `answers` mới nhất trước, phân trang bằng `cursor` (`next_cursor` của trang trước). `name` là tên tài khoản tạo dòng; form công khai không đăng nhập thì null.",
    permission: "form:form:create",
    aiAllowed: true,
    menu: "form",
    input: z.object({ form_id: Id, question_id: z.string().max(60), limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().max(200).optional() }),
    output: QuestionStatOut.extend({
      total: z.number().int(),
      answers: z.array(z.object({ row_id: Id, name: z.string().nullable(), value: z.unknown(), created_at: z.string() })).optional(),
      next_cursor: z.string().nullable().optional(),
    }),
    http: { method: "GET", path: "/forms/:form_id/responses/questions/:question_id" },
    handler: async (ctx, i) => {
      const f = await formOf(ctx.db, i.form_id);
      if (f.ownerId !== ctx.actor.userId) throw new AppError("not_found", "Không tìm thấy form.");
      const live = await liveQuestions(ctx.db, f);
      const q = live.qs.find((x) => x.id === i.question_id);
      if (!q || !f.tableId) throw new AppError("not_found", "Không tìm thấy câu hỏi.");
      const { acc } = await ownerAccess(ctx, f);
      const from = sql`${acc.rel()} dh_rows`;
      const where = sql`${acc.rows()} AND deleted_at IS NULL`;
      const { questions } = await questionStats(ctx.db, f, live, [q], from, where);
      const stat = questions[0]!;
      const key = sql.raw(`'${assertColumnKey(q.column_id!)}'`);
      if (isSelectInput(q.input)) {
        const multi = q.input === "multi_select";
        const val = multi ? sql`e` : sql`data->>${key}`;
        const lateral = multi ? sql`, jsonb_array_elements_text(CASE WHEN jsonb_typeof(data->${key}) = 'array' THEN data->${key} ELSE '[]'::jsonb END) e` : sql``;
        const rows = (await ctx.db.execute(sql`SELECT id, created_by, created_at, v FROM (
            SELECT id, created_by, created_at, v, row_number() OVER (PARTITION BY v ORDER BY created_at DESC, id DESC) AS rn
            FROM (SELECT dh_rows.id, dh_rows.created_by, dh_rows.created_at, ${val} AS v FROM ${from}${lateral} WHERE ${where}) x WHERE v IS NOT NULL AND v <> ''
          ) y WHERE rn <= ${MAX_RESPONDENTS}`)).rows as { id: string; created_by: string | null; created_at: string | Date; v: string }[];
        const names = await userNames(ctx.db, rows.map((r) => r.created_by).filter((x): x is string => !!x));
        const optNames = optionNamesOf(live.cols, q);
        const slot = new Map<string, typeof rows>();
        for (const r of rows) {
          const k = optionSlot(q, r.v, optNames);
          slot.set(k, [...(slot.get(k) ?? []), r]);
        }
        const options = (stat.options ?? []).map((o, n) => {
          const list = [...(slot.get(slotKey(q, o, n)) ?? [])].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()).slice(0, MAX_RESPONDENTS);
          return { ...o, respondents: list.map((r) => ({ row_id: r.id, name: r.created_by ? (names.get(r.created_by) ?? null) : null })), respondent_total: o.count };
        });
        return { ...stat, options, total: stat.answered };
      }
      const present = sql`data->${key} IS NOT NULL AND data->${key} NOT IN ('null'::jsonb, '""'::jsonb, '[]'::jsonb)`;
      let cur = sql``;
      if (i.cursor) {
        const [ct, cid] = i.cursor.split("|");
        if (!ct || !cid || !/^[0-9a-f-]{36}$/i.test(cid) || Number.isNaN(Date.parse(ct))) throw new AppError("validation_error", "Cursor không hợp lệ.");
        cur = sql`AND (created_at, id) < (${ct}::timestamptz, ${cid}::uuid)`;
      }
      const rows = (await ctx.db.execute(sql`SELECT id, created_by, created_at::text AS ct, data->${key} AS v FROM ${from} WHERE ${where} AND ${present} ${cur} ORDER BY created_at DESC, id DESC LIMIT ${i.limit + 1}`)).rows as { id: string; created_by: string | null; ct: string; v: unknown }[];
      const page = rows.slice(0, i.limit);
      const pids = q.input === "user" ? page.flatMap((r) => userIdsOf(r.v)) : [];
      const names = await userNames(ctx.db, [...page.map((r) => r.created_by).filter((x): x is string => !!x), ...pids]);
      const answers = page.map((r) => ({ row_id: r.id, name: r.created_by ? (names.get(r.created_by) ?? null) : null, value: q.input === "user" ? personValue(r.v, names) : r.v, created_at: new Date(r.ct).toISOString() }));
      const last = page[page.length - 1];
      return { ...stat, total: stat.answered, answers, next_cursor: rows.length > i.limit && last ? `${last.ct}|${last.id}` : null };
    },
  }),

  defineQuery({
    name: "form.response.get",
    summary: "Một phản hồi: người điền, ngày, mọi câu (kể cả câu bỏ trống) theo thứ tự đọc; bài kiểm tra có điểm và từng câu đúng/sai, đáp án đúng.",
    description: "Chỉ chủ form. Điểm lấy từ `form_scores` (không chấm lại). `correct` là null khi câu chấm tay chưa chấm hoặc câu không chấm điểm.",
    permission: "form:form:create",
    aiAllowed: true,
    menu: "form",
    input: z.object({ form_id: Id, row_id: Id }),
    output: z.object({
      row_id: Id,
      name: z.string().nullable(),
      created_at: z.string(),
      quiz: z.object({ score: z.number(), max: z.number(), result: z.string().nullable(), pending: z.boolean(), attempt: z.number().int(), graded_at: z.string().nullable() }).nullable(),
      items: z.array(z.object({ question_id: z.string(), index: z.number().int(), section: z.string().nullable(), label: z.string(), input: z.string(), value: z.unknown(), correct: z.boolean().nullable().optional(), points: z.number().nullable().optional(), max: z.number().nullable().optional(), expected: z.unknown().optional() })),
    }),
    http: { method: "GET", path: "/forms/:form_id/responses/:row_id" },
    handler: async (ctx, i) => {
      const f = await formOf(ctx.db, i.form_id);
      if (f.ownerId !== ctx.actor.userId) throw new AppError("not_found", "Không tìm thấy form.");
      const live = await liveQuestions(ctx.db, f);
      const { acc, schema } = await ownerAccess(ctx, f);
      const row = (await getRow(ctx.db, acc, schema, i.row_id, { labels: true })) as unknown as { id: string; created_at: string | Date; created_by?: string | null; data: Record<string, unknown> };
      const [sc] = (await ctx.db.execute(sql`/*scope:system*/ SELECT * FROM form_scores WHERE form_id = ${f.id}::uuid AND row_id = ${i.row_id}::uuid`)).rows as unknown as (ScoreRow | undefined)[];
      const quizCfg = sc ? ((await versionConfig(ctx.db, f.id, sc.form_version)) ?? live.pub) : live.pub;
      const quizOn = !!quizCfg.quiz?.enabled && !!sc;
      const byId = new Map((sc?.details ?? []).map((d) => [d.question_id, d]));
      const pids = live.qs.filter((q) => q.input === "user").flatMap((q) => userIdsOf(row.data[q.column_id!]));
      const names = await userNames(ctx.db, [...pids, ...(row.created_by ? [row.created_by] : [])]);
      const items = live.qs.map((q, n) => {
        const raw = row.data[q.column_id!] ?? null;
        const base = { question_id: q.id, index: n + 1, section: live.sec.get(q.id) ?? null, label: q.label, input: q.input, value: q.input === "user" ? personValue(raw, names) : raw };
        if (!quizOn) return base;
        const d = byId.get(q.id);
        const auto = isGraded(q) && !isManual(q) && q.answer !== undefined && q.answer !== null;
        return { ...base, correct: d?.correct ?? null, points: d ? round(d.points) : null, max: d?.max ?? null, expected: auto ? (labelValue(q, q.answer) ?? null) : null };
      });
      let quiz = null;
      if (quizOn && quizCfg.quiz?.enabled) {
        const sum = summarize(quizCfg.quiz, { score: sc!.score, max: sc!.max_score, pending: sc!.result === "pending", floorFailed: sc!.floor_failed });
        quiz = { score: sum.score, max: sum.max, result: RESULT_LABEL[sc!.result], pending: sc!.result === "pending", attempt: sc!.attempt_no, graded_at: iso(sc!.graded_at) };
      }
      return { row_id: row.id, name: row.created_by ? (names.get(row.created_by) ?? null) : null, created_at: new Date(row.created_at).toISOString(), quiz, items };
    },
  }),
];
