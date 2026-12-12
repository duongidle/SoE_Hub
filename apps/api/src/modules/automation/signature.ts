import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The signature of Automation, the same both ways (design module13 6.4, 7): `X-SoE-Signature: sha256=<hex>` is the HMAC-SHA256 of `<timestamp>.<body>` (the Unix seconds sent in
 * `X-SoE-Timestamp`), or of the body alone when no timestamp is sent. A receiver should refuse a timestamp more than 5 minutes old.
 */
export const SIGNATURE_MAX_AGE_SECONDS = 300;

export function signBody(secret: string, body: string | Buffer, timestamp?: string): string {
  const h = createHmac("sha256", secret);
  if (timestamp !== undefined) h.update(`${timestamp}.`);
  h.update(body);
  return `sha256=${h.digest("hex")}`;
}

export function signatureMatches(secret: string, body: Buffer, signature: string, timestamp: string | undefined, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (timestamp !== undefined) {
    const t = Number(timestamp);
    if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > SIGNATURE_MAX_AGE_SECONDS) return false;
  }
  const want = Buffer.from(signBody(secret, body, timestamp));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}
