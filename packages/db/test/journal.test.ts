import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// A migration whose `when` is not greater than the last applied one is skipped by the migrator, so the journal must strictly increase with idx.
describe("migration journal", () => {
  it("has idx in order and a strictly increasing `when`", () => {
    const j = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    j.entries.forEach((e, k) => {
      expect(e.idx, e.tag).toBe(k);
      if (k > 0) expect(e.when, `${e.tag} must be later than ${j.entries[k - 1]!.tag}`).toBeGreaterThan(j.entries[k - 1]!.when);
    });
  });
});
