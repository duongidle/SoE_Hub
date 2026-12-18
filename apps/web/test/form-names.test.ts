import { describe, expect, it } from "vitest";
import type { FormConfig } from "../src/pages/form/model";
import { pickerNames } from "../src/pages/form/names";

const q = (id: string, label: string, input = "text") => ({ id, type: "question", input, label }) as never;
const cfg = (blocks: unknown[]) => ({ blocks }) as unknown as FormConfig;

describe("pickerNames", () => {
  it("calls a question by its title, without a number", () => {
    const n = pickerNames(cfg([q("a", "Bạn thích gì"), q("b", "")]));
    expect(n.get("a")).toBe("Bạn thích gì");
    expect(n.get("b")).toBe("(chưa có tiêu đề)");
  });
  it("tells same titles apart by group, then page, then kind", () => {
    const n = pickerNames(cfg([
      { id: "g1", type: "group", title: "Phần A", blocks: [q("a", "Ghi chú")] },
      { id: "g2", type: "group", title: "Phần B", blocks: [q("b", "Ghi chú")] },
    ]));
    expect(n.get("a")).toBe("Ghi chú · Nhóm Phần A");
    expect(n.get("b")).toBe("Ghi chú · Nhóm Phần B");
    const p = pickerNames(cfg([q("a", "Tên"), { id: "p", type: "page_break" }, q("b", "Tên")]));
    expect(p.get("a")).toBe("Tên · Trang 1");
    expect(p.get("b")).toBe("Tên · Trang 2");
    const k = pickerNames(cfg([q("a", "Tên"), q("b", "Tên", "number")]));
    expect(k.get("a")).not.toBe(k.get("b"));
    expect([...k.values()].some((v) => /\d+\./.test(v))).toBe(false);
  });
});
