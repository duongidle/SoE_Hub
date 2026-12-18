import { AppError } from "@soe/shared";

/**
 * Wrong PINs per IP (design module14 14.4). Only a WRONG PIN counts (a PIN that opens a room does not), so a hundred people behind one Wi-Fi all get in,
 * while somebody guessing PINs is stopped after `max` misses in `windowMs`. Kept in memory: one api process, a restart clears it (the cost is a
 * guesser getting a fresh count after a deploy). The IP is the one the app already uses (`req.ip`, which follows `TRUST_PROXY`).
 * Mutable so a test can lower the numbers.
 */
export const PIN_GUARD = { windowMs: 10 * 60_000, max: 30, mapMax: 20_000 };
const misses = new Map<string, number[]>();
export const resetPinGuard = (): void => misses.clear();

const recent = (ip: string | null, now: number): number[] => (misses.get(ip ?? "unknown") ?? []).filter((t) => now - t < PIN_GUARD.windowMs);

/** Refuses when this IP has missed too often. Call before looking the PIN up. */
export function assertPinAllowed(ip: string | null): void {
  if (recent(ip, Date.now()).length >= PIN_GUARD.max) throw new AppError("rate_limited", "Bạn nhập sai mã PIN quá nhiều lần. Thử lại sau ít phút.", { reason: "pin_rate" });
}

/** Counts one wrong PIN of this IP. */
export function recordPinMiss(ip: string | null): void {
  const now = Date.now();
  const key = ip ?? "unknown";
  const list = recent(ip, now);
  list.push(now);
  // One IP keeps at most `max` entries (the guard refuses it from there on), and the map keeps at most `mapMax` IPs: old ones go first, even when all are still fresh.
  misses.delete(key);
  misses.set(key, list.slice(-PIN_GUARD.max));
  if (misses.size > PIN_GUARD.mapMax) {
    for (const [k, v] of misses) if (v.every((t) => now - t >= PIN_GUARD.windowMs)) misses.delete(k);
    for (const k of misses.keys()) {
      if (misses.size <= PIN_GUARD.mapMax) break;
      misses.delete(k);
    }
  }
}
