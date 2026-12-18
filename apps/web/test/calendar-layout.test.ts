import { describe, expect, it } from "vitest";
import { LATE_MIN, MIN_WIDTH, placeBlocks } from "../src/pages/calendar/layout";

/** 10U-H: the stacked layout of the grid (like Google Calendar). Invented times only. */
const run = (spec: [string, number, number][]) => placeBlocks(spec.map(([item, start, end]) => ({ item, start, end })));
const by = (p: ReturnType<typeof run>, name: string) => p.find((b) => b.item === name)!;
const r = (n: number) => Math.round(n * 1000) / 1000;

describe("stacked layout of the day grid", () => {
  it("one block takes the whole width", () => {
    expect(run([["a", 540, 600]])[0]).toMatchObject({ left: 0, width: 1, col: 0, cols: 1 });
  });
  it("blocks that follow each other do not overlap: each takes the whole width", () => {
    const p = run([["a", 540, 600], ["b", 600, 660], ["c", 660, 690]]);
    expect(p.map((b) => [b.left, b.width])).toEqual([[0, 1], [0, 1], [0, 1]]);
  });
  it("two blocks with the same start: the later one is over the first, one half to the right; the first keeps a strip and is wider than half", () => {
    const p = run([["a", 540, 660], ["b", 540, 600]]);
    expect(by(p, "a")).toMatchObject({ left: 0 });
    expect(r(by(p, "a").width)).toBe(0.85);
    expect(by(p, "b")).toMatchObject({ left: 0.5, width: 0.5 });
    expect(p.map((b) => b.item)).toEqual(["a", "b"]);
  });
  it("three blocks at the same time step by a third, each over the one before; the last reaches the edge", () => {
    const p = run([["a", 540, 600], ["b", 540, 600], ["c", 540, 600]]);
    expect(p.map((b) => r(b.left))).toEqual([0, 0.333, 0.667]);
    expect(r(p[2]!.left + p[2]!.width)).toBe(1);
    expect(p[0]!.width).toBeGreaterThan(0.333);
    expect(p[0]!.left + p[0]!.width).toBeLessThan(1);
  });
  it("four or more blocks keep a strip of every block and never go under the minimum width", () => {
    const p = run([["a", 540, 600], ["b", 540, 600], ["c", 540, 600], ["d", 540, 600], ["e", 540, 600]]);
    expect(p.map((b) => r(b.left))).toEqual([0, 0.2, 0.4, 0.6, 0.7]);
    for (const b of p) expect(b.width).toBeGreaterThanOrEqual(MIN_WIDTH - 1e-9);
    for (let i = 1; i < p.length; i++) expect(p[i]!.left - p[i - 1]!.left).toBeGreaterThanOrEqual(0.099);
  });
  it("a long block holding several short ones that start much later: the short ones step in a little and take almost all the width", () => {
    const p = run([["long", 540, 1080], ["s1", 660, 690], ["s2", 780, 840]]);
    expect(by(p, "long")).toMatchObject({ left: 0, width: 1 });
    for (const n of ["s1", "s2"]) {
      const b = by(p, n);
      expect(b.left).toBeGreaterThan(0.05);
      expect(b.left).toBeLessThanOrEqual(0.2);
      expect(r(b.left + b.width)).toBe(1);
    }
  });
  it("a block that starts just a little after the first steps by a whole column; one that starts late (45 minutes) steps in a little", () => {
    const near = run([["a", 540, 720], ["b", 540 + LATE_MIN - 15, 600]]);
    expect(by(near, "b").left).toBe(0.5);
    const late = run([["a", 540, 720], ["b", 540 + LATE_MIN, 660]]);
    expect(by(late, "b").left).toBeLessThan(0.2);
  });
  it("blocks of different clusters do not affect each other", () => {
    const p = run([["a", 540, 600], ["b", 540, 600], ["c", 700, 760]]);
    expect(by(p, "c")).toMatchObject({ left: 0, width: 1, cols: 1 });
  });
  it("a block never covers an earlier block on its right (it stays beside it)", () => {
    // a 9:00-12:00, b 9:00-9:30 (col 1), c 9:30-11:00 takes col 1 free again: not under b's strip
    const p = run([["a", 540, 720], ["b", 540, 570], ["c", 570, 660]]);
    for (const x of p) { expect(x.left).toBeGreaterThanOrEqual(0); expect(x.left + x.width).toBeLessThanOrEqual(1 + 1e-9); }
  });
  it("a short overlap with an earlier block on its right does not squeeze a block that starts much later (45 minutes or more)", () => {
    // long 9:00-18:00; early 9:15-10:00; side 14:00-15:30 (col 2); late 15:00-17:00 starts 60 minutes after side: stays wide
    const p = run([["long", 540, 1080], ["early", 555, 600], ["side", 840, 930], ["late", 900, 1020]]);
    const late = by(p, "late");
    expect(late.width).toBeGreaterThan(0.5);
    expect(r(late.left + late.width)).toBe(1);
  });
  it("a block always leaves room to read and click the block under it: its left is more than a few percent from the block under it", () => {
    const p = run([["a", 540, 720], ["b", 600, 660], ["c", 630, 700]]);
    expect(by(p, "b").left).toBeGreaterThanOrEqual(0.1);
    expect(by(p, "c").left - by(p, "b").left).toBeGreaterThanOrEqual(0.1);
  });
});
