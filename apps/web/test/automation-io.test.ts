import { describe, expect, it } from "vitest";
import { fieldLabel, inputRows } from "../src/pages/automation/io-table";
import type { Lookups } from "../src/pages/automation/describe";

const lk = { catalog: undefined, table: (id: unknown) => (id === "t-1" ? "Bảng 1" : "…"), column: (_t: unknown, k: string) => (k === "c_1" ? "Tên" : "…"), list: () => "List A", form: () => "", template: () => "", connection: () => "", person: () => "Hà" } as unknown as Lookups;

describe("fieldLabel (settings table of a failed step)", () => {
  it("names a column by its table and never prints its code", () => {
    expect(fieldLabel("data.row.insert", "c_1", lk, "t-1")).toBe("Tên");
    expect(fieldLabel("data.row.insert", "c_cb54e99f", lk, "t-1")).not.toMatch(/c_cb54e99f/);
    expect(fieldLabel("data.row.insert", "table_id", lk, "t-1")).toBe("Bảng");
  });
});

describe("inputRows", () => {
  it("gives the written due date its name and shows it as dd/mm/yyyy", () => {
    expect(inputRows("workspace.task.create", { title: "X", due_date: "2026-12-20" }, lk)).toEqual([{ label: "Tiêu đề", value: "X" }, { label: "Hạn", value: "20/12/2026" }]);
  });
  it("shows names, not codes, and leaves out what the runner added", () => {
    const rows = inputRows("data.row.insert", { table_id: "t-1", c_1: "thử", labels: true }, lk);
    expect(rows).toEqual([{ label: "Bảng", value: "Bảng 1" }, { label: "Tên", value: "thử" }]);
  });
  it("reads the columns inside values with the table of the step", () => {
    expect(inputRows("data.row.insert", { table_id: "t-1", values: { c_1: "x" } }, lk)).toEqual([{ label: "Bảng", value: "Bảng 1" }, { label: "Tên", value: "x" }]);
  });
});
