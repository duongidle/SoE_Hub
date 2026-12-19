/**
 * Gộp các lần làm tươi dữ liệu theo khoá: lần đầu chạy ngay, các lần dồn trong `windowMs` gom thành MỘT lần cuối (không bao giờ bỏ mất lần cuối).
 * Tối đa một lượt tải lại mỗi khoá mỗi `windowMs`, nên một loạt tín hiệu SSE không biến thành một loạt lượt tải.
 */
export interface Timers { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void }
const REAL: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as number) };

export function createKeyThrottle(windowMs = 1000, now: () => number = Date.now, timers: Timers = REAL) {
  const last = new Map<string, number>();
  const pending = new Map<string, { handle: unknown; fn: () => void }>();
  const run = (key: string, fn: () => void) => {
    last.set(key, now());
    fn();
  };
  return {
    /** Yêu cầu chạy `fn` cho `key` (tín hiệu từ nơi khác): chạy ngay nếu đã yên đủ lâu, không thì hẹn một lần cuối. */
    trigger(key: string, fn: () => void) {
      const p = pending.get(key);
      if (p) {
        p.fn = fn; // lần hẹn đang chờ sẽ chạy bản mới nhất
        return;
      }
      const wait = (last.get(key) ?? -Infinity) + windowMs - now();
      if (wait <= 0) return run(key, fn);
      const entry = { fn, handle: undefined as unknown };
      entry.handle = timers.set(() => {
        pending.delete(key);
        run(key, entry.fn);
      }, wait);
      pending.set(key, entry);
    },
    /** Ghi nhận là khoá vừa được làm tươi (do chính thay đổi của mình), để tín hiệu ngay sau đó không tải lại liền. */
    mark(key: string) {
      last.set(key, now());
    },
    dispose() {
      for (const p of pending.values()) timers.clear(p.handle);
      pending.clear();
    },
  };
}
export type KeyThrottle = ReturnType<typeof createKeyThrottle>;
