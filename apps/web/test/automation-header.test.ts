import { describe, expect, it } from "vitest";
import { crumbOf } from "../src/pages/automation/node-header";

const base = { groupLabel: "Khi nào chạy", number: null as number | null, typeLabel: "Có dòng mới" };
describe("crumbOf", () => {
  it("unnamed trigger: only the group", () => expect(crumbOf({ ...base, group: "trigger", name: "" })).toBe("Khi nào chạy"));
  it("named trigger: group and kind", () => expect(crumbOf({ ...base, group: "trigger", name: "Deal mới" })).toBe("Khi nào chạy · Có dòng mới"));
  it("unnamed step: number and group", () => expect(crumbOf({ group: "workhub", groupLabel: "Workhub", number: 3, typeLabel: "Tạo việc", name: "" })).toBe("Bước 3 · Workhub"));
  it("named step: number, group and kind; never the name", () => expect(crumbOf({ group: "workhub", groupLabel: "Workhub", number: 3, typeLabel: "Tạo việc", name: "Việc cho Manager" })).toBe("Bước 3 · Workhub · Tạo việc"));
  it("name equal to the kind is not repeated", () => expect(crumbOf({ group: "workhub", groupLabel: "Workhub", number: 3, typeLabel: "Tạo việc", name: "Tạo việc" })).toBe("Bước 3 · Workhub"));
});
