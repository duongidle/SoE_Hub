import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { FlowSchema, toActorRef, type Flow } from "@soe/shared";
import { automations, automationRuns, automationRunSteps, automationVersions, newId, type AutomationRow, type Db } from "@soe/db";
import { systemScope } from "../../auth/access";
import type { Config } from "../../config";
import type { SheetCell } from "../workspace/google/client";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { settingsOf, automationActor, canRunAs, runAsUser, type RunTrigger } from "./run-model";
import { nodeDef } from "./node-catalog";
import { fingerprintOf, headerHash, isBlankRow, lastColumn, loadSource, once, openSheet, readHeader, reasonOf, rowObject, SHEET_MAX_ROWS, SOURCE_FORBIDDEN, SOURCE_GONE, sourceUsable, type Memo, type Sheet, type SheetHeader } from "./sheet";

/**
 * The trigger "Có dòng mới trong Sheet" (design module13 16.4). Every minute a job looks at the automations that have it: an automation is asked every 5 minutes (a little apart from each other), and
 * automations on the same file, tab and person share the answers of one tick. Only rows added at the END count. Per automation one row of `automation_sheet_cursors` holds the mark: the last row handled
 * and what it looked like. A row runs when it is the same at two looks one minute apart (a row still being typed is let be). A run key `sheet:<epoch>:<row>` is unique per automation, so a row never runs
 * twice, even if two workers ask at once (a lease on the cursor row keeps them apart as well).
 */
export const POLL_MS = 5 * 60_000;
/** The second look at rows just found: one minute later. */
export const RECHECK_MS = 60_000;
/** A trigger that stopped (file gone, Google revoked...) is looked at again this often, and starts again by itself when the cause is fixed. */
export const ERROR_RETRY_MS = 30 * 60_000;
/** A worker that took a poll and died gives it up after this. */
const LEASE_MS = 2 * 60_000;
/** Rows one automation takes in one poll (design 16.4); the rest wait for the next. */
export const MAX_NEW_ROWS = 100;
/** Blank rows between rows are skipped; this many extra rows are asked for so a few blanks do not hide rows. */
const SLACK_ROWS = 40;
/** Failures that pass by themselves: look again at the next poll, no stop and no notice. */
const TRANSIENT = new Set(["sheet_busy", "sheet_network", "google_error"]);

interface CursorRow {
  automation_id: string;
  version_id: string;
  node_id: string;
  source_id: string;
  sheet_id: number;
  epoch: string;
  cursor: number;
  fingerprint: string;
  header_hash: string;
  pending: { row: number; fp: string }[];
  status: "ok" | "error";
  error_code: string | null;
  error_message: string | null;
  error_since: Date | null;
}
interface Sheeted {
  a: AutomationRow;
  versionId: string;
  flow: Flow;
  nodeId: string;
  sourceId: string;
  sheetId: number;
}

/** The active automations whose published flow has this trigger (one SQL, not a read of every automation). */
async function sheetAutomations(db: Db): Promise<Sheeted[]> {
  const rows = await db
    .select({ a: automations, v: automationVersions })
    .from(automations)
    .innerJoin(automationVersions, eq(automationVersions.id, automations.publishedVersionId))
    .where(and(systemScope(), eq(automations.status, "active"), isNull(automations.deletedAt), sql`EXISTS (SELECT 1 FROM jsonb_array_elements(${automationVersions.flow} -> 'nodes') n WHERE n ->> 'type' = 'trigger.sheet.row_added')`));
  const out: Sheeted[] = [];
  for (const r of rows) {
    const flow = FlowSchema.safeParse(r.v.flow);
    if (!flow.success) continue;
    const node = flow.data.nodes.find((n) => n.type === "trigger.sheet.row_added");
    const cfg = node ? nodeDef(node.type)!.config.safeParse(node.config) : null;
    if (!node || !cfg?.success) continue;
    const c = cfg.data as { source_id: string; sheet_id: number };
    out.push({ a: r.a, versionId: r.v.id, flow: flow.data, nodeId: node.id, sourceId: c.source_id, sheetId: c.sheet_id });
  }
  return out;
}

const jitter = (id: string): number => createHash("sha1").update(id).digest().readUInt16BE(0) % 30_000;
const at = (now: Date, ms: number): Date => new Date(now.getTime() + ms);

async function readCursor(db: Db, id: string): Promise<CursorRow | null> {
  const r = await db.execute(sql`SELECT * FROM automation_sheet_cursors WHERE /*scope:system*/ automation_id = ${id}::uuid`);
  return (r.rows[0] as CursorRow | undefined) ?? null;
}
/** The cursor of an automation that is due, with a lease on it: a second worker finds nothing to take. A cursor of another version, node, file or tab is dropped (the mark is taken again). */
async function claim(db: Db, s: Sheeted, now: Date): Promise<CursorRow | null> {
  const cur = await readCursor(db, s.a.id);
  if (cur && (cur.version_id !== s.versionId || cur.node_id !== s.nodeId || cur.source_id !== s.sourceId || cur.sheet_id !== s.sheetId)) {
    await db.execute(sql`DELETE FROM automation_sheet_cursors /*scope:system*/ WHERE automation_id = ${s.a.id}::uuid AND version_id = ${cur.version_id}::uuid`);
    return claim(db, s, now);
  }
  const lease = at(now, LEASE_MS).toISOString();
  if (!cur) {
    // cursor 0 = the mark is still to be taken (the first look)
    const r = await db.execute(sql`INSERT INTO automation_sheet_cursors (automation_id, version_id, node_id, source_id, sheet_id, epoch, cursor, fingerprint, header_hash, next_poll_at) /*scope:system*/
      VALUES (${s.a.id}::uuid, ${s.versionId}::uuid, ${s.nodeId}, ${s.sourceId}::uuid, ${s.sheetId}, ${randomUUID()}::uuid, 0, '', '', ${lease}::timestamptz) ON CONFLICT (automation_id) DO NOTHING RETURNING *`);
    return (r.rows[0] as CursorRow | undefined) ?? null;
  }
  const r = await db.execute(sql`UPDATE automation_sheet_cursors SET next_poll_at = ${lease}::timestamptz /*scope:system*/ WHERE automation_id = ${s.a.id}::uuid AND next_poll_at <= ${now.toISOString()}::timestamptz AND epoch = ${cur.epoch}::uuid RETURNING *`);
  return (r.rows[0] as CursorRow | undefined) ?? null;
}

interface Next {
  epoch: string;
  cursor: number;
  fingerprint: string;
  headerHash: string;
  pending: { row: number; fp: string }[];
  status: "ok" | "error";
  errorCode: string | null;
  errorMessage: string | null;
  errorSince: Date | null;
  pollAt: Date;
}
const keep = (c: CursorRow, pollAt: Date): Next => ({ epoch: c.epoch, cursor: c.cursor, fingerprint: c.fingerprint, headerHash: c.header_hash, pending: c.pending ?? [], status: c.status, errorCode: c.error_code, errorMessage: c.error_message, errorSince: c.error_since, pollAt });

/** Writes the new state; it only takes if the cursor is still the one this poll leased (same epoch). False = lost the lease, so nothing of this poll counts. */
async function save(tx: Pick<Db, "execute">, id: string, from: string, n: Next): Promise<boolean> {
  const r = await tx.execute(sql`UPDATE automation_sheet_cursors SET epoch = ${n.epoch}::uuid, cursor = ${n.cursor}, fingerprint = ${n.fingerprint}, header_hash = ${n.headerHash}, pending = ${JSON.stringify(n.pending)}::jsonb, status = ${n.status},
      error_code = ${n.errorCode}, error_message = ${n.errorMessage}, error_since = ${n.errorSince ? new Date(n.errorSince).toISOString() : null}::timestamptz, next_poll_at = ${n.pollAt.toISOString()}::timestamptz, updated_at = now() /*scope:system*/
    WHERE automation_id = ${id}::uuid AND epoch = ${from}::uuid RETURNING automation_id`);
  return r.rows.length > 0;
}

/** Everything from row 1 down, for taking the mark (the first look, rows removed above it). Never more than the limit of rows. */
async function readAll(s: Sheet, h: SheetHeader): Promise<SheetCell[][]> {
  const [all] = await s.api.sheetRead(s.token, s.src.fileId, [`${s.q}!A1:${lastColumn(h)}${SHEET_MAX_ROWS + 2}`]);
  const rows = all ?? [];
  if (rows.length > SHEET_MAX_ROWS + 1) throw Object.assign(new Error(`Trang tính có hơn ${SHEET_MAX_ROWS.toLocaleString("vi-VN")} dòng, quá giới hạn.`), { reason: "sheet_too_big" });
  return rows;
}
const lastFilled = (rows: SheetCell[][]): number => {
  for (let i = rows.length - 1; i >= 1; i--) if (!isBlankRow(rows[i]!)) return i + 1;
  return 1;
};

/** A trigger that cannot go on: stops (looked at again in half an hour) and says so once, in "Cần xử lý" and to the owner; the run that tells it is keyed by the epoch and the time it began. */
async function fail(db: Db, s: Sheeted, c: CursorRow, code: string, message: string, now: Date): Promise<void> {
  const since = c.status === "error" && c.error_since ? c.error_since : now;
  const first = c.status !== "error" || c.error_code !== code;
  const n = { ...keep(c, at(now, ERROR_RETRY_MS)), status: "error" as const, errorCode: code, errorMessage: message, errorSince: first ? now : since };
  if (!first) {
    await save(db, s.a.id, c.epoch, n);
    return;
  }
  const runId = newId();
  const trigger: RunTrigger = { kind: "sheet.row_added", node_id: s.nodeId, data: { error: code } };
  const wrote = await db.transaction(async (tx) => {
    if (!(await save(tx, s.a.id, c.epoch, n))) return false;
    const r = await tx.insert(automationRuns).values({ id: runId, automationId: s.a.id, versionId: s.versionId, triggerKey: `sheet-error:${c.epoch}:${now.getTime()}`, trigger, status: "failed", reason: message, startedAt: now, finishedAt: now }).onConflictDoNothing().returning({ id: automationRuns.id });
    if (r.length) await tx.insert(automationRunSteps).values({ runId, nodeId: s.nodeId, iteration: 0, status: "failed", error: { code, message }, attempts: 1, startedAt: now, finishedAt: now });
    return r.length > 0;
  });
  const to = runAsUser(s.a);
  if (wrote && to && settingsOf(s.a).notify_on_error !== "off") {
    await notify.send(db, {
      type: NOTIFICATION_TYPES.automationRunFailed, recipients: [to], actor: toActorRef(automationActor(s.a, { id: runId, chainDepth: 0 })), object: { type: "automation", id: s.a.id },
      sourceEventId: stableId("automation.sheet_failed", s.a.id, c.epoch, String(now.getTime())),
      render: () => ({ title: `Automation "${s.a.name}" không đọc được Google Sheet`, body: message.slice(0, 500), link: `/automation/${s.a.id}/runs/${runId}`, data: { automation_id: s.a.id, run_id: runId } }),
    }).catch(() => undefined);
  }
}

/** One poll of one automation. Returns the runs made. */
async function pollOne(db: Db, cfg: Config, s: Sheeted, c: CursorRow, now: Date, memo: Memo): Promise<number> {
  const normal = at(now, POLL_MS + jitter(s.a.id));
  if (!(await canRunAs(db, s.a))) {
    await save(db, s.a.id, c.epoch, keep(c, normal));
    return 0;
  }
  try {
    const src = await loadSource(db, s.sourceId);
    if (!src) return void (await fail(db, s, c, "sheet_source_gone", SOURCE_GONE, now)), 0;
    if (!sourceUsable(s.a, src)) return void (await fail(db, s, c, "sheet_source_forbidden", SOURCE_FORBIDDEN, now)), 0;
    const sheet = await openSheet(db, cfg, src, s.sheetId, memo);
    const header = await readHeader(sheet, memo);
    if (header.duplicates.length) return void (await fail(db, s, c, "sheet_column_duplicate", `Trang tính có cột trùng tên: ${header.duplicates.join(", ")}. Đổi tên ở dòng 1.`, now)), 0;
    const hash = headerHash(header);
    const ok = { ...keep(c, normal), status: "ok" as const, errorCode: null, errorMessage: null, errorSince: null };

    // Taking the mark: the first look, or row 1 changed (a column added, renamed): no row runs for what is there now.
    if (c.cursor === 0 || c.header_hash !== hash) {
      if (header.width === 0) return void (await save(db, s.a.id, c.epoch, { ...ok, headerHash: "" })), 0; // an empty sheet: nothing to read yet
      const rows = await readAll(sheet, header);
      const last = lastFilled(rows);
      await save(db, s.a.id, c.epoch, { ...ok, epoch: randomUUID(), cursor: last, fingerprint: fingerprintOf(rows[last - 1] ?? []), headerHash: hash, pending: [] });
      return 0;
    }

    // The new rows: the row at the mark (to tell it is still there) and the ones below it.
    const windowEnd = c.cursor + 1 + MAX_NEW_ROWS + SLACK_ROWS;
    const range = `${sheet.q}!A${c.cursor}:${lastColumn(header)}${windowEnd}`;
    // Automations on the same file, tab and person with the same mark share this read.
    const read = (r: string) => once(memo, `tail:${src.pickedBy}:${src.fileId}:${r}`, () => sheet.api.sheetRead(sheet.token, src.fileId, [r]));
    let rows = (await read(range))[0] ?? [];
    // Blank rows can fill the whole window with the new row further down. Google leaves the empty end out, so a window with nothing below the mark and a grid longer than the window is read again to the end of the grid (the cap of the sheet).
    if (rows.slice(1).every((r) => isBlankRow(r)) && sheet.tab.rowCount > windowEnd && fingerprintOf(rows[0] ?? []) === c.fingerprint) {
      rows = (await read(`${sheet.q}!A${c.cursor}:${lastColumn(header)}${Math.min(sheet.tab.rowCount, SHEET_MAX_ROWS + 2)}`))[0] ?? rows;
    }
    if (fingerprintOf(rows[0] ?? []) !== c.fingerprint) {
      // The row at the mark is not the one we left: rows were removed (or inserted) above it, or it was edited. Find where it went.
      const all = await readAll(sheet, header);
      let found = 0;
      for (let i = all.length - 1; i >= 1; i--) if (!isBlankRow(all[i]!) && fingerprintOf(all[i]!) === c.fingerprint) {
        found = i + 1;
        break;
      }
      const lastRow = lastFilled(all);
      const target = found || (lastRow >= c.cursor ? c.cursor : lastRow);
      const next = { ...ok, cursor: target, fingerprint: fingerprintOf(all[target - 1] ?? []), pending: [], pollAt: at(now, RECHECK_MS) };
      // Taking a smaller mark or one found elsewhere starts a new epoch: the keys of the earlier ones stay with them.
      await save(db, s.a.id, c.epoch, target === c.cursor ? next : { ...next, epoch: randomUUID() });
      return 0;
    }
    const found: { row: number; cells: SheetCell[]; fp: string }[] = [];
    rows.slice(1).forEach((cells, i) => {
      if (found.length < MAX_NEW_ROWS && !isBlankRow(cells)) found.push({ row: c.cursor + 1 + i, cells, fp: fingerprintOf(cells) });
    });
    if (found.length === 0) {
      await save(db, s.a.id, c.epoch, { ...ok, pending: [] });
      return 0;
    }
    // A row runs when it is the same as at the last look; the rows after the first one that still changes wait.
    const seen = new Map((c.pending ?? []).map((p) => [p.row, p.fp]));
    let stable = 0;
    while (stable < found.length && seen.get(found[stable]!.row) === found[stable]!.fp) stable++;
    const run = found.slice(0, stable);
    const rest = found.slice(stable);
    const fresh = rest.some((r) => !seen.has(r.row));
    const nextState: Next = {
      ...ok,
      cursor: run.length ? run[run.length - 1]!.row : c.cursor,
      fingerprint: run.length ? run[run.length - 1]!.fp : c.fingerprint,
      pending: rest.map((r) => ({ row: r.row, fp: r.fp })),
      pollAt: rest.length ? at(now, fresh || found.length === MAX_NEW_ROWS ? RECHECK_MS : POLL_MS) : found.length === MAX_NEW_ROWS ? at(now, RECHECK_MS) : normal,
    };
    return await db.transaction(async (tx) => {
      if (!(await save(tx, s.a.id, c.epoch, nextState))) return 0;
      let made = 0;
      for (let i = 0; i < run.length; i += 100) {
        const values = run.slice(i, i + 100).map((r) => {
          const trigger: RunTrigger = { kind: "sheet.row_added", node_id: s.nodeId, data: { row_number: r.row, row: rowObject(header, r.cells) } };
          return { id: newId(), automationId: s.a.id, versionId: s.versionId, triggerKey: `sheet:${c.epoch}:${r.row}`, trigger, status: "queued", recordKey: null };
        });
        made += (await tx.insert(automationRuns).values(values).onConflictDoNothing().returning({ id: automationRuns.id })).length;
      }
      return made;
    });
  } catch (e) {
    const reason = reasonOf(e) ?? (e as { reason?: string }).reason ?? "google_error";
    if (TRANSIENT.has(reason)) {
      await save(db, s.a.id, c.epoch, keep(c, normal)).catch(() => undefined);
      return 0;
    }
    const message = e instanceof Error ? e.message : "Không đọc được Google Sheet.";
    await fail(db, s, c, reason, message, now);
    return 0;
  }
}

/**
 * The job (every minute): each automation with the trigger whose time has come is asked once. Cursors of automations that are no longer active are dropped, so switching on again takes the mark again.
 * Returns the number of runs queued.
 */
export async function runSheetTick(db: Db, cfg: Config, now = new Date()): Promise<number> {
  const list = await sheetAutomations(db);
  await db.execute(sql`DELETE FROM automation_sheet_cursors c /*scope:system*/ WHERE NOT (c.automation_id = ANY(${`{${list.map((x) => x.a.id).join(",")}}`}::uuid[]))`);
  if (list.length === 0) return 0;
  const due = await db.execute(sql`SELECT automation_id FROM automation_sheet_cursors /*scope:system*/ WHERE next_poll_at <= ${now.toISOString()}::timestamptz`);
  const dueIds = new Set((due.rows as { automation_id: string }[]).map((r) => r.automation_id));
  const memo: Memo = new Map();
  let made = 0;
  for (const s of list) {
    const known = await readCursor(db, s.a.id);
    if (known && !dueIds.has(s.a.id) && known.version_id === s.versionId) continue;
    const c = await claim(db, s, now);
    if (!c) continue;
    made += await pollOne(db, cfg, s, c, now, memo);
  }
  return made;
}
