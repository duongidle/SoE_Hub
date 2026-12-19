import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import type { Executor } from "@soe/db";
import { decrypt } from "../../auth/crypto";
import { assertOutboundAllowed, OutboundBlockedError } from "../../core/outbound";
import { safeFetch, SafeFetchError, type SafeFetchOptions, type SafeFetchResult } from "../../core/safe-fetch";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { readSetting, registerSettings, type SettingDef } from "../system/settings-catalog";
import type { ExternalSource, Question } from "./config";
import { isEmptyAnswer } from "./config";
import { buildRequest, coerce, detectListPath, getPath, hostOf, listFields, RequestError, type FoundField, type ParamValue } from "./external-request";
import type { RunOpts, SourceItem, SourceRun } from "./sources";
import { stableJson, type FormRow } from "./shared";

/**
 * Running an "API bên ngoài" source of a form (design module7 2.5, 7S-4). The ONE place a form calls out:
 *  - the address is built by `external-request.ts` (an answer only reaches a value, never the domain, a name or the key);
 *  - the call goes through `core/safe-fetch.ts` (the same guard as the HTTP node of Automation: internal addresses refused on the address the socket really uses and at every redirect;
 *    https and port 443 only; 10 seconds; 1 MB; at most 3 redirects);
 *  - the key is decrypted here, put in ONE header or URL parameter, and dropped when a redirect leaves the domain. It is never logged, returned, or put in an error.
 */

type Db = { db: Executor };

/** Knobs the tests move; a feature never does. */
export const EXTERNAL = { cacheMs: 60_000, cacheEntries: 100, cacheBytes: 32 * 1024 * 1024, perForm: 4, global: 20,
  /** External calls made while the caller holds a database transaction (the check at submit): few, so they can never use up the pool (10 connections). */
  heldMax: 3, failNotifyAfter: 5, timeoutMs: 10_000, maxBytes: 1024 * 1024, maxItems: 5000 };

export const EXTERNAL_SETTING = {
  key: "form.external_enabled",
  label: "Cho form gọi API bên ngoài",
  description: "Tắt thì mọi nguồn \"API bên ngoài\" của form báo lỗi, không gọi ra ngoài. Nguồn Datahub và API nội bộ không bị ảnh hưởng.",
  schema: z.boolean(),
  default: true,
} satisfies SettingDef<boolean>;
registerSettings(EXTERNAL_SETTING);

let authSecret = "";
let appEnv: "prod" | "test" | undefined;
/** The secret that opens the keys and the kind of instance (the test instance never calls out); set once when the form operations are built. */
export const setExternalRuntime = (r: { authSecret: string; appEnv?: "prod" | "test" }): void => {
  authSecret = r.authSecret;
  appEnv = r.appEnv;
};

type Transport = (url: string, o: SafeFetchOptions) => Promise<SafeFetchResult>;
let transport: Transport = safeFetch;
/**
 * Tests only: replaces the function that calls out (a fake server on localhost cannot pass the guard). Refuses to run unless the test runner is present and the process is not production,
 * so a running server can never switch the guard off.
 */
export function setExternalTransportForTests(t: Transport | null): void {
  if (process.env.NODE_ENV === "production" || !process.env.VITEST) throw new Error("setExternalTransportForTests is for tests only.");
  transport = t ?? safeFetch;
}

const fail = (reason: string, message: string): never => {
  throw new AppError("validation_error", message, { reason });
};

/** What the call itself looked like, for "Gọi thử": filled in as the call goes on (also when it fails after the answer came). */
export interface CallMeta {
  called: boolean;
  http_status: number | null;
  duration_ms: number | null;
  content_type: string | null;
  body_preview: string | null;
  /** What the answer is: empty, a web page, text, or JSON. */
  body_kind: "empty" | "html" | "text" | "json" | null;
}
const PREVIEW_CHARS = 2000;
/** The answer as plain text for the owner: the first ~2000 characters, JSON laid out, every copy of the key replaced. Shown as text only, never kept or logged. */
function previewOf(raw: string, json: unknown, isJson: boolean, secrets: string[]): string {
  let text = raw;
  if (isJson) {
    try {
      text = JSON.stringify(json, null, 2);
    } catch {
      text = raw;
    }
  }
  const cut = text.length > PREVIEW_CHARS ? text.slice(0, PREVIEW_CHARS) + "\n…" : text;
  return scrub(cut, secrets);
}
const kindOf = (raw: string, contentType: string): CallMeta["body_kind"] => (raw.trim() === "" ? "empty" : /html/i.test(contentType) || /^\s*<(!doctype|html)/i.test(raw) ? "html" : "text");
/** The words for a failed call, short, the same in the test box and in the owner's notice. */
export const NOT_JSON_WORDS = "Phản hồi không đúng định dạng. Yêu cầu: JSON";
export const NO_DATA_WORDS = "Không tìm thấy dữ liệu trong phản hồi";
export const EMPTY_WORDS = "Không có kết quả phù hợp với giá trị mẫu";
export const notJsonMessage = (_kind: CallMeta["body_kind"]): string => NOT_JSON_WORDS;
export const statusWords = (n: number): string =>
  n === 401 || n === 403 ? "Key không hợp lệ hoặc không đủ quyền" : n === 404 ? "Không tìm thấy địa chỉ API" : n === 429 ? "API đang giới hạn lượt gọi. Thử lại sau" : n >= 500 ? "Máy chủ API gặp lỗi" : n >= 400 ? "Yêu cầu bị từ chối" : "API trả mã " + n;

// ---------------------------------------------------------------------------------------------
// the key
// ---------------------------------------------------------------------------------------------

export interface CredentialRow {
  id: string;
  formId: string;
  name: string;
  host: string;
  sendIn: "header" | "query";
  paramName: string;
  prefix: string;
  secretEnc: string;
  masked: string;
  updatedAt: Date;
}
export async function loadCredential(db: Executor, formId: string, id: string): Promise<CredentialRow | null> {
  const r = await db.execute(sql`/*scope:system*/ SELECT id, form_id, name, host, send_in, param_name, prefix, secret_enc, masked, updated_at FROM form_source_credentials WHERE id = ${id}::uuid AND form_id = ${formId}::uuid`);
  const x = r.rows[0] as Record<string, unknown> | undefined;
  return x ? { id: x.id as string, formId: x.form_id as string, name: x.name as string, host: x.host as string, sendIn: x.send_in as "header" | "query", paramName: x.param_name as string, prefix: x.prefix as string, secretEnc: x.secret_enc as string, masked: x.masked as string, updatedAt: new Date(x.updated_at as string) } : null;
}

// ---------------------------------------------------------------------------------------------
// the call: limits, cache, one call for identical requests
// ---------------------------------------------------------------------------------------------

const perForm = new Map<string, number>();
let inFlightTotal = 0;
let heldNow = 0;
const cache = new Map<string, { items: unknown[]; bytes: number; at: number }>();
let cacheSize = 0;
const sharing = new Map<string, Promise<unknown[]>>();
const failures = new Map<string, number>();

export function resetExternalState(): void {
  perForm.clear();
  inFlightTotal = 0;
  heldNow = 0;
  cache.clear();
  cacheSize = 0;
  sharing.clear();
  failures.clear();
}

function remember(key: string, items: unknown[], bytes: number): void {
  if (bytes > EXTERNAL.cacheBytes / 4) return;
  const old = cache.get(key);
  if (old) cacheSize -= old.bytes;
  cache.set(key, { items, bytes, at: Date.now() });
  cacheSize += bytes;
  for (const [k, v] of cache) {
    if (cache.size <= EXTERNAL.cacheEntries && cacheSize <= EXTERNAL.cacheBytes && Date.now() - v.at < EXTERNAL.cacheMs) break;
    cache.delete(k);
    cacheSize -= v.bytes;
  }
}

/** Removes the key (and the key with its prefix) from a text that is about to be shown. */
const scrub = (text: string, secrets: string[]): string => secrets.filter((s) => s.length >= 4).reduce((t, s) => t.split(s).join("••••"), text);

const scrubJson = (v: unknown, secrets: string[], depth = 0): unknown =>
  typeof v === "string" ? scrub(v, secrets) : depth > 30 || v === null || typeof v !== "object" ? v : Array.isArray(v) ? v.map((x) => scrubJson(x, secrets, depth + 1)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubJson(x, secrets, depth + 1)]));

interface Called {
  json: unknown;
  bytes: number;
}

/** One call over the network (no cache): the key, the guard, the limits, the answer as JSON. Every failure is an `AppError` with a reason and a message without the key. */
async function callApi(ctx: Db, f: FormRow, s: ExternalSource, values: Record<string, ParamValue>, meta?: CallMeta): Promise<Called> {
  if (!(await readSetting(ctx.db, EXTERNAL_SETTING))) fail("source_off", "Admin đã tắt việc gọi API bên ngoài.");
  try {
    assertOutboundAllowed({ APP_ENV: appEnv }, "form không gọi API bên ngoài");
  } catch (e) {
    if (e instanceof OutboundBlockedError) fail("outbound_blocked", e.message);
    throw e;
  }
  let req;
  try {
    req = buildRequest(s, values);
  } catch (e) {
    if (e instanceof RequestError) fail("param_invalid", "Giá trị tra cứu chưa hợp lệ.");
    throw e;
  }
  const secrets: string[] = [];
  const opts: SafeFetchOptions = { method: req.method, headers: req.headers, body: req.body, timeoutMs: EXTERNAL.timeoutMs, maxBytes: EXTERNAL.maxBytes, maxRedirects: 3, httpsOnly: true };
  opts.headers = { ...req.headers, "user-agent": "SoE-Hub-Form/1" };
  if (s.credential_id) {
    const c = await loadCredential(ctx.db, f.id, s.credential_id);
    if (!c) return fail("credential_missing", "Key của nguồn đã bị xoá. Nhập lại key.");
    if (c.host !== hostOf(s.url)) return fail("credential_host", "Địa chỉ đã đổi sang tên miền khác với tên miền của key nên key không được gửi. Nhập lại key cho tên miền mới.");
    if (!authSecret) return fail("source_invalid", "Chưa có khoá để mở key.");
    let secret: string;
    try {
      secret = decrypt(authSecret, c.secretEnc);
    } catch {
      return fail("credential_missing", "Không mở được key đã lưu. Nhập lại key.");
    }
    const value = c.prefix + secret;
    secrets.push(secret, value);
    if (c.sendIn === "header") {
      opts.headers[c.paramName.toLowerCase()] = value;
      opts.secretHeaders = [c.paramName];
    } else {
      req.url.searchParams.set(c.paramName, value);
      opts.secretQuery = c.paramName;
    }
  }
  if ((perForm.get(f.id) ?? 0) >= EXTERNAL.perForm || inFlightTotal >= EXTERNAL.global) fail("source_busy", "API đang bận, thử lại sau ít giây.");
  perForm.set(f.id, (perForm.get(f.id) ?? 0) + 1);
  inFlightTotal++;
  try {
    let res: SafeFetchResult;
    const t0 = Date.now();
    try {
      res = await transport(req.url.toString(), opts);
    } catch (e) {
      if (e instanceof SafeFetchError) {
        const reason = e.code === "blocked_address" || e.code === "invalid_url" ? "api_blocked" : e.code === "timeout" ? "api_timeout" : e.code === "too_large" ? "api_too_large" : e.code === "too_many_redirects" ? "api_redirects" : "api_network";
        const words: Record<string, string> = { api_blocked: "Địa chỉ không được phép", api_timeout: "API không phản hồi sau 10 giây", api_network: "Không kết nối được tới máy chủ", api_too_large: "Phản hồi quá lớn (trên 1 MB)", api_redirects: "Địa chỉ chuyển hướng quá nhiều lần" };
        return fail(reason, words[reason] ?? scrub(e.message, secrets));
      }
      return fail("api_network", "Không gọi được API.");
    }
    const raw = res.body.toString("utf8");
    const ctype = res.headers["content-type"] ?? "";
    // JSON by its type, or by its look when the other side says "text/plain" for a JSON answer
    let parsed: { ok: true; json: unknown } | { ok: false } = { ok: false };
    if (/json/i.test(ctype) || /^\s*[[{]/.test(raw)) {
      try {
        parsed = { ok: true, json: JSON.parse(raw) };
      } catch {
        parsed = { ok: false };
      }
    }
    if (meta) {
      meta.called = true;
      meta.http_status = res.status;
      meta.duration_ms = Date.now() - t0;
      meta.content_type = ctype || null;
      meta.body_kind = parsed.ok ? "json" : kindOf(raw, ctype);
      meta.body_preview = previewOf(raw, parsed.ok ? parsed.json : null, parsed.ok, secrets);
    }
    if (res.status < 200 || res.status >= 300) return fail("api_status", statusWords(res.status));
    if (!parsed.ok) return fail("api_not_json", notJsonMessage(kindOf(raw, ctype)));
    // an API that sends the key back must not put it in the results or in the samples either
    return { json: secrets.length ? scrubJson(parsed.json, secrets) : parsed.json, bytes: res.body.length };
  } finally {
    inFlightTotal--;
    const n = (perForm.get(f.id) ?? 1) - 1;
    if (n <= 0) perForm.delete(f.id);
    else perForm.set(f.id, n);
  }
}

/** Counts a failure of the API itself (not of the setting); the fifth in a row tells the owner, at most once a day for a source. */
async function countFailure(ctx: Db, f: FormRow, s: ExternalSource, e: unknown): Promise<void> {
  const reason = e instanceof AppError ? (e.details as { reason?: string } | undefined)?.reason ?? "" : "";
  if (!["api_status", "api_timeout", "api_network", "api_too_large", "api_not_json", "api_list_missing", "api_redirects"].includes(reason)) return;
  const key = f.id + ":" + s.id;
  const n = (failures.get(key) ?? 0) + 1;
  failures.set(key, n);
  if (n < EXTERNAL.failNotifyAfter) return;
  failures.set(key, 0);
  await notify
    .send(ctx.db as never, {
      type: NOTIFICATION_TYPES.formSourceFailing,
      recipients: [f.ownerId],
      actor: null,
      object: { type: "form", id: f.id },
      sourceEventId: stableId("form.source.failing", f.id, s.id, String(Math.floor(Date.now() / 86_400_000))),
      render: () => ({ title: "API bên ngoài của form báo lỗi liên tiếp", body: "Nguồn \"" + s.name + "\" của form \"" + f.name + "\" lỗi " + EXTERNAL.failNotifyAfter + " lần liên tiếp: " + (e as AppError).message, link: "/form/" + f.id, data: { form_id: f.id, source_id: s.id } }),
    })
    .catch(() => undefined);
}

/** The list of results for these values: from the cache (60 seconds), or from the call that is already running for the same request, or from a new call. */
async function itemsFor(ctx: Db, f: FormRow, s: ExternalSource, values: Record<string, ParamValue>, held: boolean): Promise<unknown[]> {
  const cred = s.credential_id ? await loadCredential(ctx.db, f.id, s.credential_id) : null;
  const key = createHash("sha256").update(stableJson({ f: f.id, v: f.publishedVersion, s, c: cred ? [cred.id, cred.updatedAt.getTime()] : null, p: values })).digest("hex");
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < EXTERNAL.cacheMs) return hit.items;
  // A caller that holds a transaction (the check at submit) waits on the network with a connection in its hand: only a few may, the rest are told the source is busy.
  if (held) {
    if (heldNow >= EXTERNAL.heldMax) fail("source_busy", "API đang bận, thử lại sau ít giây.");
    heldNow++;
  }
  try {
    return await sharedCall(ctx, f, s, values, key);
  } finally {
    if (held) heldNow--;
  }
}

async function sharedCall(ctx: Db, f: FormRow, s: ExternalSource, values: Record<string, ParamValue>, key: string): Promise<unknown[]> {
  const running = sharing.get(key);
  if (running) return running;
  const p = (async () => {
    try {
      const { json, bytes } = await callApi(ctx, f, s, values);
      const at = getPath(json, s.list_path);
      if (at === undefined || at === null) return fail("api_list_missing", NO_DATA_WORDS);
      const items = (Array.isArray(at) ? at : [at]).slice(0, EXTERNAL.maxItems);
      // a number or a text where results should be: there is no list (an object alone is one result)
      if (items.some((x) => x === null || typeof x !== "object")) return fail("api_list_missing", NO_DATA_WORDS);
      failures.delete(f.id + ":" + s.id);
      remember(key, items, bytes);
      return items;
    } catch (e) {
      await countFailure(ctx, f, s, e);
      throw e;
    }
  })();
  sharing.set(key, p);
  try {
    return await p;
  } finally {
    sharing.delete(key);
  }
}

// ---------------------------------------------------------------------------------------------
// running a source
// ---------------------------------------------------------------------------------------------

const optionLabel = (q: Question, v: unknown): string => String((q.options ?? []).find((o) => o.id === v)?.label ?? v);
function answerValue(q: Question, v: unknown): ParamValue {
  if (Array.isArray(v)) return v.map((x) => optionLabel(q, x)).join(",");
  if (typeof v === "number" || typeof v === "boolean") return v;
  return q.input === "single_select" ? optionLabel(q, v) : String(v);
}

/** The values of the parameters of a source: fixed ones, and the answers of the questions that feed it (missing = the required questions still empty). */
function valuesOf(s: ExternalSource, questions: Map<string, Question>, answers: Record<string, unknown>): { values: Record<string, ParamValue>; missing: string[] } {
  const values: Record<string, ParamValue> = {};
  const missing: string[] = [];
  for (const p of s.params) {
    if (p.question_id) {
      const q = questions.get(p.question_id);
      if (!q) return fail("source_invalid", "Tham số của API không hợp lệ.");
      const a = answers[q.id];
      if (isEmptyAnswer(a)) {
        if (p.required) missing.push(q.id);
        continue;
      }
      values[p.name] = answerValue(q, a);
    } else if (p.value !== undefined) values[p.name] = p.value;
  }
  return { values, missing };
}

export interface ExternalRun {
  questions: Map<string, Question>;
  answers: Record<string, unknown>;
  o: RunOpts;
  keys: Set<string>;
  offset: number;
}

/** The id of a result as text, or null when the API gave none. */
const idOf = (s: ExternalSource, it: unknown): string | null => {
  if (!s.id_path) return null;
  const v = getPath(it, s.id_path);
  return typeof v === "string" || typeof v === "number" ? String(v) : null;
};

export async function runExternal(ctx: Db, f: FormRow, s: ExternalSource, r: ExternalRun): Promise<SourceRun> {
  const { values, missing } = valuesOf(s, r.questions, r.answers);
  if (missing.length) return { status: "incomplete", missing };
  const list = await itemsFor(ctx, f, s, values, r.o.held === true);
  const wanted = s.fields.filter((x) => r.o.all || r.keys.has(x.key));
  const shown = (it: unknown, fl: ExternalSource["fields"][number]): unknown => coerce(fl.type, getPath(it, fl.path));
  let rows = list.map((it, i) => ({ it, id: idOf(s, it), n: i }));
  if (r.o.only !== undefined) rows = rows.filter((x) => x.id !== null && x.id === r.o.only);
  if (r.o.match) {
    const fl = s.fields.find((x) => x.key === r.o.match!.key);
    if (!fl) return fail("source_invalid", "Trường của nguồn không dùng được.");
    rows = rows.filter((x) => {
      const v = shown(x.it, fl);
      return (Array.isArray(v) ? v.join(", ") : String(v ?? "")) === r.o.match!.value;
    });
  }
  const total = rows.length;
  const limit = Math.min(s.limit, 500);
  const page = rows.slice(r.offset, r.offset + limit);
  const items: SourceItem[] = page.map((x) => ({ id: x.id ?? "~" + x.n, values: Object.fromEntries(wanted.map((fl) => [fl.key, shown(x.it, fl)])) }));
  return {
    status: "ok",
    items,
    fields: wanted.map((fl) => ({ key: fl.key, label: fl.label || fl.key, type: fl.type })),
    total,
    next_cursor: r.o.match || r.offset + limit >= total ? null : String(r.offset + limit),
  };
}

// ---------------------------------------------------------------------------------------------
// "Gọi thử"
// ---------------------------------------------------------------------------------------------

export interface ProbeResult extends CallMeta {
  status: "ok" | "error";
  reason: string | null;
  message: string | null;
  list_path: string | null;
  total: number | null;
  /** list: many results; object: the answer is one result; empty: a list with nothing in it; no_list: JSON without results; not_json: text, a page, or nothing. */
  data: "list" | "object" | "empty" | "no_list" | "not_json" | null;
  fields: (FoundField & { label: string })[];
  warnings: string[];
}

/** Calls the API once with sample values and reads its shape: the list of results and every field (nested ones as `a.b`), with a guessed type and a few sample values. Never cached, never counted as a failure. */
export async function probeExternal(ctx: Db, f: FormRow, s: ExternalSource, samples: Record<string, ParamValue>): Promise<ProbeResult> {
  const values: Record<string, ParamValue> = {};
  for (const p of s.params) {
    const v = p.value !== undefined ? p.value : samples[p.name];
    if (v !== undefined && v !== "") values[p.name] = v;
  }
  const warnings: string[] = [];
  const meta: CallMeta = { called: false, http_status: null, duration_ms: null, content_type: null, body_preview: null, body_kind: null };
  const base = { list_path: null, total: null, data: null, fields: [], warnings };
  try {
    const { json } = await callApi(ctx, f, s, values, meta);
    const path = s.list_path !== "" && getPath(json, s.list_path) !== undefined ? s.list_path : detectListPath(json) ?? (json !== null && typeof json === "object" && !Array.isArray(json) ? "" : null);
    if (path === null) return { ...meta, status: "error", reason: "api_list_missing", message: NO_DATA_WORDS, ...base, data: "no_list" };
    const at = getPath(json, path);
    const items = Array.isArray(at) ? at : [at];
    if (items.length === 0) return { ...meta, status: "ok", reason: null, message: EMPTY_WORDS, ...base, list_path: path, total: 0, data: "empty" };
    if (items.some((x) => x === null || typeof x !== "object")) return { ...meta, status: "error", reason: "api_list_missing", message: NO_DATA_WORDS, ...base, data: "no_list" };
    const found = listFields(items);
    if (!found.some((x) => /(^|\.)(id|ma|code|uuid)$/i.test(x.path))) warnings.push("Không thấy trường nào giống mã (id, ma, code): nếu không chọn trường mã thì câu \"Khoá\" chỉ khoá trên giao diện.");
    return { ...meta, status: "ok", reason: null, message: null, list_path: path, total: items.length, data: Array.isArray(at) ? "list" : "object", fields: found.map((x) => ({ ...x, label: x.path.split(".").pop()! })), warnings };
  } catch (e) {
    if (e instanceof AppError && e.code === "validation_error") {
      const reason = (e.details as { reason?: string } | undefined)?.reason ?? "source_invalid";
      return { ...meta, status: "error", reason, message: e.message, ...base, data: reason === "api_not_json" ? "not_json" : null };
    }
    throw e;
  }
}

/** The questions of the form that go out to the domain of this source (the answers of the people leave the system). */
export const sentQuestionIds = (s: ExternalSource): string[] => s.params.flatMap((p) => (p.question_id ? [p.question_id] : []));
