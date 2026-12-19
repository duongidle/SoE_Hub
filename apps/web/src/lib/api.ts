import type { ErrorBody } from "@soe/shared";
import { formatAbsolute } from "./format-date";

export interface HealthResponse {
  status: "ok";
  db: string;
  worker: { status: "ok" | "stale" | "unknown"; last_heartbeat: string | null; age_seconds: number | null };
  time: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: ErrorBody | null,
  ) {
    super(body?.error.message ?? `Lỗi HTTP ${status}`);
  }
  get code() {
    return this.body?.error.code;
  }
  get details() {
    return this.body?.error.details as Record<string, unknown> | undefined;
  }
}

/** Chờ bao lâu (ms) theo `Retry-After` (giây) của @fastify/rate-limit; không đọc được thì 3 giây. Trần 30 giây, sàn 0,5 giây. */
export function retryAfterMs(res: { headers: { get(name: string): string | null } }): number {
  const s = Number(res.headers.get("retry-after"));
  const ms = Number.isFinite(s) && s > 0 ? s * 1000 : 3000;
  return Math.min(30_000, Math.max(500, ms));
}

export const MAX_429_RETRIES = 3;

/**
 * Chạy một yêu cầu ĐỌC (GET); gặp 429 thì tự chờ theo Retry-After rồi gọi lại, tối đa `MAX_429_RETRIES` lần. Lệnh ghi không dùng hàm này:
 * ghi bị 429 thì báo lỗi rõ, không tự gọi lại.
 */
export async function fetchRetry429(doFetch: () => Promise<Response>, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<Response> {
  for (let n = 0; ; n++) {
    const res = await doFetch();
    if (res.status !== 429 || n >= MAX_429_RETRIES) return res;
    await sleep(retryAfterMs(res));
  }
}

/** Thân lỗi của rate limit không theo dạng chuẩn ({ message }): đưa về dạng chuẩn để người dùng đọc được lời của máy chủ. */
function errorBodyOf(json: unknown, status: number): ErrorBody | null {
  const j = json as { error?: unknown; message?: unknown } | null;
  if (j && j.error && typeof j.error === "object") return json as ErrorBody;
  if (status === 429) return { error: { code: "rate_limited" as ErrorBody["error"]["code"], message: typeof j?.message === "string" ? j.message : "Gọi quá nhanh. Thử lại sau vài giây." } };
  return null;
}

function readCookie(name: string): string | null {
  const m = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}

/** Calls the REST API with the session cookie. Writes send the CSRF header (double submit). Returns `data`. */
export async function api<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown, extraHeaders?: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json", ...extraHeaders };
  if (method !== "GET") {
    // A caller that holds its own token (a player without an account) sends it; otherwise the session's.
    const csrf = headers["x-csrf-token"] ?? readCookie("soe_csrf");
    if (csrf) headers["x-csrf-token"] = csrf;
  }
  if (body !== undefined) headers["content-type"] = "application/json";
  const doFetch = () => fetch(`/api/v1${path}`, { method, headers, credentials: "same-origin", body: body !== undefined ? JSON.stringify(body) : undefined, signal });
  const res = await (method === "GET" ? fetchRetry429(doFetch) : doFetch());
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, errorBodyOf(json, res.status));
  return (json as { data: T }).data;
}

export interface Page<T> {
  data: T[];
  next_cursor: string | null;
  total?: number;
}

/** List endpoints keep `next_cursor` / `total`. */
export async function apiList<T = Record<string, unknown>>(path: string): Promise<Page<T>> {
  const res = await fetchRetry429(() => fetch(`/api/v1${path}`, { headers: { accept: "application/json" }, credentials: "same-origin" }));
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, errorBodyOf(json, res.status));
  return json as Page<T>;
}

export const fetchHealth = async (): Promise<HealthResponse> => {
  const res = await fetch("/health", { headers: { accept: "application/json" } });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body as ErrorBody | null);
  return body as HealthResponse;
};

export function qs(params: Record<string, string | number | boolean | null | undefined | object>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    p.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Shows a timestamp as `dd/mm/yyyy HH:mm` (24h, Vietnam time, no seconds). For a value that is edited or parsed back; for reading use `formatWhen`. */
export const fmtTime = (v: string | null | undefined): string => formatAbsolute(v);

/** Parses `dd/mm/yyyy` or `dd/mm/yyyy HH:mm` (Vietnam time). Returns null when it is not a real date. */
export function parseVnDateTime(text: string): Date | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?\s*$/.exec(text);
  if (!m) return null;
  const [d, mo, y, h = "0", mi = "0"] = m.slice(1);
  const pad = (n: string) => n.padStart(2, "0");
  const date = new Date(`${y}-${pad(mo!)}-${pad(d!)}T${pad(h)}:${pad(mi)}:00+07:00`);
  if (Number.isNaN(date.getTime())) return null;
  // Reject rolled-over dates such as 31/02/2026.
  const back = fmtTime(date.toISOString());
  return back.startsWith(`${pad(d!)}/${pad(mo!)}/${y} ${pad(h)}:${pad(mi)}`) ? date : null;
}
