/**
 * Outbound guard of the test instance (design ha-tang 7). With `APP_ENV=test` the instance must not act on the outside world: no HTTP out of an
 * automation, no write to Google (Calendar, Drive), no Web Push. ONE function decides; each call site turns the error into its own failure path
 * (a failed step, the `last_error` of the Google link, a log line for push). Reading from outside (Google sign-in, reading a calendar, a Sheets link) is allowed.
 */
export interface OutboundConfig {
  APP_ENV?: "prod" | "test";
}

export const isTestInstance = (cfg: OutboundConfig): boolean => cfg.APP_ENV === "test";

export class OutboundBlockedError extends Error {
  readonly code = "outbound_blocked";
  constructor(readonly what: string) {
    super(`Bị chặn ở bản test: ${what}.`);
  }
}

/** Throws `OutboundBlockedError` ("Bị chặn ở bản test: <what>.") on the test instance; does nothing on prod. */
export function assertOutboundAllowed(cfg: OutboundConfig, what: string): void {
  if (isTestInstance(cfg)) throw new OutboundBlockedError(what);
}
