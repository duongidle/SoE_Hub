import { describe, expect, it } from "vitest";
import { readOnlyReason } from "../src/lib/datahub/cells";
import { decideBarDrop, decideDueEdit, decideMatrixDrop, fixSpan, shiftSpan, spanOf, vnInstant } from "../src/pages/workhub/list-views/drag-rules";
import { arrowPath, boxOf, buildLines, headerOf, linkPath, linksOf, PX_PER_DAY, rangeOf, ROW_H } from "../src/pages/workhub/list-views/gantt-model";
import { cfKey } from "../src/pages/workhub/filter-model";
import { dropHint, dropHints, matrixCells } from "../src/pages/workhub/list-views/matrix-model";
import { allColumns, chosenColumns, columnLocks, fieldKey, readChoice, sortRows, taskRow, totalSpecs } from "../src/pages/workhub/list-views/table-model";
import type { FieldOut, GanttGroup, GanttTask, MatrixTask, Task } from "../src/pages/workhub/types";

const ME = "me";
const OTHER = "other";
const task = (p: Partial<Task> = {}): Task => ({ id: "t", name: "Việc", kind: "task", status: "todo", list_id: "l", section_id: null, parent_id: null, row_table_id: null, row_id: null, is_private: false, human_only: false, assigner_id: ME, assignee_id: OTHER, priority: "medium", due_date: "2026-12-20", due_at: null, plan_start: null, plan_end: null, estimate_min: null, due_change_count: 0, completed_at: null, cancel_reason: null, approval: null, current_approver_id: null, recurrence_id: null, version: 1, created_at: "2026-12-01T03:00:00Z", updated_at: "2026-12-01T03:00:00Z", ...p });

describe("Gantt bars", () => {
  it("a planned bar is its Lịch làm; a deadline bar becomes the working hours of its first and last day", () => {
    const planned = spanOf({ bar_start: vnInstant("2026-12-10", 600), bar_end: vnInstant("2026-12-11", 720), planned: true });
    expect(planned).toEqual({ startDay: "2026-12-10", startMin: 600, endDay: "2026-12-11", endMin: 720 });
    // created 12/12 14:32 -> deadline 14/12 (the bar ends at midnight after the due day)
    const plain = spanOf({ bar_start: "2026-12-12T07:32:00Z", bar_end: vnInstant("2026-12-15", 0), planned: false });
    expect(plain).toEqual({ startDay: "2026-12-12", startMin: 540, endDay: "2026-12-14", endMin: 1020 });
    expect(spanOf({ bar_start: "2026-12-12T07:32:00Z", bar_end: null, planned: false }).endDay).toBe("2026-12-12");
  });
  it("moving keeps the hours; an edge never passes the other one", () => {
    const s = { startDay: "2026-12-10", startMin: 600, endDay: "2026-12-12", endMin: 720 };
    expect(shiftSpan(s, "move", 3)).toEqual({ startDay: "2026-12-13", startMin: 600, endDay: "2026-12-15", endMin: 720 });
    expect(shiftSpan(s, "start", 9).startDay).toBe("2026-12-12");
    expect(shiftSpan(s, "end", -9).endDay).toBe("2026-12-10");
    // one day left with the end before the start: the bar keeps 30 minutes
    expect(fixSpan({ startDay: "2026-12-10", startMin: 600, endDay: "2026-12-10", endMin: 540 }).endMin).toBe(630);
  });
  const from = { startDay: "2026-12-10", startMin: 540, endDay: "2026-12-12", endMin: 1020 };
  it("a drop inside the deadline sets Lịch làm only", () => {
    const d = decideBarDrop(task(), from, shiftSpan(from, "move", 2), ME);
    expect(d).toEqual({ kind: "plan", plan_start: vnInstant("2026-12-12", 540), plan_end: vnInstant("2026-12-14", 1020) });
    expect(decideBarDrop(task(), from, from, ME).kind).toBe("none");
  });
  it("beyond the deadline: the giver moves it, the receiver asks, anybody else is refused", () => {
    const to = shiftSpan(from, "end", 10);
    expect(decideBarDrop(task(), from, to, ME)).toMatchObject({ kind: "set_due", due_date: "2026-12-22" });
    expect(decideBarDrop(task({ assigner_id: OTHER, assignee_id: ME }), from, to, ME)).toEqual({ kind: "request_due", date: "2026-12-22" });
    expect(decideBarDrop(task({ assigner_id: OTHER, assignee_id: OTHER }), from, to, ME).kind).toBe("deny");
  });
  it("a closed task and a meeting past its date", () => {
    expect(decideBarDrop(task({ status: "done" }), from, shiftSpan(from, "move", 1), ME).kind).toBe("deny");
    expect(decideBarDrop(task({ kind: "meeting" }), from, shiftSpan(from, "end", 30), ME).kind).toBe("plan");
  });
});

describe("Gantt layout", () => {
  const bar = (id: string, over: Partial<GanttTask> = {}): GanttTask => ({ id, name: id, kind: "task", status: "todo", priority: null, section_id: null, parent_id: null, assignee_id: null, due_date: null, due_at: null, plan_start: null, plan_end: null, bar_start: vnInstant("2026-12-10", 540), bar_end: vnInstant("2026-12-12", 1020), planned: true, version: 1, ...over });
  const grp = (section_id: string | null, position: number, over: Partial<GanttGroup> = {}): GanttGroup => ({ section_id, name: section_id ?? "Không có nhóm", position, due_date: null, task_count: 0, bar_start: null, bar_end: null, ...over });
  const data = { tasks: [bar("a", { section_id: "s1" }), bar("b", { section_id: "s1", parent_id: "a", bar_start: vnInstant("2026-12-09", 540) }), bar("c", { bar_start: vnInstant("2026-12-08", 540) }), bar("d", { section_id: "gone" })], groups: [grp("s1", 1), grp(null, 0)] };
  it("lists a group line, then its tasks with a sub-task under its parent; an unknown group falls to none", () => {
    const l = buildLines(data, new Set(), null);
    expect(l.map((x) => (x.type === "group" ? `G:${x.key}` : `${x.depth ? "  " : ""}${x.task.id}`))).toEqual(["G:none", "c", "d", "G:s1", "a", "  b"]);
  });
  it("a closed group shows no task line; a filter drops groups with nothing left", () => {
    expect(buildLines(data, new Set(["s1"]), null).map((x) => x.key)).toEqual(["none", "c", "d", "s1"]);
    expect(buildLines(data, new Set(), new Set(["a"])).map((x) => x.key)).toEqual(["s1", "a"]);
  });
  it("the range starts on a Monday with room before the first bar and after the last", () => {
    const r = rangeOf({ tasks: data.tasks, groups: [grp("s1", 1, { due_date: "2026-12-30" })] }, "2026-12-11", 20);
    expect(r.origin).toBe("2026-11-30");
    expect(r.days).toBeGreaterThanOrEqual(31);
  });
  it("places a bar by day, with the hours inside the day", () => {
    const b = boxOf(vnInstant("2026-12-11", 720), vnInstant("2026-12-13", 720), "2026-12-10", 10);
    expect(b).toEqual({ x: 15, w: 20 });
    expect(boxOf(vnInstant("2026-12-11", 0), null, "2026-12-10", 10).w).toBe(6);
  });
  it("draws a dependency from the end of one bar to the start of the next, with steps when they overlap", () => {
    const bars = new Map([["a", { x: 0, w: 100 }], ["b", { x: 150, w: 50 }], ["c", { x: 60, w: 50 }]]);
    const rows = new Map([["a", 0], ["b", 1], ["c", 2]]);
    const links = linksOf([{ before_id: "a", after_id: "b", kind: "fs", warning: null }, { before_id: "a", after_id: "c", kind: "fs", warning: { code: "starts_before_predecessor_ends", predecessor_at: "", successor_at: "" } }, { before_id: "a", after_id: "x", kind: "fs", warning: null }], bars, rows);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({ kind: "fs", x1: 100, y1: ROW_H / 2, x2: 150, y2: ROW_H + ROW_H / 2, warning: false, code: null });
    expect(links[1]).toMatchObject({ warning: true, code: "starts_before_predecessor_ends" });
    expect(linkPath(100, 18, 150, 54)).toBe("M100 18 H110 V54 H150");
    expect(linkPath(100, 18, 60, 90)).toContain(`V${18 + ROW_H / 2}`);
  });
  it("anchors a line by its kind: ss joins the two starts, ff the two ends", () => {
    const bars = new Map([["a", { x: 40, w: 100 }], ["b", { x: 80, w: 120 }]]);
    const rows = new Map([["a", 0], ["b", 1]]);
    const [ss] = linksOf([{ before_id: "a", after_id: "b", kind: "ss", warning: { code: "starts_before_predecessor_starts", predecessor_at: "", successor_at: "" } }], bars, rows);
    expect(ss).toMatchObject({ kind: "ss", x1: 40, x2: 80, code: "starts_before_predecessor_starts" });
    const [ff] = linksOf([{ before_id: "a", after_id: "b", kind: "ff", warning: null }], bars, rows);
    expect(ff).toMatchObject({ kind: "ff", x1: 140, x2: 200, warning: false });
    // ss goes round the left of both starts, ff round the right of both ends; both end on the anchor of the next bar
    expect(linkPath(40, 20, 80, 60, "ss")).toBe("M40 20 H30 V60 H80");
    expect(linkPath(90, 20, 40, 60, "ss")).toBe("M90 20 H30 V60 H40");
    expect(linkPath(140, 20, 200, 60, "ff")).toBe("M140 20 H210 V60 H200");
    expect(linkPath(240, 20, 200, 60, "ff")).toBe("M240 20 H250 V60 H200");
    expect(linkPath(100, 18, 150, 54, "fs")).toBe(linkPath(100, 18, 150, 54));
    // the arrow points into the start of the next bar (fs, ss) and into its end (ff)
    expect(arrowPath(80, 60, "ss")).toBe("M80 60 l-6 -4 v8 z");
    expect(arrowPath(200, 60, "ff")).toBe("M200 60 l6 -4 v8 z");
  });
  it("header: months and a mark per day, per Monday, or none", () => {
    const r = { origin: "2026-11-30", days: 14 };
    const d = headerOf(r, "day");
    expect(d.marks).toHaveLength(14);
    expect(d.months.map((m) => m.label)).toEqual(["Tháng 11/2026", "Tháng 12/2026"]);
    expect(d.months[0]!.w).toBe(PX_PER_DAY.day);
    expect(headerOf(r, "week").marks.map((m) => m.label)).toEqual(["30/11", "07/12"]);
    expect(headerOf(r, "month").marks).toEqual([]);
  });
});

describe("Ma trận Eisenhower", () => {
  const today = "2026-12-11";
  const cur = (cell: "q1" | "q2" | "q3" | "q4", overridden = false) => ({ cell, overridden });
  it("the Important axis is the priority: High going in, Medium going out", () => {
    expect(decideMatrixDrop(task(), cur("q4"), "q2", ME, today, 2)).toEqual({ kind: "write", priority: "high" });
    expect(decideMatrixDrop(task({ priority: "high" }), cur("q2"), "q4", ME, today, 2)).toEqual({ kind: "write", priority: "medium" });
  });
  it("the Urgent axis: the giver moves the deadline to the edge of urgent, the receiver only places the card", () => {
    expect(decideMatrixDrop(task(), cur("q2"), "q1", ME, today, 2)).toEqual({ kind: "write", due_date: "2026-12-13" });
    expect(decideMatrixDrop(task(), cur("q1"), "q2", ME, today, 2)).toEqual({ kind: "write", due_date: "2026-12-14" });
    expect(decideMatrixDrop(task({ assigner_id: OTHER, assignee_id: ME }), cur("q2"), "q1", ME, today, 2)).toEqual({ kind: "write", urgent: true });
    expect(decideMatrixDrop(task({ assigner_id: OTHER, assignee_id: ME }), cur("q3"), "q4", ME, today, 2)).toEqual({ kind: "write", urgent: false });
  });
  it("both axes at once, a cell set by hand cleared when the giver moves the real deadline, closed and same cell", () => {
    expect(decideMatrixDrop(task(), cur("q4", true), "q1", ME, today, 2)).toEqual({ kind: "write", priority: "high", due_date: "2026-12-13", clear: true });
    expect(decideMatrixDrop(task({ assigner_id: OTHER }), cur("q4"), "q1", ME, today, 2)).toEqual({ kind: "write", priority: "high", urgent: true });
    expect(decideMatrixDrop(task({ status: "cancelled" }), cur("q4"), "q1", ME, today, 2).kind).toBe("deny");
    expect(decideMatrixDrop(task(), cur("q1"), "q1", ME, today, 2).kind).toBe("none");
  });
  it("without the right to change the priority, crossing the Quan trọng axis is refused before any command; the Gấp axis still works", () => {
    const mine = { assigner_id: OTHER, can_priority: false };
    expect(decideMatrixDrop(task(mine), cur("q4"), "q2", ME, today, 2).kind).toBe("deny");
    expect(decideMatrixDrop(task(mine), cur("q4"), "q1", ME, today, 2).kind).toBe("deny");
    expect(decideMatrixDrop(task(mine), cur("q4"), "q3", ME, today, 2)).toEqual({ kind: "write", urgent: true });
    expect(decideMatrixDrop({ ...task(mine), can_priority: true }, cur("q4"), "q2", ME, today, 2)).toEqual({ kind: "write", priority: "high" });
  });
  it("the hint of each cell comes from the same decision: blocked cells say why, the others say what changes", () => {
    const m: MatrixTask = { id: "a", name: "a", status: "todo", priority: "medium", due_date: null, assignee_id: ME, assigner_id: OTHER, list_id: null, section_id: null, version: 1, important: false, urgent: false, overridden: false, can_priority: false, cell: "q4" };
    const h = dropHints(m, ME, today, 2)!;
    expect(h.q4.text).toBe("");
    expect(h.q3).toEqual({ ok: true, text: expect.stringContaining("xếp vào Gấp") });
    expect(h.q2.ok).toBe(false);
    expect(h.q2.text).toMatch(/không đổi được ưu tiên/);
    expect(dropHints(null, ME, today, 2)).toBeNull();
    expect(dropHint({ kind: "write", priority: "high", due_date: "2026-12-13" }).text).toBe("Thả vào đây: đổi ưu tiên thành Cao, đổi thời hạn sang 13/12");
  });
  it("puts the tasks in their cell, narrowed by the filters", () => {
    const m = (id: string, cell: MatrixTask["cell"]): MatrixTask => ({ id, name: id, status: "todo", priority: null, due_date: null, assignee_id: null, assigner_id: ME, list_id: null, section_id: null, version: 1, important: false, urgent: false, overridden: false, can_priority: true, cell });
    const all = [m("a", "q1"), m("b", "q4"), m("c", "q4")];
    expect(matrixCells(all, null).q4.map((x) => x.id)).toEqual(["b", "c"]);
    expect(matrixCells(all, new Set(["c", "a"])).q4.map((x) => x.id)).toEqual(["c"]);
  });
});

describe("Bảng", () => {
  const sections = [{ id: "s1", name: "Chuẩn bị", position: 1 }];
  const field = (id: string, type: string, extra: Partial<FieldOut> = {}): FieldOut => ({ id, list_id: "l", region: "description", type, name: `F ${id}`, hint: null, required: false, default_value: null, config: {}, position: 1, hidden: false, version: 1, ...extra });
  const money = field("m", "number");
  const cols = allColumns(sections, [money, field("u", "user")]);

  it("the system columns come first, then the fields; keys of custom fields carry their id", () => {
    expect(cols.map((c) => c.key).slice(0, 3)).toEqual(["name", "status", "assignee"]);
    expect(cols.at(-2)!.key).toBe(fieldKey("m"));
    const locks = columnLocks([field("u", "user"), money]);
    expect(Object.keys(locks).sort()).toEqual(["assignee", "assigner", "created", "due_changes", "f:u", "plan", "status"]);
  });
  it("the chosen columns keep their order, drop a field that is gone and never end empty", () => {
    expect(chosenColumns(cols, ["due_date", "name", "f:gone"]).map((c) => c.key)).toEqual(["due_date", "name"]);
    expect(chosenColumns(cols, ["f:gone"]).map((c) => c.key)).toEqual(["name"]);
  });
  it("a task becomes a row: select ids, dates as text, field values; a closed task is locked in every cell", () => {
    const locks = columnLocks([field("u", "user")]);
    const r = taskRow(task({ priority: "high", section_id: "s1", assignee_name: "An" }), { locks, sections: new Map([["s1", "Chuẩn bị"]]), values: new Map([["m", new Map([["t", 5]])]]) });
    expect(r.data).toMatchObject({ name: "Việc", status: "Cần làm", assignee: "An", priority: "high", due_date: "2026-12-20", section: "s1", [fieldKey("m")]: 5 });
    const closed = taskRow(task({ status: "done" }), { locks, sections: new Map(), values: new Map() });
    expect(readOnlyReason(cols[0]!, "edit_data", closed)).toMatch(/đã đóng/);
    expect(readOnlyReason(cols[0]!, "edit_data", r)).toBeNull();
    expect(readOnlyReason(cols.find((c) => c.key === "status")!, "edit_data", r)).toMatch(/Xong/);
    expect(readOnlyReason(cols.find((c) => c.key === "priority")!, "edit_data", r)).toBeNull();
    expect(readOnlyReason(cols.at(-1)!, "edit_data", r)).toMatch(/chi tiết việc/);
  });
  it("sorts by the type of the column: numbers by value, selects by option order, empty last both ways", () => {
    const rows = [{ id: "1", data: { x: 10, p: "low" } }, { id: "2", data: { x: 9, p: "high" } }, { id: "3", data: { x: null, p: null } }, { id: "4", data: { x: 100, p: "medium" } }];
    const num = { ...cols.find((c) => c.key === "estimate_min")!, key: "x" };
    expect(sortRows(rows, num, "asc").map((r) => r.id)).toEqual(["2", "1", "4", "3"]);
    expect(sortRows(rows, num, "desc").map((r) => r.id)).toEqual(["4", "1", "2", "3"]);
    const pri = { ...cols.find((c) => c.key === "priority")!, key: "p" };
    expect(sortRows(rows, pri, "asc").map((r) => r.id)).toEqual(["2", "4", "1", "3"]);
  });
  it("asks the server to total only the number columns shown, each by the name the server knows", () => {
    expect(totalSpecs(chosenColumns(cols, ["name", fieldKey("m"), "estimate_min", "due_changes"])).map((t) => [t.key, t.field])).toEqual([[fieldKey("m"), cfKey("m")], ["estimate_min", "estimate_min"], ["due_changes", "due_change_count"]]);
    expect(totalSpecs(chosenColumns(cols, ["name"]))).toEqual([]);
  });
  it("reads the saved choice and falls back on bad data", () => {
    expect(readChoice(null).cols[0]).toBe("name");
    expect(readChoice("{bad").cols[0]).toBe("name");
    expect(readChoice(JSON.stringify({ cols: ["name", "priority"], frozen: 9, sort: { key: "priority", dir: "desc" } }))).toMatchObject({ cols: ["name", "priority"], frozen: 2, sort: { key: "priority", dir: "desc" } });
    expect(readChoice(JSON.stringify({ cols: ["name"], sort: { key: 3, dir: "x" } })).sort).toBeNull();
  });
  it("a deadline typed in a cell: the giver writes it, a receiver who has a deadline asks", () => {
    expect(decideDueEdit(task(), "2026-12-25", ME)).toEqual({ kind: "set", due_date: "2026-12-25" });
    expect(decideDueEdit(task(), "2026-12-20", ME).kind).toBe("none");
    const mine = task({ assigner_id: OTHER, assignee_id: ME });
    expect(decideDueEdit(mine, "2026-12-25", ME)).toEqual({ kind: "request_due", date: "2026-12-25" });
    expect(decideDueEdit(task({ assigner_id: OTHER, assignee_id: ME, due_date: null }), "2026-12-25", ME).kind).toBe("set");
  });
});
