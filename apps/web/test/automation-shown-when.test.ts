import { describe, expect, it } from "vitest";
import { isShown } from "../src/pages/automation/shown-when";

describe("isShown", () => {
  it("loop: the list only for a list, the count only for a fixed count, neither before a choice", () => {
    expect(isShown("logic.loop", "list", { source: "count" })).toBe(false);
    expect(isShown("logic.loop", "count", { source: "count" })).toBe(true);
    expect(isShown("logic.loop", "list", { source: "list" })).toBe(true);
    expect(isShown("logic.loop", "count", { source: "list" })).toBe(false);
    expect(isShown("logic.loop", "list", {})).toBe(false);
    expect(isShown("logic.loop", "source", {})).toBe(true);
  });
  it("schedule: each field for the frequency that uses it", () => {
    expect(isShown("trigger.schedule", "minute", { frequency: "hourly" })).toBe(true);
    expect(isShown("trigger.schedule", "time", { frequency: "hourly" })).toBe(false);
    expect(isShown("trigger.schedule", "time", { frequency: "daily" })).toBe(true);
    expect(isShown("trigger.schedule", "weekday", { frequency: "weekly" })).toBe(true);
    expect(isShown("trigger.schedule", "weekday", { frequency: "daily" })).toBe(false);
    expect(isShown("trigger.schedule", "day_of_month", { frequency: "monthly" })).toBe(true);
    expect(isShown("trigger.schedule", "minute", {})).toBe(false);
  });
  it("http: no body for GET or for 'none'", () => {
    expect(isShown("http.request", "body_mode", {})).toBe(false);
    expect(isShown("http.request", "body", { method: "POST" })).toBe(false);
    expect(isShown("http.request", "body", { method: "POST", body_mode: "json" })).toBe(true);
    expect(isShown("http.request", "body", { method: "GET", body_mode: "json" })).toBe(false);
  });
  it("notify: the instalment only after a kind of work is chosen", () => {
    expect(isShown("notify.send", "object_id", {})).toBe(false);
    expect(isShown("notify.send", "object_id", { object_type: "" })).toBe(false);
    expect(isShown("notify.send", "object_id", { object_type: "deal_payment" })).toBe(true);
  });
  it("other fields are always shown", () => { expect(isShown("logic.delay", "mode", {})).toBe(true); });
});
