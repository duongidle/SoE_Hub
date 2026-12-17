import { describe, expect, it } from "vitest";
import { entryOf, fieldFits, fixedChoicesOf, joinChoices, keepOp, kindOfColumn, kindOfOutputType, opsOf, sameKind, splitChoices, wantOfKey, withCurrent, soleRef, refPrefix, DEAL_LINK } from "../src/pages/automation/field-kinds";

const select = (names: string[], type = "single_select") => kindOfColumn({ type, config: { options: names.map((name) => ({ name })) } });

describe("kind of a value (13K-E)", () => {
  it("reads the kind from the type of a column, a select by the names of its options", () => {
    expect(select(["Won", "Lost"])).toEqual({ kind: "choice", multi: false, options: [{ value: "Won", label: "Won" }, { value: "Lost", label: "Lost" }] });
    expect(kindOfColumn({ type: "multi_select", config: {} })).toMatchObject({ kind: "choice", multi: true, options: [] });
    expect(kindOfColumn({ type: "currency" }).kind).toBe("number");
    expect(kindOfColumn({ type: "date" }).kind).toBe("date");
    expect(kindOfColumn({ type: "created_time" }).kind).toBe("datetime");
    expect(kindOfColumn({ type: "checkbox" }).kind).toBe("boolean");
    expect(kindOfColumn({ type: "user" }).kind).toBe("person");
    expect(kindOfColumn({ type: "email" }).kind).toBe("text");
    expect(kindOfColumn(undefined).kind).toBe("text");
    expect(kindOfOutputType("datetime").kind).toBe("datetime");
    expect(kindOfOutputType("json").kind).toBe("text");
  });
  it("offers only the comparisons that fit the kind, and keeps an old one in sight", () => {
    expect(opsOf(select(["A"]))).toEqual(["eq", "neq", "in", "empty", "not_empty"]);
    expect(opsOf(kindOfColumn({ type: "number" }))).not.toContain("contains");
    expect(opsOf(kindOfColumn({ type: "number" }), "contains")[0]).toBe("contains");
    expect(opsOf(kindOfColumn({ type: "text" }))).toContain("starts_with");
    expect(opsOf(kindOfColumn({ type: "multi_select" }))).toEqual(["contains", "not_contains", "empty", "not_empty"]);
    expect(keepOp(kindOfColumn({ type: "date" }), "contains")).toBe("eq");
    expect(keepOp(kindOfColumn({ type: "date" }), "gt")).toBe("gt");
  });
  it("decides how the right side is entered", () => {
    expect(entryOf(select(["A"]), "eq")).toBe("choice");
    expect(entryOf(select(["A"]), "in")).toBe("choices");
    expect(entryOf(select(["A"]), "empty")).toBe("none");
    expect(entryOf(kindOfColumn({ type: "date" }), "gte")).toBe("date");
    expect(entryOf(kindOfColumn({ type: "percent" }), "gt")).toBe("number");
    expect(entryOf(kindOfColumn({ type: "user" }), "contains")).toBe("person");
    expect(entryOf(kindOfColumn({ type: "checkbox" }), "eq")).toBe("boolean");
    expect(entryOf(kindOfColumn({ type: "text" }), "contains")).toBe("text");
  });
  it("tells two kinds apart (a rule keeps its right side only for the same kind and the same options)", () => {
    expect(sameKind(select(["A"]), select(["A"]))).toBe(true);
    expect(sameKind(select(["A"]), select(["B"]))).toBe(false);
    expect(sameKind(select(["A"]), kindOfColumn({ type: "text" }))).toBe(false);
  });
  it("keeps a value that is no longer among the options, marked", () => {
    const opts = [{ value: "A", label: "A" }];
    expect(withCurrent(opts, "A")).toEqual(opts);
    expect(withCurrent(opts, "")).toEqual(opts);
    expect(withCurrent(opts, "{t1.x}")).toEqual(opts);
    expect(withCurrent(opts, "Z")).toEqual([...opts, { value: "Z", label: "Z (không còn trong danh sách)" }]);
    expect(splitChoices("A, B,,C")).toEqual(["A", "B", "C"]);
    expect(joinChoices(["A", "B"])).toBe("A, B");
  });
  it("gives the words of a task status from the labels Workhub uses, never the code", () => {
    expect(fixedChoicesOf("task.set_status", "status")?.find((c) => c.value === "cancelled")?.label).toBe("Huỷ");
    expect(fixedChoicesOf("task.set_status", "status")?.find((c) => c.value === "doing")?.label).toBe("Đang làm");
    expect(fixedChoicesOf("trigger.task.status_changed", "to_status")?.map((c) => c.value)).toContain("review");
    expect(fixedChoicesOf("task.create", "title")).toBeUndefined();
  });
  it("says what a box wants from a variable", () => {
    expect(wantOfKey("row_id")).toEqual({ ids: ["row_id", "deal_id"] });
    expect(wantOfKey("title")).toBeUndefined();
    expect(fieldFits({ path: "result.items", type: "list" }, "list")).toBe(true);
    expect(fieldFits({ path: "row_id", type: "text" }, "list")).toBe(false);
    expect(fieldFits({ path: "due_at", type: "datetime" }, "date")).toBe(true);
    expect(fieldFits({ path: "amount", type: "number" }, "date")).toBe(false);
    expect(fieldFits({ path: "deal_id", type: "text" }, wantOfKey("row_id")!)).toBe(true);
    expect(fieldFits({ path: "item", type: "json" }, wantOfKey("row_id")!)).toBe(true);
    expect(fieldFits({ path: "deal_name", type: "text" }, wantOfKey("row_id")!)).toBe(false);
  });
  it("a recipient of a deal wants a deal; fills in only when exactly one fits (13K-I)", () => {
    expect(wantOfKey("row_id", { kind: "deal_leading" })).toEqual({ ids: ["deal_id"] });
    expect(wantOfKey("row_id", { kind: "column" })).toEqual({ ids: ["row_id", "deal_id"] });
    expect(soleRef(["{t1.deal_id}"])).toBe("{t1.deal_id}");
    expect(soleRef(["a", "b"])).toBeUndefined();
    expect(soleRef([])).toBeUndefined();
    expect(refPrefix(wantOfKey("task_id"))).toBe("");
    expect(refPrefix(wantOfKey("payment_id"))).toBe("");
    expect(refPrefix(wantOfKey("row_id"))).toBe("Của");
  });
  it("tells a link to the Deals page by name, a typed path stays raw", () => {
    expect(DEAL_LINK.test("/quan-ly-deal/0355v2v7tChd39gjLcAxwy")).toBe(true);
    expect(DEAL_LINK.test("/quan-ly-deal/{t1.deal_id}")).toBe(false);
    expect(DEAL_LINK.test("/workhub/abc")).toBe(false);
  });
});
