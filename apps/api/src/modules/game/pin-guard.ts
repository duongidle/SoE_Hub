import { AppError } from "@soe/shared";

/**
 * Wrong PINs (design module14 14.4). Only a WRONG PIN counts: a PIN that opens a room does not, and neither does "login required" of an internal room
 * (forty people who are not signed in yet scan the same QR in one office). Somebody who is not signed in is counted by IP (`max`, a Wi-Fi with 300 people
 * mistyping now and then still gets in); a signed-in person is counted by account (`userMax`) and never against the IP. Kept in memory: one api process,
 * a restart clears it. The IP is the one the app already uses (`req.ip`, which follows `TRUST_PROXY`). Players already in a room are not stopped:
 * their calls (state, stream, answers) never pass through this guard. Mutable so a test can lower the numbers.
 */
export const PIN_GUARD = { windowMs: 10 * 60_000, max: 150, userMax: 30, mapMax: 20_000 };
const misses = new Map<string, number[]>();
export const resetPinGuard = (): void => misses.clear();

const keyOf = (ip: string | null, userId: string | null): string => (userId ? `u:${userId}` : `ip:${ip ?? "unknown"}`);
const limitOf = (userId: string | null): number => (userId ? PIN_GUARD.userMax : PIN_GUARD.max);
const recent = (key: string, now: number): number[] => (misses.get(key) ?? []).filter((t) => now - t < PIN_GUARD.windowMs);

/** Refuses when this person (account when signed in, else IP) has missed too often. Call before looking the PIN up. */
export function assertPinAllowed(ip: string | null, userId: string | null = null): void {
  if (recent(keyOf(ip, userId), Date.now()).length >= limitOf(userId)) throw new AppError("rate_limited", "Bạn nhập sai mã PIN quá nhiều lần. Thử lại sau ít phút.", { reason: "pin_rate" });
}

/** Counts one wrong PIN of this person. */
export function recordPinMiss(ip: string | null, userId: string | null = null): void {
  const now = Date.now();
  const key = keyOf(ip, userId);
  const list = recent(key, now);
  list.push(now);
  // One key keeps at most its limit of entries (the guard refuses it from there on), and the map keeps at most `mapMax` keys: old ones go first, even when all are still fresh.
  misses.delete(key);
  misses.set(key, list.slice(-limitOf(userId)));
  if (misses.size > PIN_GUARD.mapMax) {
    for (const [k, v] of misses) if (v.every((t) => now - t >= PIN_GUARD.windowMs)) misses.delete(k);
    for (const k of misses.keys()) {
      if (misses.size <= PIN_GUARD.mapMax) break;
      misses.delete(k);
    }
  }
}
