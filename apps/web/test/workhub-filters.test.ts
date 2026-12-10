import { describe, expect, it } from "vitest";
import { BASE_COLUMNS, advColumns, cfKey, countConds, draftToFilter, emptyDraft, fieldAdvColumn, filterToDraft, newCond, opsOf, quickFilter, splitAtError, wantedValues, type DraftCond, type DraftGroup } from "../src/pages/workhub/filter-model";
import { chunk, dueBlock, movedIds, failuresOf, mergeResults, rangeIds, stillSelected, summaryText } from "../src/pages/workhub/bulk-model";
import type { BulkResult, FieldOut } from "../src/pages/workhub/types";

const col = (key: string) => advColumns([]).find((c) => c.key === key)!;
const cond = (field: string, op: DraftCond["op"], values: string[]): DraftCond => ({ ...newCond(col(field)), field, op, values });
const group = (mode: "and" | "or", items: DraftGroup["items"]): DraftGroup => ({ ...emptyDraft(), mode, items });

describe("advanced filter draft", () => {
  it("only finished conditions reach the filter, and one condition needs no group", () => {
    const d = group("and", [cond("priority", "eq", ["high"]), cond("due", "lt", [""]), cond("assignee", "eq", [])]);
    expect(draftToFilter(d, advColumns([]))).toEqual({ field: "priority", op: "eq", value: "high" });
    expect(draftToFilter(emptyDraft(), advColumns([]))).toBeUndefined();
  });
  it("joins with and / or and keeps one level of groups", () => {
    const d = group("and", [cond("priority", "eq", ["high"]), group("or", [cond("tag", "in", ["t1"]), cond("due", "lt", ["7d"])])]);
    expect(draftToFilter(d, advColumns([]))).toEqual({ and: [{ field: "priority", op: "eq", value: "high" }, { or: [{ field: "tag", op: "in", value: ["t1"] }, { field: "due", op: "lt", value: "7d" }] }] });
  });
  it("sends the values the server reads: between as a pair, one-of as a list, yes/no as a boolean, empty ops with no value", () => {
    const cols = advColumns([]);
    expect(draftToFilter(group("and", [cond("due", "between", ["2026-12-01", "2026-12-31"])]), cols)).toEqual({ field: "due", op: "between", value: ["2026-12-01", "2026-12-31"] });
    expect(draftToFilter(group("and", [cond("due", "between", ["2026-12-01", ""])]), cols)).toBeUndefined();
    expect(draftToFilter(group("and", [cond("status", "in", ["todo", "doing"])]), cols)).toEqual({ field: "status", op: "in", value: ["todo", "doing"] });
    expect(draftToFilter(group("and", [cond("recurring", "eq", ["false"])]), cols)).toEqual({ field: "recurring", op: "eq", value: false });
    expect(draftToFilter(group("and", [cond("priority", "is_empty", [])]), cols)).toEqual({ field: "priority", op: "is_empty" });
  });
  it("numbers: a custom number goes as a number, the estimate keeps text like 1.5h", () => {
    const f = { id: "0190a1b2-0000-7000-8000-000000000001", name: "Ngân sách", type: "number", config: {} };
    const cols = advColumns([f as FieldOut]);
    const key = cfKey(f.id);
    expect(key).toBe("cf_0190a1b200007000800000000000" + "0001");
    const d = group("and", [{ ...cond("estimate", "gte", ["1.5h"]) }]);
    expect(draftToFilter(d, cols)).toEqual({ field: "estimate", op: "gte", value: "1.5h" });
    const d2: DraftGroup = group("and", [{ kind: "cond", id: "x", field: key, op: "gt", values: ["12,5"] }]);
    expect(draftToFilter(d2, cols)).toEqual({ field: key, op: "gt", value: 12.5 });
  });
  it("goes back from a stored filter to a draft and the same filter", () => {
    const f = { and: [{ field: "assignee", op: "eq", value: "me" }, { or: [{ field: "tag", op: "in", value: ["a", "b"] }, { field: "inbox", op: "eq", value: true }] }] } as const;
    const d = filterToDraft(f as never);
    expect(d.items).toHaveLength(2);
    expect(draftToFilter(d, advColumns([]))).toEqual(f);
    expect(countConds(f as never)).toBe(3);
    expect(filterToDraft(undefined).items).toEqual([]);
  });
  it("custom field columns follow their type; files have none", () => {
    const sel = fieldAdvColumn({ id: "0190a1b2-0000-7000-8000-0000000000aa", name: "Khách", type: "single_select", config: { options: [{ id: "o1", name: "FPT" }] } })!;
    expect(sel.kind).toBe("enum");
    expect(sel.options).toEqual([{ value: "o1", label: "FPT" }]);
    expect(opsOf({ ...sel, multi: true }).includes("eq")).toBe(false);
    expect(fieldAdvColumn({ id: "0190a1b2-0000-7000-8000-0000000000ab", name: "Tệp", type: "attachment", config: {} })).toBeNull();
    expect(BASE_COLUMNS.some((c) => c.key === "tag")).toBe(true);
  });
  it("says how many boxes an operator needs", () => {
    expect(wantedValues("is_empty")).toBe(0);
    expect(wantedValues("between")).toBe(2);
    expect(wantedValues("in")).toBe("many");
    expect(wantedValues("eq")).toBe(1);
  });
  it("cuts the expression at the wrong part, whatever the server says", () => {
    expect(splitAtError("ưu tiên = Cao AND hạn <", 18, 3)).toEqual({ before: "ưu tiên = Cao AND ", bad: "hạn", after: " <" });
    expect(splitAtError("abc", null, null)).toEqual({ before: "abc", bad: "", after: "" });
    expect(splitAtError("abc", 2, 10)).toEqual({ before: "ab", bad: "c", after: "" });
  });
  it("the quick filter is the name and the priority", () => {
    expect(quickFilter("", "")).toBeUndefined();
    expect(quickFilter(" a ", "")).toEqual({ field: "name", op: "contains", value: "a" });
    expect(quickFilter("a", "high")).toEqual({ and: [{ field: "name", op: "contains", value: "a" }, { field: "priority", op: "eq", value: "high" }] });
  });
});

describe("selecting and changing many tasks", () => {
  it("takes a range in the order shown, either direction, from the last one picked", () => {
    const order = ["a", "b", "c", "d", "e"];
    expect(rangeIds(order, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeIds(order, "d", "b")).toEqual(["b", "c", "d"]);
    expect(rangeIds(order, null, "c")).toEqual(["c"]);
    expect(rangeIds(order, "zz", "c")).toEqual(["c"]);
  });
  it("goes in packs of 200 and joins the answers", () => {
    const ids = Array.from({ length: 450 }, (_, i) => String(i));
    expect(chunk(ids).map((c) => c.length)).toEqual([200, 200, 50]);
    const a: BulkResult = { ok: 1, failed: 1, results: [{ id: "1", ok: true, version: 2, error: null }, { id: "2", ok: false, version: null, error: { code: "forbidden", message: "Không đủ quyền.", reason: null } }] };
    const b: BulkResult = { ok: 1, failed: 0, results: [{ id: "3", ok: true, version: 5, error: null }] };
    const all = mergeResults([a, b]);
    expect([all.ok, all.failed, all.results.length]).toEqual([2, 1, 3]);
    expect(stillSelected(all)).toEqual(["2"]);
    expect(failuresOf(all, (id) => (id === "2" ? "Việc hai" : undefined))).toEqual([{ id: "2", name: "Việc hai", message: "Không đủ quyền." }]);
  });
  it("tells all, none or some", () => {
    const r = (ok: number, failed: number): BulkResult => ({ ok, failed, results: [] });
    expect(summaryText(r(1, 0))).toBe("Đã sửa 1 việc.");
    expect(summaryText(r(8, 0))).toBe("Đã sửa 8 việc.");
    expect(summaryText(r(0, 3))).toBe("Không sửa được việc nào (3).");
    expect(summaryText(r(6, 2))).toBe("Sửa được 6 trên 8 việc; 2 việc không đổi được.");
  });
  it("blocks the deadline for anyone who is not the giver of every task", () => {
    expect(dueBlock([{ assigner_id: "me" }, { assigner_id: "me" }], "me")).toBeNull();
    expect(dueBlock([{ assigner_id: "me" }, { assigner_id: "x" }], "me")).toMatch(/người giao/);
  });
  it("moves a saved view one place", () => {
    expect(movedIds(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(movedIds(["a", "b", "c"], "a", -1)).toBeNull();
    expect(movedIds(["a", "b", "c"], "c", 1)).toBeNull();
  });
});
