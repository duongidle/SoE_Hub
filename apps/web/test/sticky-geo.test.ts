import { describe, expect, it } from "vitest";
import { fitGeo } from "../src/pages/workhub/sticky/sticky-model";

describe("fitGeo", () => {
  it("keeps a window folded to its bar and a fractional drag inside what the server takes", () => {
    expect(fitGeo({ x: 10.4, y: 20.6, w: 300, h: 37 })).toEqual({ x: 10, y: 21, w: 300, h: 40 });
    expect(fitGeo({ x: 0, y: 0, w: 90, h: 5000 })).toEqual({ x: 0, y: 0, w: 120, h: 1600 });
  });
});
