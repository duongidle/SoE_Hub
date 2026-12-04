/**
 * Short form of a UUID for web addresses: the 128 bits in base62, always 22 characters (left padded with "0").
 * Two-way, no table. Only the web path layer uses it; the API, MCP and the database keep the UUID.
 */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SHORT_LEN = 22;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT_RE = /^[0-9A-Za-z]{22}$/;
/** 2^128: a 22-character code at or above this is not a UUID. */
const LIMIT = 1n << 128n;

export const isUuid = (s: string): boolean => UUID_RE.test(s);
export const isShortId = (s: string): boolean => SHORT_RE.test(s) && decode(s) < LIMIT;

function decode(s: string): bigint {
  let n = 0n;
  for (const ch of s) n = n * 62n + BigInt(ALPHABET.indexOf(ch));
  return n;
}

/** UUID (36 characters) to the 22-character code. Throws on a string that is not a UUID. */
export function toShort(uuid: string): string {
  if (!isUuid(uuid)) throw new Error("not a uuid");
  let n = BigInt("0x" + uuid.replace(/-/g, ""));
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 62n)] + out;
    n /= 62n;
  }
  return out.padStart(SHORT_LEN, "0");
}

/** The 22-character code to the lower-case UUID. Throws on anything else. */
export function fromShort(s: string): string {
  if (!isShortId(s)) throw new Error("not a short id");
  const hex = decode(s).toString(16).padStart(32, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** An address segment (short code or an old-style UUID) to the UUID; anything else comes back unchanged so the page shows "not found". */
export function idFromPath(s: string): string {
  if (isUuid(s)) return s.toLowerCase();
  return isShortId(s) ? fromShort(s) : s;
}

/** A UUID to the code for an address; a non-UUID comes back unchanged. */
export function idToPath(s: string): string {
  return isUuid(s) ? toShort(s) : s;
}
