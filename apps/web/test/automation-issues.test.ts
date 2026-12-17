import { describe, expect, it } from "vitest";
import { ruleProblem, splitIssues } from "../src/pages/automation/schema-form";

const schema = { type: "object", properties: { table_id: { type: "string" }, title: { type: "string" }, mode: { type: "string", enum: ["a", "b"] } } } as never;
const i = (path: string, message: string, code = "config_invalid", reason?: "blank" | "pick" | "type") => ({ node_id: "n1", path, code, message, ...(reason ? { reason } : {}) });

describe("splitIssues", () => {
  it("puts a problem under its own field with a sentence that names the field", () => {
    const r = splitIssues("trigger.row_created", schema, [i("table_id", "Chưa chọn", "config_invalid", "pick"), i("title", "Chưa điền", "config_invalid", "blank"), i("mode", "Chưa chọn", "config_invalid", "pick")]);
    expect(r.fields).toEqual({ table_id: "Chưa chọn bảng", title: "Chưa điền tiêu đề", mode: "Chưa chọn kiểu" });
    expect(r.rest).toEqual([]);
  });
  it("keeps a specific server sentence and sends the problems with no field to the rest", () => {
    const r = splitIssues("x", schema, [i("title", "Tiêu đề quá dài."), i("", "Bước ghi dữ liệu không tự thử lại.", "retry_not_allowed"), i("khong_co", "Lạ")]);
    expect(r.fields).toEqual({ title: "Tiêu đề quá dài." });
    expect(r.rest).toHaveLength(2);
  });
  it("sends a problem of one rule to its row, not to the whole condition", () => {
    const sch = { type: "object", properties: { condition: { type: "object" } } } as never;
    const r = splitIssues("logic.condition", sch, [i("condition.rules.1.left", "Chưa điền", "config_invalid", "blank"), i("condition.rules.0.right", "Chưa điền", "config_invalid", "blank")]);
    // "Missing" is worked out from the rule itself (ruleProblem); another complaint keeps the server's words.
    expect(r.rows).toEqual({});
    const r2 = splitIssues("logic.condition", sch, [i("condition.rules.2.left", "Cột không còn trong bảng.", "variable_unknown_column")]);
    expect(r2.rows).toEqual({ "2.left": "Cột không còn trong bảng." });
    expect(r2.fields).toEqual({});
  });
  it("leaves the syntax of a formula to the formula box", () => {
    const sch = { type: "object", properties: { condition: { type: "object" } } } as never;
    const r = splitIssues("logic.condition", sch, [i("condition.formula", "Không mong đợi ','.", "formula_invalid"), i("condition.formula", "Chưa điền", "config_invalid", "blank")]);
    expect(r.fields).toEqual({ condition: "Chưa điền đủ điều kiện" });
  });
  it("words a field by the code of the issue, not by its text", () => {
    expect(splitIssues("x", schema, [i("title", "Chữ bất kỳ", "config_invalid", "type")]).fields.title).toBe("Sai kiểu tiêu đề");
    expect(splitIssues("x", schema, [i("title", "Chưa điền")]).fields.title).toBe("Chưa điền");
  });
  it("says the field is incomplete when the problem is deeper than the field", () => {
    expect(splitIssues("x", schema, [i("title.0.left", "Chưa điền", "config_invalid", "blank")]).fields.title).toBe("Chưa điền đủ tiêu đề");
  });
});

describe("ruleProblem", () => {
  it("a rule with data chosen has no problem at once, whatever the last check said", () => {
    expect(ruleProblem({ left: "" }, undefined, false)).toBe("Chưa chọn dữ liệu");
    expect(ruleProblem({ left: "{t1.row.c_1}" }, undefined, false)).toBeUndefined();
  });
  it("an edited rule drops the old complaint, an untouched one keeps the server's words", () => {
    expect(ruleProblem({ left: "{t1.row.c_1}" }, "Cột không còn trong bảng.", false)).toBe("Cột không còn trong bảng.");
    expect(ruleProblem({ left: "{t1.row.c_1}" }, "Cột không còn trong bảng.", true)).toBeUndefined();
  });
  it("after deleting row 0 every row counts as edited, so its complaint does not move to the next row", () => {
    expect(ruleProblem({ left: "{t1.row.c_2}" }, "Cột không còn trong bảng.", true)).toBeUndefined();
  });
});
