// A column of a Google Sheet is named by the person ("Số điện thoại", "Doanh thu (VND)", "A.B"), but a variable `{step.row.<name>}` only holds letters, digits, "_" and "-".
// A name that does not fit is written as a fixed prefix and the base64url of its UTF-8 bytes; the server reads it back to the original key, the page always shows the original name.

export const COLUMN_KEY_PREFIX = "b64-";
const SAFE = /^[A-Za-z0-9_-]+$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function utf8(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    let c = ch.codePointAt(0)!;
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}
function fromUtf8(b: number[]): string | null {
  let s = "";
  for (let i = 0; i < b.length; ) {
    const x = b[i]!;
    const n = x < 0x80 ? 0 : x >> 5 === 6 ? 1 : x >> 4 === 14 ? 2 : x >> 3 === 30 ? 3 : -1;
    if (n < 0) return null;
    let c = n === 0 ? x : x & (0x3f >> n);
    for (let k = 1; k <= n; k++) {
      const y = b[i + k];
      if (y === undefined || y >> 6 !== 2) return null;
      c = (c << 6) | (y & 63);
    }
    if (c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return null;
    s += String.fromCodePoint(c);
    i += n + 1;
  }
  return s;
}
function b64(bytes: number[]): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63]!;
    if (i + 2 < bytes.length) out += ALPHABET[n & 63]!;
  }
  return out;
}
function unb64(s: string): number[] | null {
  if (s.length % 4 === 1) return null;
  const out: number[] = [];
  for (let i = 0; i < s.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => (i + k < s.length ? ALPHABET.indexOf(s[i + k]!) : 0));
    if (v.some((x) => x < 0)) return null;
    const n = (v[0]! << 18) | (v[1]! << 12) | (v[2]! << 6) | v[3]!;
    out.push((n >> 16) & 255);
    if (i + 2 < s.length) out.push((n >> 8) & 255);
    if (i + 3 < s.length) out.push(n & 255);
  }
  return out;
}

/** The segment of a variable path that stands for a column name: the name itself when it fits (and does not look like an encoded one), else prefix + base64url. */
export function encodeColumnKey(name: string): string {
  return SAFE.test(name) && !name.startsWith(COLUMN_KEY_PREFIX) ? name : COLUMN_KEY_PREFIX + b64(utf8(name));
}
/** The column name behind an encoded segment; null when the segment is not one (or does not decode to exactly that). */
export function decodeColumnKey(segment: string): string | null {
  if (!segment.startsWith(COLUMN_KEY_PREFIX)) return null;
  const bytes = unb64(segment.slice(COLUMN_KEY_PREFIX.length));
  const name = bytes ? fromUtf8(bytes) : null;
  return name !== null && encodeColumnKey(name) === segment ? name : null;
}
