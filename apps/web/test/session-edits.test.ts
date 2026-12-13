import { describe, expect, it, vi } from "vitest";

/** Two edits of the same row sent one after the other: the answer to the first must not wipe the cell the second already shows (flaky stage2c1 "sửa ô theo kiểu", 12H-47B). */
const pending: { resolve: (rows: unknown[]) => void; reject: (e: Error) => void; chunk: { id: string; data: Record<string, unknown> }[] }[] = [];
vi.mock("../src/lib/datahub/api", () => ({
  batchRows: (_t: string, chunk: { id: string; data: Record<string, unknown> }[]) => new Promise((resolve, reject) => pending.push({ chunk, reject, resolve: (rows) => resolve({ results: rows.map((row) => ({ row })), seq: 1 }) })),
  fetchGroups: vi.fn(),
  fetchRowsByIds: vi.fn(),
  restoreRowsBatch: vi.fn(),
}));

import { TableSession } from "../src/lib/datahub/session";

const row = (data: Record<string, unknown>) => ({ id: "r1", row_no: 1, version: 1, data }) as never;

describe("TableSession.doEdits", () => {
  it("the answer to an earlier edit keeps the cell of a later edit of the same row", async () => {
    const s = new TableSession({ id: "t1", columns: [{ key: "a", name: "A" }, { key: "b", name: "B" }] } as never);
    s.store.append([row({ a: 1, b: 1 })], { positionKnown: true });
    const first = s.doEdits([{ rowId: "r1", key: "a", value: 2 }]);
    const second = s.doEdits([{ rowId: "r1", key: "b", value: 3 }]);
    expect(s.store.get("r1")!.data).toMatchObject({ a: 2, b: 3 });
    // the server answers the first edit with a row that does not have the second yet
    pending[0]!.resolve([row({ a: 2, b: 1 })]);
    await first;
    expect(s.store.get("r1")!.data).toMatchObject({ a: 2, b: 3 });
    pending[1]!.resolve([row({ a: 2, b: 3 })]);
    await second;
    expect(s.store.get("r1")!.data).toMatchObject({ a: 2, b: 3 });
  });

  it("a refused edit goes back to the old value but keeps the cell of another edit still in flight", async () => {
    pending.length = 0;
    const s = new TableSession({ id: "t1", columns: [{ key: "a", name: "A" }, { key: "b", name: "B" }] } as never);
    s.store.append([row({ a: 1, b: 1 })], { positionKnown: true });
    const first = s.doEdits([{ rowId: "r1", key: "a", value: 2 }]);
    const refused = first.catch((e: Error) => e.message);
    const second = s.doEdits([{ rowId: "r1", key: "b", value: 3 }]);
    pending[0]!.reject(new Error("refused"));
    expect(await refused).toBe("refused");
    expect(s.store.get("r1")!.data).toMatchObject({ a: 1, b: 3 });
    pending[1]!.resolve([row({ a: 1, b: 3 })]);
    await second;
  });
});
