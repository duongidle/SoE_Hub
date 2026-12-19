import { describe, expect, it, vi } from "vitest";
import { createCoalescer } from "../src/lib/coalesce";
import { createKeyThrottle } from "../src/lib/live-throttle";
import { fetchRetry429, MAX_429_RETRIES, retryAfterMs } from "../src/lib/api";

/** Một máy chủ giả: mỗi lệnh ghi chờ tay, trả version tăng dần; ghi lại (giá trị, version) đã gửi. */
function fakeServer(startVersion = 1) {
  let version = startVersion;
  const calls: { value: unknown; version: number }[] = [];
  const waiting: { ok: () => void; fail: (e: Error) => void }[] = [];
  const write = (value: unknown, v: number) =>
    new Promise<{ version: number }>((resolve, reject) => {
      calls.push({ value, version: v });
      waiting.push({ ok: () => resolve({ version: ++version }), fail: reject });
    });
  return { calls, write, waiting };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const hooks = () => ({ finish: vi.fn(async () => undefined), onError: vi.fn() });

describe("coalescer: bấm liên tục", () => {
  it("bấm 20 lần: tối đa 2 lệnh ghi, giá trị cuối đúng, version nối tiếp", async () => {
    const c = createCoalescer();
    const s = fakeServer(5);
    const h = hooks();
    for (let i = 0; i < 20; i++) c.set("t1", "status", i % 2 === 0 ? "doing" : "todo", { saved: "todo", version: 5, write: s.write }, h);
    expect(c.shown("t1", "status")?.v).toBe("todo");
    await tick();
    expect(s.calls).toHaveLength(1);
    s.waiting[0]!.ok();
    await tick();
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]).toEqual({ value: "todo", version: 6 });
    s.waiting[1]!.ok();
    await tick();
    expect(h.finish).toHaveBeenCalledTimes(1);
    expect(c.active("t1")).toBe(false);
  });

  it("giá trị cuối trùng giá trị đã lưu thì không gửi lệnh thứ hai", async () => {
    const c = createCoalescer();
    const s = fakeServer();
    const h = hooks();
    c.set("t", "p", "high", { saved: null, version: 1, write: s.write }, h);
    c.set("t", "p", null, { saved: null, version: 1, write: s.write }, h);
    c.set("t", "p", "high", { saved: null, version: 1, write: s.write }, h);
    await tick();
    s.waiting[0]!.ok();
    await tick();
    expect(s.calls.map((x) => x.value)).toEqual(["high"]);
  });

  it("lỗi: trả về giá trị đã lưu và báo, không gửi tiếp", async () => {
    const c = createCoalescer();
    const s = fakeServer();
    const h = hooks();
    c.set("t", "status", "doing", { saved: "todo", version: 1, write: s.write }, h);
    c.set("t", "status", "todo", { saved: "todo", version: 1, write: s.write }, h);
    s.waiting[0]!.fail(new Error("version cũ"));
    await tick();
    expect(h.onError).toHaveBeenCalledTimes(1);
    expect(s.calls).toHaveLength(1);
    expect(c.shown("t", "status")).toBeUndefined();
    expect(h.finish).toHaveBeenCalled();
  });

  it("đóng ngăn giữa chừng (không ai nghe nữa) vẫn gửi giá trị cuối, các trường dùng chung version", async () => {
    const c = createCoalescer();
    const s = fakeServer();
    const h = hooks();
    const off = c.subscribe("t", () => undefined);
    c.set("t", "status", "doing", { saved: "todo", version: 1, write: s.write }, h);
    c.set("t", "priority", "high", { saved: null, version: 1, write: s.write }, h);
    off();
    s.waiting[0]!.ok();
    await tick();
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]).toEqual({ value: "high", version: 2 });
    s.waiting[1]!.ok();
    await tick();
    expect(h.finish).toHaveBeenCalledTimes(1);
  });
});

describe("coalescer: chờ yên rồi mới làm tươi", () => {
  it("bấm tiếp trong lúc chờ yên thì cả loạt chỉ làm tươi một lần", async () => {
    const c = createCoalescer();
    const s = fakeServer();
    const h = { ...hooks(), settleMs: 30 };
    c.set("t", "status", "doing", { saved: "todo", version: 1, write: s.write }, h);
    s.waiting[0]!.ok();
    await new Promise((r) => setTimeout(r, 10));
    c.set("t", "status", "todo", { saved: "todo", version: 1, write: s.write }, h); // trong lúc chờ yên
    await new Promise((r) => setTimeout(r, 5));
    expect(h.finish).not.toHaveBeenCalled();
    s.waiting[1]!.ok();
    await new Promise((r) => setTimeout(r, 80));
    expect(h.finish).toHaveBeenCalledTimes(1);
    expect(s.calls.map((x) => x.value)).toEqual(["doing", "todo"]);
  });
});

describe("bộ gộp tín hiệu", () => {
  const mk = () => {
    let t = 0;
    const timers: { at: number; fn: () => void; dead?: boolean }[] = [];
    const th = createKeyThrottle(1000, () => t, { set: (fn, ms) => { const x = { at: t + ms, fn }; timers.push(x); return x; }, clear: (h) => { (h as { dead?: boolean }).dead = true; } });
    const advance = (ms: number) => { t += ms; for (const x of timers.filter((y) => !y.dead && y.at <= t)) { x.dead = true; x.fn(); } };
    return { th, advance };
  };
  it("lần đầu chạy ngay, 50 tín hiệu dồn gom thành đúng một lần cuối", () => {
    const { th, advance } = mk();
    const run = vi.fn();
    th.trigger("k", run);
    expect(run).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 50; i++) { advance(10); th.trigger("k", run); }
    expect(run).toHaveBeenCalledTimes(1);
    advance(1000);
    expect(run).toHaveBeenCalledTimes(2);
    advance(5000);
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("khi đã yên thì chạy ngay; khoá khác không ảnh hưởng nhau", () => {
    const { th, advance } = mk();
    const a = vi.fn(), b = vi.fn();
    th.trigger("a", a);
    th.trigger("b", b);
    advance(1500);
    th.trigger("a", a);
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(1);
  });
  it("làm tươi do chính mình (mark) hẹn một lần cuối thay vì chạy liền", () => {
    const { th, advance } = mk();
    const run = vi.fn();
    th.mark("k");
    th.trigger("k", run);
    expect(run).not.toHaveBeenCalled();
    advance(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("429 ở truy vấn đọc", () => {
  const res = (status: number, retry?: string) => ({ status, headers: { get: (n: string) => (n === "retry-after" ? (retry ?? null) : null) } }) as unknown as Response;
  it("đọc Retry-After, có trần và giá trị mặc định", () => {
    expect(retryAfterMs(res(429, "3"))).toBe(3000);
    expect(retryAfterMs(res(429, "999"))).toBe(30_000);
    expect(retryAfterMs(res(429))).toBe(3000);
  });
  it("tự chờ rồi gọi lại, trả kết quả khi hết 429", async () => {
    const seq = [res(429, "2"), res(429, "1"), res(200)];
    const waits: number[] = [];
    const out = await fetchRetry429(async () => seq.shift()!, async (ms) => { waits.push(ms); });
    expect(out.status).toBe(200);
    expect(waits).toEqual([2000, 1000]);
  });
  it("có trần số lần thử: quá thì trả 429 cho người gọi", async () => {
    let n = 0;
    const out = await fetchRetry429(async () => { n++; return res(429, "1"); }, async () => undefined);
    expect(out.status).toBe(429);
    expect(n).toBe(MAX_429_RETRIES + 1);
  });
});
