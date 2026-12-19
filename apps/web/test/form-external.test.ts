import { describe, expect, it } from "vitest";
import { bodyToRows, editRow, hostOf, paramOfQuestion, rowsToBody, rowView, slugName, splitQuery, suggestIdPath, tidyExternal, UNSET, usedNames } from "../src/pages/form/external-model";
import type { Question, SourceDef } from "../src/pages/form/model";

const q = (id: string, label: string) => ({ id, type: "question", input: "text", label }) as unknown as Question;
const src = (extra: Partial<SourceDef> = {}): SourceDef => ({ id: "s1", name: "API", kind: "external", url: "https://api.example.com/khach", params: [], fields: [], query: [], headers: [], ...extra });

describe("external source: names and rows", () => {
  it("makes a parameter name from the title of a question", () => {
    expect(slugName("Mã số thuế")).toBe("ma_so_thue");
    expect(slugName("Đơn giá (VNĐ)")).toBe("don_gia_vnd");
    expect(slugName("123")).toBe("cau_123");
  });
  it("reuses the parameter of a question and never gives two parameters one name", () => {
    const a = paramOfQuestion([], q("q1", "Ngành"));
    expect(a).toEqual({ name: "nganh", params: [{ name: "nganh", question_id: "q1" }] });
    expect(paramOfQuestion(a.params, q("q1", "Ngành")).params).toHaveLength(1);
    expect(paramOfQuestion(a.params, q("q2", "Ngành")).name).toBe("nganh_2");
  });
  it("an edit of a row: from a question, then required, then back to a fixed value", () => {
    const qs = [q("q1", "Mã khách")];
    let rows = [{ name: "ma", value: "" }];
    let params: SourceDef["params"] = [];
    ({ rows, params } = editRow(rows, params, 0, { mode: "question" }, qs));
    expect(rows[0]!.value).toBe(UNSET);
    expect(rowView(rows[0]!, params).mode).toBe("question");
    ({ rows, params } = editRow(rows, params, 0, { question_id: "q1" }, qs));
    expect(rows[0]!.value).toBe("{ma_khach}");
    ({ rows, params } = editRow(rows, params, 0, { required: true }, qs));
    expect(rowView(rows[0]!, params)).toEqual({ mode: "question", question_id: "q1", required: true });
    expect(params[0]!.required).toBe(true);
    ({ rows, params } = editRow(rows, params, 0, { mode: "value" }, qs));
    expect(rows[0]!.value).toBe("");
    ({ rows } = editRow(rows, params, 0, { text: "vang" }, qs));
    expect(rows[0]!.value).toBe("vang");
  });
  it("saving drops unfinished rows and parameters nothing uses", () => {
    const s = src({ query: [{ name: "a", value: "{x}" }, { name: "", value: "1" }, { name: "b", value: UNSET }], params: [{ name: "x", question_id: "q1" }, { name: "gone", question_id: "q2" }] });
    const t = tidyExternal(s, "");
    expect(t.query).toEqual([{ name: "a", value: "{x}" }]);
    expect(t.params.map((p) => p.name)).toEqual(["x"]);
    expect([...usedNames(src({ url: "https://a.vn/k/{ma}" }), '{"a":"{b}"}')].sort()).toEqual(["b", "ma"]);
  });
  it("a flat body is a table, a nested one is not", () => {
    expect(bodyToRows('{"a":"1","b":"{x}"}')).toEqual([{ name: "a", value: "1" }, { name: "b", value: "{x}" }]);
    expect(bodyToRows('{"a":{"b":"1"}}')).toBeNull();
    expect(bodyToRows('{"a":1}')).toBeNull();
    expect(bodyToRows("")).toEqual([]);
    expect(JSON.parse(rowsToBody([{ name: "a", value: "1" }, { name: "", value: "x" }, { name: "c", value: UNSET }]))).toEqual({ a: "1" });
  });
  it("an address pasted with a query is split into rows", () => {
    expect(splitQuery("https://api.vn/k?a=1&b=hai%20ba#top")).toEqual({ url: "https://api.vn/k", rows: [{ name: "a", value: "1" }, { name: "b", value: "hai ba" }] });
    expect(splitQuery("https://api.vn/k")).toEqual({ url: "https://api.vn/k", rows: [] });
    expect(splitQuery("https://api.vn/k?")).toEqual({ url: "https://api.vn/k", rows: [] });
  });
  it("host and the field that identifies a result", () => {
    expect(hostOf("https://api.example.com/x")).toBe("api.example.com");
    expect(hostOf("không phải địa chỉ")).toBe("");
    expect(suggestIdPath(["data.name", "data.customer_id", "data.id"])).toBe("data.id");
    expect(suggestIdPath(["name", "city"])).toBeUndefined();
  });
});
