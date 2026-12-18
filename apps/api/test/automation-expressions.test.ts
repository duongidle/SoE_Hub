import { describe, expect, it } from "vitest";
import { decodeColumnKey, encodeColumnKey } from "@soe/shared";
import { checkFormula, compileFormula, evaluateCondition, evaluateFormula, formulaNodeIds, getPath, resolveDeep, resolveTemplate, resolveValue } from "../src/modules/automation/expressions";

/** 13A-1: variables and formulas of an automation (design module13 6.6). Invented data only. */
const data = {
  n1: { row_id: "r-1", row: { c_ten: "Công ty An", c_tien: 1500, c_tags: ["a", "b"], c_ngay: "2026-12-12" }, total: 3 },
  n2: { rows: [{ id: "x" }, { id: "y" }], count: 2 },
};

describe("getPath", () => {
  it("reads dotted paths and list positions in both spellings", () => {
    expect(getPath(data.n1, "row.c_ten")).toBe("Công ty An");
    expect(getPath(data.n2, "rows[1].id")).toBe("y");
    expect(getPath(data.n2, "rows.0.id")).toBe("x");
    expect(getPath(data.n2, "rows.5.id")).toBeUndefined();
    expect(getPath(data.n1, "row.c_tien.nope")).toBeUndefined();
  });
});

describe("resolveTemplate", () => {
  it("keeps the type when the cell is only one variable", () => {
    expect(resolveTemplate("{n1.row.c_tien}", data).value).toBe(1500);
    expect(resolveTemplate("{n2.rows}", data).value).toEqual([{ id: "x" }, { id: "y" }]);
    expect(resolveTemplate("{n1.row.c_tags}", data).value).toEqual(["a", "b"]);
  });
  it("makes text of variables inside longer text, objects as JSON", () => {
    expect(resolveTemplate("Deal {n1.row.c_ten}: {n1.row.c_tien} đ", data).value).toBe("Deal Công ty An: 1500 đ");
    expect(resolveTemplate("{n1.row.c_tags} / {n2.count}", data).value).toBe('["a","b"] / 2');
  });
  it("reports what it could not find; absent in text is empty, alone is null", () => {
    const a = resolveTemplate("Hi {n9.x} and {n1.row.khong_co}!", data);
    expect(a.value).toBe("Hi  and !");
    expect(a.missing).toEqual(["{n9.x}", "{n1.row.khong_co}"]);
    expect(resolveTemplate("{n9.x}", data)).toEqual({ value: null, missing: ["{n9.x}"] });
  });
  it("leaves text that is not a variable alone (JSON braces, no dot)", () => {
    expect(resolveTemplate('{"a": 1} {abc} {1.x}', data).value).toBe('{"a": 1} {abc} {1.x}');
  });
  it("walks objects and lists, and skips the keys it is told to (code)", () => {
    const missing: string[] = [];
    const out = resolveDeep({ a: "{n1.total}", b: ["x {n2.count}", { c: "{n1.row.c_ten}" }], code: "return {n1.total}" }, data, new Set(["code"]), missing);
    expect(out).toEqual({ a: 3, b: ["x 2", { c: "Công ty An" }], code: "return {n1.total}" });
    expect(missing).toEqual([]);
  });
});

describe("formulas", () => {
  it("evaluates a formula over step outputs", () => {
    expect(evaluateFormula("=[n1.row.c_tien] * 2", data)).toEqual({ ok: true, value: 3000 });
    expect(evaluateFormula('=IF([n1.row.c_tien] > 1000, "lớn", "nhỏ")', data)).toEqual({ ok: true, value: "lớn" });
    expect(evaluateFormula('=[n1.row.c_ten] & " - " & [n2.count]', data)).toEqual({ ok: true, value: "Công ty An - 2" });
  });
  it("stores references as short keys, one key per reference", () => {
    const c = compileFormula("=[n1.row.c_tien] + [n1.row.c_tien] + [n2.count]");
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(c.compiled.stored).toBe("{r1} + {r1} + {r2}");
    expect(c.compiled.refs).toEqual({ r1: { nodeId: "n1", path: "row.c_tien" }, r2: { nodeId: "n2", path: "count" } });
    expect(formulaNodeIds("=[n1.row.c_tien] + [n2.count]")).toEqual(["n1", "n2"]);
  });
  it("returns a structured error for a formula error, never throws", () => {
    expect(evaluateFormula("=[n1.row.c_tien] / 0", data)).toEqual({ ok: false, error: { code: "#DIV/0!", message: "#DIV/0!" } });
    const bad = evaluateFormula("=[n1.row.c_tien] +", data);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("formula_syntax");
    const none = evaluateFormula("=KHONGCOHAM([n1.total])", data);
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.error.code).toBe("#NAME?");
  });
  it("refuses references that are not step.field, and whole columns", () => {
    expect(checkFormula("=[Doanh thu]")).toMatch(/bước\.trường/);
    expect(checkFormula("=[Bảng].[Cột]")).toMatch(/bước\.trường/);
    expect(checkFormula("")).toMatch(/trống/);
    expect(checkFormula("=[n1.total] + 1")).toBeNull();
  });
  it("treats a missing value as empty", () => {
    expect(evaluateFormula('=IF([n7.x] = "", "trống", "có")', data)).toEqual({ ok: true, value: "trống" });
  });
});

describe("values and conditions", () => {
  it("resolves a fixed value with variables, or a formula", () => {
    expect(resolveValue({ mode: "fixed", value: "{n1.row.c_ten}" }, data)).toEqual({ ok: true, value: "Công ty An" });
    expect(resolveValue({ mode: "formula", formula: "=[n2.count] + 1" }, data)).toEqual({ ok: true, value: 3 });
  });
  it("decides filter rules with all / any", () => {
    const rules = [
      { left: "{n1.row.c_tien}", op: "gt" as const, right: "1000" },
      { left: "{n1.row.c_ten}", op: "contains" as const, right: "an" },
    ];
    expect(evaluateCondition({ mode: "rules", match: "all", rules }, data)).toEqual({ ok: true, value: true });
    expect(evaluateCondition({ mode: "rules", match: "all", rules: [...rules, { left: "{n1.total}", op: "eq", right: "4" }] }, data)).toEqual({ ok: true, value: false });
    expect(evaluateCondition({ mode: "rules", match: "any", rules: [...rules, { left: "{n1.total}", op: "eq", right: "4" }] }, data)).toEqual({ ok: true, value: true });
  });
  it("compares numbers as numbers, text without case, and tests blanks and lists", () => {
    const c = (left: string, op: "eq" | "empty" | "not_empty" | "in" | "contains" | "lt", right?: string) => (evaluateCondition({ mode: "rules", match: "all", rules: [{ left, op, right }] }, data) as { value: boolean }).value;
    expect(c("{n1.row.c_tien}", "eq", "1500.0")).toBe(true);
    expect(c("{n1.row.c_tien}", "lt", "9000")).toBe(true);
    expect(c("{n1.row.c_ten}", "eq", "CÔNG TY AN")).toBe(true);
    expect(c("{n1.row.khong_co}", "empty")).toBe(true);
    expect(c("{n1.row.c_ten}", "not_empty")).toBe(true);
    expect(c("{n1.row.c_tags}", "contains", "B")).toBe(true);
    expect(c("{n1.row.c_ten}", "in", "Công ty Bình, Công ty An")).toBe(true);
  });
  it("a formula condition: true/false, a failing formula is an error not false", () => {
    expect(evaluateCondition({ mode: "formula", formula: "=[n1.row.c_tien] >= 1500" }, data)).toEqual({ ok: true, value: true });
    const bad = evaluateCondition({ mode: "formula", formula: "=1/0" }, data);
    expect(bad.ok).toBe(false);
  });
});

describe("sheet columns whose names the variable text cannot hold (13K-S2)", () => {
  const NAMES = ["Số điện thoại", "Doanh thu (VND)", "A.B", "x[0]", "Khách 😀", "b64-trung", "Email", "ten_cot-2", "", "a/b", "日本語"];
  it("a name round trips; a name that fits stays as it is; the encoded form is itself only letters, digits, _ and -", () => {
    for (const n of NAMES) {
      const k = encodeColumnKey(n);
      expect(k).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeColumnKey(k)).toBe(k === n ? null : n);
    }
    expect(encodeColumnKey("Email")).toBe("Email");
    expect(encodeColumnKey("b64-trung")).not.toBe("b64-trung");
    expect(decodeColumnKey("b64-!!")).toBeNull();
    expect(decodeColumnKey("Email")).toBeNull();
  });
  const row = Object.fromEntries(NAMES.filter(Boolean).map((n, i) => [n, 100 + i]));
  const d = { t1: { row_number: 2, row } };
  it("a text, a variable, a formula and a condition read the column by its original name", () => {
    for (const n of NAMES.filter(Boolean)) {
      const p = "row." + encodeColumnKey(n);
      expect(getPath(d.t1, p)).toBe(row[n]);
      expect(resolveTemplate("{t1." + p + "}", d).value).toBe(row[n]);
      expect(evaluateFormula("[t1." + p + "] + 1", d)).toEqual({ ok: true, value: (row[n] as number) + 1 });
      expect(evaluateCondition({ mode: "rules", match: "all", rules: [{ left: "{t1." + p + "}", op: "eq", right: String(row[n]) }] }, d)).toEqual({ ok: true, value: true });
    }
  });
  it("a column named like an encoded one is found by its own name first; a missing column is empty", () => {
    expect(getPath({ row: { "b64-x": 1 } }, "row.b64-x")).toBe(1);
    expect(getPath(d.t1, "row." + encodeColumnKey("Không có"))).toBeUndefined();
  });
});
