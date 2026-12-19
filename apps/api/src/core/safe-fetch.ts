import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import net, { BlockList } from "node:net";
import { Buffer } from "node:buffer";

/**
 * An outgoing HTTP call that cannot be turned against our own network (design module13 8.4, Module 7 mục 2.5): ONE layer for the HTTP node of Automation and, later, the
 * "API bên ngoài" source of Form. It refuses loopback, private, link-local (the cloud metadata address included), carrier-grade NAT, multicast and reserved addresses.
 * The check runs on the address the connection really uses (inside the DNS lookup of the socket, so a name that answers differently a second time cannot slip by) and again at every
 * redirect (at most 3). 10 seconds in all, the body read is cut at 1 MB.
 */
export type SafeFetchErrorCode = "invalid_url" | "blocked_address" | "timeout" | "too_large" | "too_many_redirects" | "network";

export class SafeFetchError extends Error {
  constructor(readonly code: SafeFetchErrorCode, message: string) {
    super(message);
  }
}

export interface SafeFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  /** Only https on port 443, checked again at every redirect (the "API bên ngoài" of Form). */
  httpsOnly?: boolean;
  /** Names (any case) of headers that carry a key: dropped when a redirect leaves the origin. */
  secretHeaders?: readonly string[];
  /** Name of a URL parameter that carries a key: dropped when a redirect leaves the origin. */
  secretQuery?: string;
  /** Tests only: addresses that may be called although they are internal (a local test server, `127.0.0.1`). Never set by a feature. */
  allowAddresses?: readonly string[];
}

export interface SafeFetchResult {
  status: number;
  /** Lower-case names. */
  headers: Record<string, string>;
  body: Buffer;
  /** The address finally fetched (after redirects). */
  url: string;
}

const blocked = new BlockList();
for (const [net4, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net4, bits, "ipv4");
for (const [net6, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32], ["64:ff9b::", 96], ["100::", 64], ["::", 96], ["2002::", 16], ["2001::", 32]] as const) blocked.addSubnet(net6, bits, "ipv6");

/** The IPv4 inside an IPv4-mapped IPv6 address (`::ffff:127.0.0.1` or `::ffff:7f00:1`), else null. */
function mappedV4(address: string): string | null {
  const m = /^(?:0{0,4}:){0,5}ffff:(.+)$/i.exec(address.toLowerCase());
  if (!m) return null;
  const tail = m[1]!;
  if (net.isIPv4(tail)) return tail;
  const h = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (!h) return null;
  const a = parseInt(h[1]!, 16);
  const b = parseInt(h[2]!, 16);
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
}

/** True when the address must not be called from here. A string that is not an address counts as blocked. */
export function isBlockedAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, "").split("%")[0]!;
  const v = net.isIP(ip);
  if (v === 0) return true;
  const mapped = v === 6 ? mappedV4(ip) : null;
  if (mapped) return blocked.check(mapped, "ipv4");
  return blocked.check(ip, v === 4 ? "ipv4" : "ipv6");
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const SENSITIVE_ON_REDIRECT = ["authorization", "cookie", "x-api-key", "proxy-authorization"];

function once(url: URL, o: Required<Pick<SafeFetchOptions, "method" | "timeoutMs" | "maxBytes">> & { headers: Record<string, string>; body?: string | Buffer; allow: readonly string[] }): Promise<SafeFetchResult> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const denied = (a: string): boolean => isBlockedAddress(a) && !o.allow.includes(a);
    if (net.isIP(host) && denied(host)) return reject(new SafeFetchError("blocked_address", "Địa chỉ này là địa chỉ nội bộ, không được gọi."));
    const lib = url.protocol === "https:" ? https : http;
    let done = false;
    const fail = (e: SafeFetchError) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      req.destroy();
      reject(e);
    };
    const req = lib.request(url, {
      method: o.method,
      headers: { "user-agent": "SoE-Hub-Automation/1", accept: "*/*", "accept-encoding": "identity", ...o.headers },
      agent: false,
      // Every connection resolves the name here, and only an address that passes is used.
      lookup: (name, opts, cb) => {
        dnsLookup(name, { ...(opts as object), all: true }, (err, addrs) => {
          const list = (addrs ?? []) as { address: string; family: number }[];
          if (err || list.length === 0) return (cb as (e: Error | null, a?: unknown, f?: number) => void)(err ?? new Error("Không phân giải được tên miền."));
          if (list.some((a) => denied(a.address))) return (cb as (e: Error) => void)(new SafeFetchError("blocked_address", "Tên miền này trỏ tới địa chỉ nội bộ, không được gọi."));
          if ((opts as { all?: boolean }).all) return (cb as (e: null, a: unknown) => void)(null, list);
          (cb as (e: null, a: string, f: number) => void)(null, list[0]!.address, list[0]!.family);
        });
      },
    });
    const timer = setTimeout(() => fail(new SafeFetchError("timeout", `Quá ${Math.round(o.timeoutMs / 1000)} giây chưa có phản hồi.`)), o.timeoutMs);
    req.on("error", (e) => fail(e instanceof SafeFetchError ? e : (e as { cause?: unknown }).cause instanceof SafeFetchError ? ((e as { cause: SafeFetchError }).cause) : new SafeFetchError("network", `Không kết nối được: ${(e as NodeJS.ErrnoException).code ?? e.message}.`)));
    req.on("response", (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > o.maxBytes) return fail(new SafeFetchError("too_large", `Phản hồi lớn hơn ${Math.round(o.maxBytes / 1024 / 1024)} MB.`));
        chunks.push(c);
      });
      res.on("error", () => fail(new SafeFetchError("network", "Kết nối bị ngắt khi đang nhận phản hồi.")));
      res.on("end", () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : v;
        resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks), url: url.toString() });
      });
    });
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

/** Fetches a URL (http or https) with the protections above. Redirects are followed by hand so each target is checked. */
export async function safeFetch(rawUrl: string, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  const maxRedirects = options.maxRedirects ?? 3;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SafeFetchError("invalid_url", "Địa chỉ không hợp lệ.");
  }
  let method = (options.method ?? "GET").toUpperCase();
  let headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  let body = options.body;
  for (let hop = 0; ; hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new SafeFetchError("invalid_url", "Chỉ gọi được địa chỉ http:// hoặc https://.");
    if (options.httpsOnly && (url.protocol !== "https:" || (url.port !== "" && url.port !== "443"))) throw new SafeFetchError("invalid_url", "Chỉ gọi được địa chỉ https:// qua cổng 443.");
    if (url.username || url.password) throw new SafeFetchError("invalid_url", "Địa chỉ không được chứa tên đăng nhập hay mật khẩu.");
    const left = deadline - Date.now();
    if (left <= 0) throw new SafeFetchError("timeout", "Hết thời gian gọi.");
    const res = await once(url, { method, headers, body, timeoutMs: left, maxBytes: options.maxBytes ?? 1024 * 1024, allow: options.allowAddresses ?? [] });
    const loc = res.headers.location;
    if (!REDIRECTS.has(res.status) || !loc) return res;
    if (hop >= maxRedirects) throw new SafeFetchError("too_many_redirects", `Chuyển hướng quá ${maxRedirects} lần.`);
    let next: URL;
    try {
      next = new URL(loc, url);
    } catch {
      throw new SafeFetchError("invalid_url", "Địa chỉ chuyển hướng không hợp lệ.");
    }
    if (next.origin !== url.origin) {
      const secret = new Set([...SENSITIVE_ON_REDIRECT, ...(options.secretHeaders ?? []).map((h) => h.toLowerCase())]);
      headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !secret.has(k)));
      if (options.secretQuery) next.searchParams.delete(options.secretQuery);
    }
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
      method = "GET";
      body = undefined;
      headers = Object.fromEntries(Object.entries(headers).filter(([k]) => k !== "content-type" && k !== "content-length"));
    }
    url = next;
  }
}
