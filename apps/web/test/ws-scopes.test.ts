import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { WS_GROUP, refreshWs, writeTaskResult } from "../src/lib/ws-scopes";

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}

describe("phạm vi tải lại của Workhub", () => {
  it("mọi khoá [WS, x] trong mã đều đã khai báo nhóm ở ws-scopes.ts", () => {
    const used = new Set<string>();
    for (const f of walk(path.resolve(import.meta.dirname, "../src"))) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/(?:\[WS|\["ws"), "([a-z][a-z-]*)"/g)) used.add(m[1]!);
    }
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((k) => !(k in WS_GROUP))).toEqual([]);
  });

  const setup = () => {
    const qc = new QueryClient();
    const calls: string[] = [];
    const watch = (key: unknown[]) => {
      const name = JSON.stringify(key);
      new QueryObserver(qc, { queryKey: key, queryFn: async () => { calls.push(name); return 1; } }).subscribe(() => undefined);
    };
    return { qc, calls, watch };
  };

  it("đổi một việc: nhóm việc và danh sách có số việc tải lại; cấu trúc thuần và chi tiết việc khác thì không", async () => {
    const { qc, calls, watch } = setup();
    const keys = [["ws", "task", "A"], ["ws", "task", "B"], ["ws", "history", "B"], ["ws", "list-tasks", "L", null], ["ws", "lists"], ["ws", "folders"], ["ws", "templates"], ["ws", "views", "all"], ["ws", "inbox-count"]];
    for (const k of keys) watch(k);
    await new Promise((r) => setTimeout(r, 20));
    calls.length = 0;
    await refreshWs(qc, { tasks: ["A"] });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.sort()).toEqual([JSON.stringify(["ws", "folders"]), JSON.stringify(["ws", "inbox-count"]), JSON.stringify(["ws", "list-tasks", "L", null]), JSON.stringify(["ws", "lists"]), JSON.stringify(["ws", "task", "A"])].sort());
    expect(qc.getQueryState(["ws", "task", "B"])?.isInvalidated).toBe(true); // đánh dấu cũ, lần mở sau tải lại
  });

  it("đổi cấu trúc thì tải lại cả nhóm cấu trúc; không biết việc nào thì tải mọi chi tiết", async () => {
    const { qc, calls, watch } = setup();
    for (const k of [["ws", "task", "B"], ["ws", "templates"]]) watch(k);
    await new Promise((r) => setTimeout(r, 20));
    calls.length = 0;
    await refreshWs(qc, { structure: true, tasks: "all" });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(2);
  });

  it("trả lời của máy chủ ghi thẳng vào chi tiết đúng việc, kèm cha", () => {
    const qc = new QueryClient();
    qc.setQueryData(["ws", "task", "A"], { id: "A", version: 1, status: "todo", can: { edit_all: true } });
    const spy = vi.fn();
    const touched = writeTaskResult(qc, { id: "A", version: 2, status: "doing", parent_id: "P" });
    spy(touched);
    expect(touched).toEqual(["A", "P"]);
    expect(qc.getQueryData(["ws", "task", "A"])).toEqual({ id: "A", version: 2, status: "doing", parent_id: "P", can: { edit_all: true } });
    expect(writeTaskResult(qc, { ok: true })).toEqual([]);
  });
});
