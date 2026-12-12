import { describe, expect, it } from "vitest";
import { PAYMENT_MATCH_HREF, rowAction, snoozeUntil } from "../src/pages/notify/model";

describe("rowAction", () => {
  it("only an open row has a button, by its type", () => {
    expect(rowAction({ type: "form.grade.pending", link: "/form/x", action_state: "open" }, false)).toEqual({ label: "Chấm bài", href: "/form/x" });
    expect(rowAction({ type: "form.grade.pending", link: "/form/x", action_state: "done" }, false)).toBeNull();
    expect(rowAction({ type: "form.grade.pending", link: null, action_state: "open" }, false)).toBeNull();
    expect(rowAction({ type: "something.else", link: "/a", action_state: "open" }, true)).toBeNull();
  });
  it("Xác nhận tiền về needs the payment permission", () => {
    const n = { type: "deal.due", object_type: "deal_payment", link: "/q", action_state: "open" };
    expect(rowAction(n, true)).toEqual({ label: "Xác nhận tiền về", href: PAYMENT_MATCH_HREF });
    expect(rowAction(n, false)).toBeNull();
  });
});

describe("snoozeUntil (Vietnam time)", () => {
  const at = (s: string) => new Date(s);
  it("1 giờ nữa", () => expect(snoozeUntil("1h", at("2026-12-12T03:00:00Z"))?.toISOString()).toBe("2026-12-12T04:00:00.000Z"));
  it("Chiều nay is 14:00 today, absent after 14:00", () => {
    expect(snoozeUntil("afternoon", at("2026-12-12T03:00:00Z"))?.toISOString()).toBe("2026-12-12T07:00:00.000Z"); // 10:00 -> 14:00
    expect(snoozeUntil("afternoon", at("2026-12-12T07:30:00Z"))).toBeNull(); // 14:30
  });
  it("Sáng mai is 08:30 the next day, also late at night", () => {
    expect(snoozeUntil("tomorrow", at("2026-12-12T03:00:00Z"))?.toISOString()).toBe("2026-12-13T01:30:00.000Z");
    expect(snoozeUntil("tomorrow", at("2026-12-12T17:30:00Z"))?.toISOString()).toBe("2026-12-14T01:30:00.000Z"); // 00:30 on the 13th in Vietnam -> 08:30 on the 14th
  });
});
