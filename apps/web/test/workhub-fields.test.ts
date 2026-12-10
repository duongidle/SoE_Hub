import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api";
import { emptyRequired, fieldBoardColumns, fieldDisplay, fieldsIn, filterByField, groupByField, missingFromError, NO_VALUE, reorderWithin, sortByField, valueChoices } from "../src/pages/workhub/field-model";
import type { FieldOut, FieldValue, Task } from "../src/pages/workhub/types";

const task = (id: string): Task => ({ id, name: id, kind: "task", status: "todo", list_id: "l", section_id: null, parent_id: null, row_table_id: null, row_id: null, is_private: false, human_only: false, assigner_id: "g", assignee_id: "me", priority: null, due_date: null, due_at: null, plan_start: null, plan_end: null, estimate_min: null, due_change_count: 0, completed_at: null, cancel_reason: null, approval: null, current_approver_id: null, recurrence_id: null, version: 1, created_at: "", updated_at: "" });
const def = (o: Partial<FieldOut>): FieldOut => ({ id: "f1", list_id: "l", region: "description", type: "text", name: "Trường", hint: null, required: false, default_value: null, config: {}, position: 0, hidden: false, version: 1, ...o });
const sel = def({ id: "sel", type: "single_select", name: "Khách", config: { options: [{ id: "o1", name: "VNG" }, { id: "o2", name: "FPT" }, { id: "o3", name: "Viettel" }] } });
const multi = def({ id: "mul", type: "multi_select", name: "Nhãn", config: { options: [{ id: "g", name: "Gấp" }, { id: "d", name: "Dài" }] } });
const rows = ["a", "b", "c", "d"].map(task);
const ids = (xs: Task[]) => xs.map((x) => x.id);

describe("group a list by a custom field", () => {
  const values = new Map<string, unknown>([["a", "o2"], ["b", "o1"], ["c", "o2"]]);
  it("a select gives one group per option in the option order (empty ones kept) and the empty group last", () => {
    const g = groupByField(sel, rows, values);
    expect(g.map((x) => [x.label, ids(x.rows)])).toEqual([["VNG", ["b"]], ["FPT", ["a", "c"]], ["Viettel", []], ["Chưa có giá trị", ["d"]]]);
    expect(g[g.length - 1]!.key).toBe(NO_VALUE);
  });
  it("a multi-select puts a task in each of its values", () => {
    const g = groupByField(multi, rows, new Map<string, unknown>([["a", ["g"]], ["b", ["g", "d"]]]));
    expect(g.map((x) => ids(x.rows))).toEqual([["a", "b"], ["b"], ["c", "d"]]);
  });
  it("other types give a group per value seen, sorted by their text; a checkbox reads Có and Không", () => {
    const num = def({ id: "n", type: "number" });
    expect(groupByField(num, rows, new Map<string, unknown>([["a", 10], ["b", 2], ["c", 10]])).map((x) => [x.label, ids(x.rows)])).toEqual([["2", ["b"]], ["10", ["a", "c"]], ["Chưa có giá trị", ["d"]]]);
    const chk = def({ id: "c", type: "checkbox" });
    expect(groupByField(chk, rows, new Map<string, unknown>([["a", true], ["b", false]])).map((x) => x.label)).toEqual(["Có", "Không", "Chưa có giá trị"]);
  });
  it("a person group is named by the caller", () => {
    const usr = def({ id: "u", type: "user" });
    expect(groupByField(usr, rows, new Map<string, unknown>([["a", "uid1"]]), (k) => (k === "uid1" ? "Lan" : k)).map((x) => x.label)).toEqual(["Lan", "Chưa có giá trị"]);
  });
});

describe("filter, sort and choices of a custom field", () => {
  const values = new Map<string, unknown>([["a", "o2"], ["b", "o1"], ["c", "o2"]]);
  it("keeps the tasks with the value, or with none", () => {
    expect(ids(filterByField(sel, rows, values, "o2"))).toEqual(["a", "c"]);
    expect(ids(filterByField(sel, rows, values, NO_VALUE))).toEqual(["d"]);
    expect(ids(filterByField(multi, rows, new Map<string, unknown>([["a", ["g"]], ["b", ["g", "d"]]]), "d"))).toEqual(["b"]);
  });
  it("sorts a select by option order and a number by value; empty last in both directions; equal values keep their order", () => {
    expect(ids(sortByField(sel, rows, values, "asc"))).toEqual(["b", "a", "c", "d"]);
    expect(ids(sortByField(sel, rows, values, "desc"))).toEqual(["a", "c", "b", "d"]);
    const num = def({ id: "n", type: "number" });
    const nv = new Map<string, unknown>([["a", 30], ["b", 10], ["c", 20]]);
    expect(ids(sortByField(num, rows, nv, "asc"))).toEqual(["b", "c", "a", "d"]);
    expect(ids(sortByField(num, rows, nv, "desc"))).toEqual(["a", "c", "b", "d"]);
  });
  it("lists the values a filter can pick: all options, Có/Không, or the values seen", () => {
    expect(valueChoices(sel, values).map((c) => c.label)).toEqual(["VNG", "FPT", "Viettel", "Chưa có giá trị"]);
    expect(valueChoices(def({ type: "checkbox" }), new Map()).map((c) => c.label)).toEqual(["Có", "Không", "Chưa có giá trị"]);
    expect(valueChoices(def({ id: "t", type: "text" }), new Map<string, unknown>([["a", "Zeta"], ["b", "Alpha"]])).map((c) => c.label)).toEqual(["Alpha", "Zeta", "Chưa có giá trị"]);
  });
});

describe("Kanban by a single-choice field", () => {
  it("a column per option, the empty one first, and a card dropped there clears the value", () => {
    const cols = fieldBoardColumns(sel, rows, new Map<string, unknown>([["a", "o2"]])).map((c) => ({ ...c, drop: true }));
    expect(cols.map((c) => [c.id, c.label, ids(c.tasks)])).toEqual([["fld|none", "Chưa có giá trị", ["b", "c", "d"]], ["fld|o1", "VNG", []], ["fld|o2", "FPT", ["a"]], ["fld|o3", "Viettel", []]]);
    expect(cols.every((c) => c.drop)).toBe(true);
  });
});

describe("required fields", () => {
  const fv = (o: Partial<FieldValue>): FieldValue => ({ ...def({}), value: null, label: null, round: 0, can_edit: true, ...o });
  it("reads the server's required_fields_missing error and nothing else", () => {
    const e = new ApiError(422, { error: { code: "validation_error", message: "x", details: { reason: "required_fields_missing", region: "review", fields: [{ id: "f", name: "Điểm" }] } } } as never);
    expect(missingFromError(e)).toEqual({ region: "review", fields: [{ id: "f", name: "Điểm" }] });
    expect(missingFromError(new ApiError(422, { error: { code: "validation_error", message: "x", details: { reason: "field_value_invalid" } } } as never))).toBeNull();
    expect(missingFromError(new Error("boom"))).toBeNull();
  });
  it("marks the required empty fields of one region; a hidden field never blocks and shows only with a value", () => {
    const all = [fv({ id: "a", region: "result", required: true }), fv({ id: "b", region: "result", required: true, value: "x" }), fv({ id: "c", region: "review", required: true }), fv({ id: "d", region: "result", required: true, hidden: true }), fv({ id: "e", region: "result", hidden: true, value: 3 })];
    expect(emptyRequired(all, "result").map((f) => f.id)).toEqual(["a"]);
    expect(fieldsIn(all, "result").map((f) => f.id)).toEqual(["a", "b", "e"]);
  });
});

describe("reorder inside a region", () => {
  it("puts the new order in the slots of the region and leaves the other regions where they are", () => {
    const all = [{ id: "d1", region: "description" as const, position: 0 }, { id: "r1", region: "result" as const, position: 1 }, { id: "d2", region: "description" as const, position: 2 }, { id: "r2", region: "result" as const, position: 3 }];
    expect(reorderWithin(all, "description", ["d2", "d1"])).toEqual(["d2", "r1", "d1", "r2"]);
    expect(reorderWithin(all, "result", ["r2", "r1"])).toEqual(["d1", "r2", "d2", "r1"]);
  });
});

describe("display of a value", () => {
  it("shows select names and Vietnamese dates; empty is empty", () => {
    expect(fieldDisplay(sel, "o1")).toBe("VNG");
    expect(fieldDisplay(multi, ["g", "d"])).toBe("Gấp, Dài");
    expect(fieldDisplay(def({ type: "date" }), "2026-12-09")).toBe("09/12/2026");
    expect(fieldDisplay(sel, null)).toBe("");
  });
});
