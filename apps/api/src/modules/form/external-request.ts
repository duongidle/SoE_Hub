/**
 * The request of an "API bên ngoài" source, built from a template and the answers of the person (design module7 2.5, 7S-4). Pure functions, no network, no database.
 *
 * What an answer may reach: the VALUE of a URL parameter, a VALUE inside the JSON body, or one SEGMENT of the path (percent-encoded). Never the domain, the name of a header,
 * the name of a parameter, a key of the body or the key of the API. The body is built as a value tree and serialised, never glued together as text.
 * Nothing here imports the config of a form (the schema calls this file).
 */

export const PARAM_NAME = /^[a-z][a-z0-9_]{0,39}$/;
const PLACEHOLDER = /\{([a-z][a-z0-9_]{0,39})\}/g;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
const STATIC_SEGMENT = /^[A-Za-z0-9._~%!$&'()*+,;=:@-]*$/;
const NAME_TOKEN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,60}$/;
const QUERY_NAME = /^[A-Za-z0-9_.\-[\]]{1,60}$/;
/** A header that is a key, a session or a routing header: the owner sets keys through "Gắn key", never as a plain header. */
const FORBIDDEN_HEADER = /^(host|content-length|transfer-encoding|connection|upgrade|proxy-.*|te|trailer|cookie|set-cookie|authorization|x-forwarded-.*|forwarded)$|auth|key|token|secret|password|signature|session|credential/i;
export const MAX_VALUE = 300;

const HOP_HEADERS = /^(host|content-length|transfer-encoding|connection|upgrade|te|trailer|proxy-.*|x-forwarded-.*|forwarded|accept|content-type|user-agent)$/i;
/** A problem with the name under which a key is sent (a header or a URL parameter); null = fine. */
export function credentialNameProblem(sendIn: "header" | "query", name: string): string | null {
  if (sendIn === "header") return !NAME_TOKEN.test(name) || HOP_HEADERS.test(name) ? "Tên header không hợp lệ." : null;
  return QUERY_NAME.test(name) ? null : "Tên tham số URL không hợp lệ.";
}
export const PATH_PATH = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;

export interface ExternalTemplate {
  url: string;
  method: "GET" | "POST";
  query: { name: string; value: string }[];
  headers: { name: string; value: string }[];
  body?: unknown;
  params: { name: string }[];
}

/** The pieces of a URL template: the host (no placeholder, never an IP) and the segments of the path. Null + a message when the template is not acceptable. */
export function parseTarget(url: string): { host: string; segments: string[] } | string {
  const m = /^https:\/\/([^/?#:@\s]+)(?::443)?(\/[^?#\s]*)?$/i.exec(url.trim());
  if (!m) return "Địa chỉ phải dạng https://tên-miền/đường-dẫn (cổng 443, không có ? hay #, không có tên đăng nhập).";
  const host = m[1]!.toLowerCase();
  if (host.includes("{")) return "Tên miền không được chèn câu trả lời.";
  if (!HOST.test(host) || /^[0-9.]+$/.test(host)) return "Dùng tên miền (ví dụ api.congty.vn), không dùng địa chỉ IP hay tên nội bộ.";
  const path = m[2] ?? "";
  const segments = path === "" ? [] : path.slice(1).split("/");
  for (const seg of segments) {
    const stat = seg.replace(PLACEHOLDER, "");
    if (stat.includes("{") || stat.includes("}")) return "Dấu { } trong đường dẫn phải là tên tham số, ví dụ {ma_khach}.";
    if (!STATIC_SEGMENT.test(stat)) return "Đường dẫn có ký tự không hợp lệ.";
    let dec = stat;
    try {
      dec = decodeURIComponent(stat);
    } catch {
      return "Đường dẫn có ký tự % không hợp lệ.";
    }
    if (!seg.includes("{") && /^\.{1,2}$/.test(dec)) return "Đường dẫn không được có đoạn . hay ..";
    if (dec.includes("/") || dec.includes("\\")) return "Đường dẫn không được mã hoá dấu / hay \\.";
  }
  return { host, segments };
}

export const hostOf = (url: string): string | null => {
  const t = parseTarget(url);
  return typeof t === "string" ? null : t.host;
};

const namesIn = (s: string): string[] => [...s.matchAll(PLACEHOLDER)].map((x) => x[1]!);

function walkBody(v: unknown, depth: number, used: string[], out: string[], size: { n: number }): void {
  size.n += 1;
  if (depth > 6) return void out.push("Thân yêu cầu lồng quá 6 tầng.");
  if (size.n > 300) return void out.push("Thân yêu cầu có quá nhiều phần tử.");
  if (typeof v === "string") {
    used.push(...namesIn(v));
    if (/[{}]/.test(v.replace(PLACEHOLDER, ""))) out.push("Dấu { } trong thân yêu cầu phải là tên tham số.");
  } else if (Array.isArray(v)) v.forEach((x) => walkBody(x, depth + 1, used, out, size));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (k.includes("{") || k.includes("}") || k === "__proto__") out.push("Tên khoá trong thân yêu cầu không được chèn câu trả lời.");
      walkBody(x, depth + 1, used, out, size);
    }
  } else if (v !== null && typeof v !== "number" && typeof v !== "boolean") out.push("Thân yêu cầu chỉ gồm JSON.");
}

/** Everything wrong with the template (empty = fine). Used by the schema, so a form that is saved can always be run. */
export function templateProblems(t: ExternalTemplate): string[] {
  const out: string[] = [];
  const target = parseTarget(t.url);
  if (typeof target === "string") out.push(target);
  const declared = new Set(t.params.map((p) => p.name));
  const used: string[] = [];
  if (typeof target !== "string") for (const seg of target.segments) used.push(...namesIn(seg));
  for (const q of t.query) {
    if (!QUERY_NAME.test(q.name)) out.push("Tên tham số URL \"" + q.name + "\" không hợp lệ.");
    used.push(...namesIn(q.value));
    if (q.value.replace(PLACEHOLDER, "").match(/[{}]/)) out.push("Dấu { } trong giá trị tham số URL phải là tên tham số.");
  }
  for (const h of t.headers) {
    if (!NAME_TOKEN.test(h.name)) out.push("Tên header \"" + h.name + "\" không hợp lệ.");
    else if (FORBIDDEN_HEADER.test(h.name)) out.push("Header \"" + h.name + "\" là header chứa key hoặc điều khiển kết nối: dùng \"Gắn key\".");
    if (/[\r\n]/.test(h.value)) out.push("Giá trị header không được xuống dòng.");
    if (/^(bearer|basic|token)\s/i.test(h.value.trim())) out.push("Header \"" + h.name + "\" trông như một key: dùng \"Gắn key\".");
    if (h.value.match(PLACEHOLDER)) out.push("Giá trị header không chèn câu trả lời.");
  }
  if (t.body !== undefined) {
    if (t.method === "GET") out.push("Yêu cầu GET không có thân.");
    const size = { n: 0 };
    walkBody(t.body, 0, used, out, size);
    if (JSON.stringify(t.body).length > 8000) out.push("Thân yêu cầu quá dài (tối đa 8000 ký tự).");
  }
  for (const n of new Set(used)) if (!declared.has(n)) out.push("Tham số {" + n + "} chưa được khai báo.");
  return out;
}

export type ParamValue = string | number | boolean | undefined;
export class RequestError extends Error {
  constructor(readonly reason: "param_invalid", message: string) {
    super(message);
  }
}

const str = (v: Exclude<ParamValue, undefined>): string => String(v);
const filled = (v: ParamValue): v is Exclude<ParamValue, undefined> => v !== undefined && v !== "";

/** The text with every {name} replaced by the value (empty when the answer is empty). */
function fillText(s: string, values: Record<string, ParamValue>): string {
  return s.replace(PLACEHOLDER, (_, n: string) => (filled(values[n]) ? str(values[n]!) : ""));
}
const wholeName = (s: string): string | null => {
  const m = /^\{([a-z][a-z0-9_]{0,39})\}$/.exec(s);
  return m ? m[1]! : null;
};

/** A JSON value with the answers put in BY VALUE. A string that is only {name} takes the typed value of the answer (and disappears from its object or list when the answer is empty). */
function fillBody(v: unknown, values: Record<string, ParamValue>): unknown {
  if (typeof v === "string") {
    const whole = wholeName(v);
    if (whole) return filled(values[whole]) ? values[whole] : undefined;
    return fillText(v, values);
  }
  if (Array.isArray(v)) return v.map((x) => fillBody(x, values)).filter((x) => x !== undefined);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = Object.create(null);
    for (const [k, x] of Object.entries(v)) {
      const y = fillBody(x, values);
      if (y !== undefined) o[k] = y;
    }
    return o;
  }
  return v;
}

export interface BuiltRequest {
  url: URL;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
}

/** Builds the request. Throws `RequestError` when an answer cannot be used (too long, or a path segment that is . or ..). The result is checked once more: same domain, https, no fragment. */
export function buildRequest(t: ExternalTemplate, values: Record<string, ParamValue>): BuiltRequest {
  const target = parseTarget(t.url);
  if (typeof target === "string") throw new RequestError("param_invalid", target);
  for (const v of Object.values(values)) if (typeof v === "string" && v.length > MAX_VALUE) throw new RequestError("param_invalid", "Giá trị tra cứu quá dài.");
  const segs = target.segments.map((seg) => {
    if (!seg.includes("{")) return seg;
    const parts = seg.split(PLACEHOLDER);
    // parts alternate: static, name, static, name...
    let out = "";
    parts.forEach((p, i) => {
      if (i % 2 === 0) out += p;
      else {
        const v = values[p];
        if (!filled(v)) throw new RequestError("param_invalid", "Thiếu giá trị cho {" + p + "} trong đường dẫn.");
        const s = str(v);
        if (/^\.{1,2}$/.test(s.trim())) throw new RequestError("param_invalid", "Giá trị tra cứu chưa hợp lệ.");
        out += encodeURIComponent(s);
      }
    });
    // The segment AFTER the pieces are joined ("." + "." = ".."), also in its percent-encoded form.
    let dec = out;
    try {
      dec = decodeURIComponent(out);
    } catch {
      throw new RequestError("param_invalid", "Giá trị tra cứu chưa hợp lệ.");
    }
    if (/^\.{1,2}$/.test(dec)) throw new RequestError("param_invalid", "Giá trị tra cứu chưa hợp lệ.");
    return out;
  });
  const url = new URL("https://" + target.host + (segs.length ? "/" + segs.join("/") : ""));
  for (const q of t.query) {
    const whole = wholeName(q.value);
    if (whole && !filled(values[whole])) continue;
    url.searchParams.append(q.name, fillText(q.value, values));
  }
  // The path the URL really has must be the path that was built: nothing was folded up to a parent or split into more segments.
  if (url.pathname !== "/" + segs.join("/")) throw new RequestError("param_invalid", "Giá trị tra cứu chưa hợp lệ.");
  if (url.hostname !== target.host || url.protocol !== "https:" || url.username || url.password || url.hash || (url.port !== "" && url.port !== "443")) throw new RequestError("param_invalid", "Giá trị tra cứu chưa hợp lệ.");
  const headers: Record<string, string> = { accept: "application/json" };
  for (const h of t.headers) headers[h.name.toLowerCase()] = h.value;
  let body: string | undefined;
  if (t.method === "POST") {
    body = JSON.stringify(t.body === undefined ? {} : fillBody(t.body, values));
    headers["content-type"] = "application/json";
  }
  return { url, method: t.method, headers, body };
}

// ---------------------------------------------------------------------------------------------
// reading the answer
// ---------------------------------------------------------------------------------------------

const UNSAFE = new Set(["__proto__", "prototype", "constructor"]);
/** The value at a dotted path (`a.b.0.c`). Only own properties; "" = the value itself. */
export function getPath(v: unknown, path: string): unknown {
  if (path === "") return v;
  let cur = v;
  for (const k of path.split(".")) {
    if (cur === null || typeof cur !== "object" || UNSAFE.has(k)) return undefined;
    if (Array.isArray(cur)) {
      if (!/^\d{1,6}$/.test(k)) return undefined;
      cur = cur[Number(k)];
    } else {
      if (!Object.prototype.hasOwnProperty.call(cur, k)) return undefined;
      cur = (cur as Record<string, unknown>)[k];
    }
  }
  return cur;
}

export const FIELD_TYPES = ["text", "number", "currency", "percent", "date", "url", "label"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const asNumber = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const scalarText = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null);

/** A value of the API as a value of the declared type. Anything that does not fit is null (never thrown, never passed on as it came). */
export function coerce(type: FieldType, v: unknown): unknown {
  if (v === null || v === undefined) return null;
  switch (type) {
    case "number":
    case "currency":
    case "percent":
      return asNumber(v);
    case "date": {
      const s = typeof v === "string" ? v.trim() : typeof v === "number" ? new Date(v < 1e11 ? v * 1000 : v).toISOString() : null;
      if (!s) return null;
      return ISO_DATE.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;
    }
    case "url": {
      if (typeof v !== "string") return null;
      try {
        const u = new URL(v.trim());
        return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
      } catch {
        return null;
      }
    }
    case "label": {
      if (Array.isArray(v)) {
        const l = v.map(scalarText).filter((x): x is string => x !== null && x !== "");
        return l.length ? l.slice(0, 20) : null;
      }
      const s = scalarText(v);
      return s === null || s === "" ? null : s;
    }
    default: {
      if (Array.isArray(v)) {
        const l = v.map(scalarText).filter((x): x is string => x !== null);
        return l.length ? l.join(", ") : null;
      }
      return scalarText(v);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// "Gọi thử": find the list and the fields in an answer
// ---------------------------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** The path of the list of results: the root when it is a list, else the shallowest list of objects (the longest on a tie), at most 4 levels down. */
export function detectListPath(json: unknown): string | null {
  if (Array.isArray(json)) return "";
  let best: { path: string; depth: number; len: number } | null = null;
  let empty: string | null = null; // a list with nothing in it: used when no list has results
  const walk = (v: unknown, path: string, depth: number): void => {
    if (!isObj(v) || depth > 4) return;
    for (const [k, x] of Object.entries(v)) {
      if (!PATH_PATH.test(k)) continue;
      const p = path ? path + "." + k : k;
      if (Array.isArray(x) && x.length === 0) empty ??= p;
      else if (Array.isArray(x) && x.length > 0 && x.every(isObj) && (!best || depth < best.depth || (depth === best.depth && x.length > best.len))) best = { path: p, depth, len: x.length };
      else if (isObj(x)) walk(x, p, depth + 1);
    }
  };
  walk(json, "", 1);
  return (best as { path: string } | null)?.path ?? empty;
}

export interface FoundField {
  path: string;
  type: FieldType;
  samples: unknown[];
}

const guessType = (values: unknown[]): FieldType => {
  const v = values.filter((x) => x !== null && x !== undefined);
  if (!v.length) return "text";
  if (v.every((x) => Array.isArray(x))) return "label";
  if (v.every((x) => typeof x === "number")) return "number";
  if (v.every((x) => typeof x === "string" && ISO_DATE.test(x))) return "date";
  if (v.every((x) => typeof x === "string" && /^https?:\/\/\S+$/i.test(x))) return "url";
  return "text";
};

/** Every field (nested ones as `khach_hang.ten`) of the first results, with a guessed type and a few sample values. At most 100 fields, 4 levels. */
export function listFields(items: unknown[]): FoundField[] {
  const found = new Map<string, unknown[]>();
  const walk = (v: unknown, path: string, depth: number): void => {
    if (!isObj(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (!PATH_PATH.test(k) || UNSAFE.has(k)) continue;
      const p = path ? path + "." + k : k;
      if (isObj(x)) {
        if (depth < 4) walk(x, p, depth + 1);
      } else if (found.size < 100 || found.has(p)) {
        const l = found.get(p) ?? [];
        l.push(x);
        found.set(p, l);
      }
    }
  };
  for (const it of items.slice(0, 20)) walk(it, "", 1);
  return [...found].map(([path, values]) => {
    const type = guessType(values);
    const seen: unknown[] = [];
    for (const x of values) {
      const c = Array.isArray(x) ? x.map(scalarText).filter((y): y is string => y !== null).join(", ") : typeof x === "string" ? x.slice(0, 80) : x;
      if (c !== null && c !== undefined && c !== "" && !seen.includes(c)) seen.push(c);
      if (seen.length >= 3) break;
    }
    return { path, type, samples: seen };
  });
}
