import { describe, expect, it } from "vitest";
import { fixHint } from "../src/automation-hints";

describe("fixHint", () => {
  it("names the empty field of a missing value and sends the person to the setup", () => {
    const h = fixHint({ code: "missing_value", message: "x", details: { field: "Tên việc" } });
    expect(h?.action).toBe("setup");
    expect(h?.text).toContain('Ô "Tên việc"');
  });
  it("still says something useful when the field is not known", () => {
    expect(fixHint({ code: "missing_value" })?.text).toContain("Một ô của bước này");
  });
  it("a passing problem asks for a retry, a missing right asks for an Admin", () => {
    expect(fixHint({ code: "http_network" })?.action).toBe("retry");
    expect(fixHint({ code: "forbidden" })?.action).toBe("none");
    expect(fixHint({ code: "quota_exceeded" })?.action).toBe("settings");
  });
  it("an unknown code or no error gives no hint", () => {
    expect(fixHint({ code: "something_new" })).toBeNull();
    expect(fixHint(null)).toBeNull();
    expect(fixHint("boom")).toBeNull();
  });
});
