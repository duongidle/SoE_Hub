import { describe, expect, it } from "vitest";
import { splitActions, type PageAction } from "../src/lib/page-actions";

const a = (key: string, priority: PageAction["priority"], extra: Partial<PageAction> = {}): PageAction => ({ key, label: key, priority, ...extra });

describe("splitActions", () => {
  it("keeps one primary and two secondary, the rest go to the menu", () => {
    const r = splitActions([a("p", "primary"), a("s1", "secondary"), a("s2", "secondary"), a("s3", "secondary")]);
    expect(r.primary?.key).toBe("p");
    expect(r.secondary.map((x) => x.key)).toEqual(["s1", "s2"]);
    expect(r.menu.map((x) => x.key)).toEqual(["s3"]);
  });
  it("danger and menu actions never stay on the bar; a second primary becomes secondary", () => {
    const r = splitActions([a("trash", "secondary", { danger: true }), a("p1", "primary"), a("p2", "primary"), a("dup", "menu")]);
    expect(r.primary?.key).toBe("p1");
    expect(r.secondary.map((x) => x.key)).toEqual(["p2"]);
    expect(r.menu.map((x) => x.key)).toEqual(["trash", "dup"]);
  });
  it("works with no primary", () => {
    const r = splitActions([a("s", "secondary")]);
    expect(r.primary).toBeNull();
    expect(r.secondary).toHaveLength(1);
  });
});
