import { describe, expect, it } from "vitest";
import { formulaIssues } from "../src/pages/automation/formula-input";

const known = new Set(["co deal moi.von"]);
describe("formulaIssues", () => {
  it("has nothing to say about an empty or a good formula", () => {
    expect(formulaIssues("", known)).toEqual([]);
    expect(formulaIssues("IF([Có deal mới.Vốn] > 5, 1, 0)", known)).toEqual([]);
  });
  it("points at a wrong call and at a field that is not above", () => {
    const r = formulaIssues("FOO(1) + [Không có.Gì]", known);
    expect(r.map((x) => x.message)).toEqual(["Hàm FOO không tồn tại.", 'Không tìm thấy "Không có.Gì" ở các bước phía trên. Gõ [ để chọn dữ liệu.']);
    expect(r[0]).toMatchObject({ start: 0, end: 3 });
  });
  it("does not read a bracket inside a text as a field", () => {
    expect(formulaIssues('"[x.y]"', known)).toEqual([]);
  });
  it("reports a syntax error with its place", () => {
    const r = formulaIssues("IF(1 +, 2", known);
    expect(r).toHaveLength(1);
    expect(r[0]!.end).toBeGreaterThan(r[0]!.start);
  });
});
