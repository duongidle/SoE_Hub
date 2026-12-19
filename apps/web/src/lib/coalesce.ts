/**
 * Gộp các lần bấm của trường một-bấm (Trạng thái, Ưu tiên...) của MỘT đối tượng (`scope`, ví dụ mã việc).
 * - Màn đổi ngay (`shown`), không đợi máy chủ.
 * - Mỗi đối tượng có một hàng đợi: khi một lệnh ghi đang chạy thì chỉ nhớ giá trị cuối của từng trường; xong lệnh trước mới gửi giá trị cuối
 *   với version máy chủ vừa trả (các trường của cùng đối tượng gửi lần lượt, dùng chung version).
 * - Giá trị cuối trùng giá trị đã lưu thì không gửi. Lỗi thì trả về giá trị đã lưu và báo (`onError`).
 * - Sống ở cấp module, không gắn vào màn hình: đóng ngăn hay chuyển việc giữa chừng vẫn gửi nốt giá trị cuối.
 */
export interface CoalesceCtx<V> {
  /** Giá trị đã lưu trên máy chủ và version của đối tượng lúc bấm (chỉ dùng khi hàng đợi đang rỗng). */
  saved: V;
  version: number;
  /** Gửi một giá trị; trả version mới của đối tượng. */
  write: (value: V, version: number) => Promise<{ version: number }>;
}
export interface CoalesceHooks {
  /** Chạy khi hết việc ghi (một lần cho cả loạt): làm tươi dữ liệu. */
  finish: () => Promise<unknown> | void;
  onError: (e: unknown) => void;
  /** Chờ yên chừng này (ms) sau lệnh ghi cuối rồi mới `finish`: bấm tiếp trong lúc chờ thì chưa làm tươi, cả loạt bấm chỉ tải lại một lần. */
  settleMs?: number;
}
export type Box<V> = { v: V };

interface Entry {
  version: number;
  busy: boolean;
  saved: Map<string, unknown>;
  shown: Map<string, Box<unknown>>;
  pending: Map<string, unknown>;
  writers: Map<string, CoalesceCtx<unknown>["write"]>;
  hooks: CoalesceHooks;
  listeners: Set<() => void>;
  /** Đánh thức lúc chờ yên khi có lần bấm mới (gửi ngay, không đợi hết chờ). */
  wake?: () => void;
}

export function createCoalescer() {
  const entries = new Map<string, Entry>();
  const listeners = new Map<string, Set<() => void>>();
  const notify = (scope: string) => listeners.get(scope)?.forEach((l) => l());

  async function drain(scope: string, e: Entry) {
    for (;;) {
      while (e.pending.size > 0) {
        const [field, value] = e.pending.entries().next().value as [string, unknown];
        e.pending.delete(field);
        if (Object.is(value, e.saved.get(field))) continue;
        try {
          const r = await e.writers.get(field)!(value, e.version);
          e.saved.set(field, value);
          e.version = r.version;
        } catch (err) {
          // Lỗi thật: mọi trường chưa gửi về giá trị đã lưu.
          e.pending.clear();
          for (const f of e.saved.keys()) e.shown.set(f, { v: e.saved.get(f) });
          notify(scope);
          e.hooks.onError(err);
        }
      }
      if (e.hooks.settleMs) {
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, e.hooks.settleMs);
          e.wake = () => {
            clearTimeout(t);
            resolve();
          };
        });
        e.wake = undefined;
        if (e.pending.size > 0) continue;
      }
      await e.hooks.finish();
      if (e.pending.size === 0) break; // có bấm thêm lúc đang làm tươi thì chạy tiếp
    }
    entries.delete(scope);
    notify(scope);
  }

  return {
    set<V>(scope: string, field: string, value: V, ctx: CoalesceCtx<V>, hooks: CoalesceHooks) {
      let e = entries.get(scope);
      if (!e) {
        e = { version: ctx.version, busy: false, saved: new Map(), shown: new Map(), pending: new Map(), writers: new Map(), hooks, listeners: new Set() };
        entries.set(scope, e);
      }
      if (!e.saved.has(field)) e.saved.set(field, ctx.saved);
      e.writers.set(field, ctx.write as CoalesceCtx<unknown>["write"]);
      e.hooks = hooks;
      e.shown.set(field, { v: value });
      e.pending.set(field, value);
      e.wake?.();
      notify(scope);
      if (!e.busy) {
        e.busy = true;
        void drain(scope, e);
      }
    },
    /** Giá trị đang hiện của một trường, hoặc undefined khi không có lần bấm nào đang chờ (hộp bọc để phân biệt với null). */
    shown<V>(scope: string, field: string): Box<V> | undefined {
      return entries.get(scope)?.shown.get(field) as Box<V> | undefined;
    },
    subscribe(scope: string, fn: () => void) {
      let s = listeners.get(scope);
      if (!s) listeners.set(scope, (s = new Set()));
      s.add(fn);
      return () => {
        s!.delete(fn);
        if (s!.size === 0) listeners.delete(scope);
      };
    },
    /** Còn lần ghi nào chưa xong (cho test). */
    active: (scope: string) => entries.has(scope),
  };
}

export const coalescer = createCoalescer();
