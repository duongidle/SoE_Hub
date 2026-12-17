import { describe, expect, it } from "vitest";
import { staleLoader } from "../src/modules/automation/matcher";

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

describe("staleLoader (13K-L: the first row after switching an automation on was missed)", () => {
  it("a build begun before markDirty is not handed to a caller that came after it", async () => {
    const builds: ReturnType<typeof deferred<string>>[] = [];
    const loader = staleLoader(() => {
      const d = deferred<string>();
      builds.push(d);
      return d.promise;
    });
    const early = loader.get(); // another lane starts a build that reads the old state
    loader.markDirty(); // the automation was switched on
    const late = loader.get(); // the event of the first row
    expect(builds).toHaveLength(2);
    builds[0]!.resolve("old");
    builds[1]!.resolve("new");
    expect(await early).toBe("old");
    expect(await late).toBe("new");
    // the stale build is not kept: the next caller gets the fresh one without a third build
    expect(await loader.get()).toBe("new");
    expect(builds).toHaveLength(2);
  });
  it("callers at the same moment share one build, and a settled one is reused until markDirty", async () => {
    let n = 0;
    const loader = staleLoader(async () => ++n);
    const [a, b] = await Promise.all([loader.get(), loader.get()]);
    expect([a, b, n]).toEqual([1, 1, 1]);
    expect(await loader.get()).toBe(1);
    loader.markDirty();
    expect(await loader.get()).toBe(2);
  });
  it("a failed build is tried again at the next call", async () => {
    let n = 0;
    const loader = staleLoader(async () => {
      if (++n === 1) throw new Error("db down");
      return n;
    });
    await expect(loader.get()).rejects.toThrow("db down");
    expect(await loader.get()).toBe(2);
  });
});
