import { describe, expect, it } from "vitest";
import { crumbOf } from "../src/pages/automation/node-header";

const base = { groupLabel: "Kích hoạt", number: null as number | null, typeLabel: "Có dòng mới" };
describe("crumbOf", () => {
  it("unnamed trigger: only the group", () => expect(crumbOf({ ...base, group: "trigger", name: "" })).toBe("Kích hoạt"));
  it("named trigger: group and kind", () => expect(crumbOf({ ...base, group: "trigger", name: "Deal mới" })).toBe("Kích hoạt · Có dòng mới"));
  it("unnamed step: number and group", () => expect(crumbOf({ group: "workhub", groupLabel: "Workhub", number: 3, typeLabel: "Tạo việc", name: "" })).toBe("Bước 3 · Workhub"));
  it("named step: number, group and kind; never the name", () => expect(crumbOf({ group: "workhub", groupLabel: "Workhub", number: 3, typeLabel: "Tạo việc", name: "Việc cho Manager" })).toBe("Bước 3 · Workhub · Tạo việc"));
  it("name equal to the kind is not repeated", () => expect(crumbOf({ group: "workhub", groupLabel: "Workhub", number: 3, typeLabel: "Tạo việc", name: "Tạo việc" })).toBe("Bước 3 · Workhub"));
});
