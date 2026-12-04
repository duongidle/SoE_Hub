import { describe, expect, it } from "vitest";
import { fromShort, idFromPath, idToPath, isShortId, isUuid, toShort } from "../src/short-id";

// A real-shaped uuid v7 (time prefix, version 7, variant 10xx).
const V7 = "019313a2-7c4e-7b1f-9a3d-5e2c8f10b6a4";

describe("short id", () => {
  it("round trips uuid v7 and random uuids, always 22 characters", () => {
    const ids = [V7, ...Array.from({ length: 200 }, () => crypto.randomUUID())];
    for (const id of ids) {
      const s = toShort(id);
      expect(s).toHaveLength(22);
      expect(s).toMatch(/^[0-9A-Za-z]{22}$/);
      expect(fromShort(s)).toBe(id);
    }
  });
  it("pads leading zeros", () => {
    const zero = "00000000-0000-0000-0000-000000000000";
    expect(toShort(zero)).toBe("0".repeat(22));
    expect(fromShort("0".repeat(22))).toBe(zero);
    const one = "00000000-0000-0000-0000-000000000001";
    expect(toShort(one)).toBe("0".repeat(21) + "1");
    expect(fromShort(toShort(one))).toBe(one);
    const max = "ffffffff-ffff-ffff-ffff-ffffffffffff";
    expect(fromShort(toShort(max))).toBe(max);
  });
  it("is stable for upper-case input (lower-case out)", () => {
    expect(fromShort(toShort(V7.toUpperCase()))).toBe(V7);
  });
  it("rejects garbage", () => {
    for (const bad of ["", "abc", "bang", "dashboard", "x".repeat(21), "x".repeat(23), "zzzzzzzzzzzzzzzzzzzzzz", "0123456789012345678901-", V7, "not-a-uuid"]) {
      expect(() => fromShort(bad)).toThrow();
    }
    expect(() => toShort("abc")).toThrow();
    expect(() => toShort(V7 + "0")).toThrow();
    expect(isShortId("zzzzzzzzzzzzzzzzzzzzzz")).toBe(false);
    expect(isShortId(toShort(V7))).toBe(true);
    expect(isUuid(V7)).toBe(true);
    expect(isUuid(toShort(V7))).toBe(false);
  });
  it("idFromPath accepts short, uuid and leaves other text alone", () => {
    expect(idFromPath(toShort(V7))).toBe(V7);
    expect(idFromPath(V7)).toBe(V7);
    expect(idFromPath("bang")).toBe("bang");
    expect(idToPath(V7)).toBe(toShort(V7));
    expect(idToPath("bang")).toBe("bang");
  });
});
