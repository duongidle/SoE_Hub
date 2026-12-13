import { existsSync } from "node:fs";
import { cpus } from "node:os";
import { Worker } from "node:worker_threads";

/**
 * The pool of the JavaScript node (design module13 6.5): 2-4 `worker_threads` of the worker process, each running one job at a time in its own QuickJS runtime.
 * A job that outlives its time (the guest loop did not hear the interrupt) costs its thread: the thread is killed and a new one starts. Jobs wait in a queue when all threads are busy.
 */
export const JS_DEFAULT_TIMEOUT_MS = 1000;
export const JS_MAX_TIMEOUT_MS = 5000;

export type JsResult = { ok: true; json: string } | { ok: false; code: "js_error" | "js_timeout" | "js_memory" | "js_output_too_large"; message: string };

interface Job {
  id: number;
  code: string;
  input: unknown;
  timeoutMs: number;
  resolve(r: JsResult): void;
}
interface Slot {
  worker: Worker | null;
  job: Job | null;
  timer: NodeJS.Timeout | null;
}

/** The worker file: `.mjs` next to this source (dev, tests), `js-worker.js` next to the bundle (production, its own tsup entry). */
function workerUrl(): URL {
  const src = new URL("./js-worker.mjs", import.meta.url);
  return existsSync(src) ? src : new URL("./js-worker.js", import.meta.url);
}

export class JsPool {
  private slots: Slot[];
  private queue: Job[] = [];
  private nextId = 1;
  private closed = false;
  private target: number;

  constructor(size = Math.min(4, Math.max(2, Math.floor(cpus().length / 2)))) {
    this.target = Math.min(4, Math.max(1, size));
    this.slots = Array.from({ length: this.target }, () => ({ worker: null, job: null, timer: null }));
  }

  /** Changes the number of threads (the Admin setting): more start at once, fewer go when they are idle. */
  setSize(size: number): void {
    this.target = Math.min(4, Math.max(1, Math.floor(size)));
    while (this.slots.length < this.target) this.slots.push({ worker: null, job: null, timer: null });
    this.trim();
    this.pump();
  }

  private trim(): void {
    for (let i = this.slots.length - 1; i >= 0 && this.slots.length > this.target; i--) {
      const s = this.slots[i]!;
      if (s.job) continue;
      this.slots.splice(i, 1);
      void s.worker?.terminate();
    }
  }

  run(code: string, input: unknown, timeoutMs = JS_DEFAULT_TIMEOUT_MS): Promise<JsResult> {
    const ms = Math.min(JS_MAX_TIMEOUT_MS, Math.max(50, timeoutMs));
    return new Promise((resolve) => {
      this.queue.push({ id: this.nextId++, code, input, timeoutMs: ms, resolve });
      this.pump();
    });
  }

  private spawn(slot: Slot): Worker {
    const w = new Worker(workerUrl());
    w.on("message", (m: { id: number } & JsResult) => {
      const job = slot.job;
      if (!job || job.id !== m.id) return;
      this.finish(slot, m.ok ? { ok: true, json: m.json } : { ok: false, code: m.code, message: m.message });
    });
    w.on("error", () => this.crash(slot, w));
    w.on("exit", () => this.crash(slot, w));
    slot.worker = w;
    return w;
  }

  /** A thread died: the job it held fails, the next job starts on a new thread. */
  private crash(slot: Slot, w: Worker): void {
    if (slot.worker !== w) return;
    slot.worker = null;
    if (slot.job) this.finish(slot, { ok: false, code: "js_error", message: "Bộ chạy JavaScript gặp lỗi, thử lại." });
  }

  private finish(slot: Slot, r: JsResult): void {
    const job = slot.job;
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    slot.job = null;
    job?.resolve(r);
    this.trim();
    this.pump();
  }

  private pump(): void {
    if (this.closed) return;
    for (const slot of this.slots) {
      if (slot.job) continue;
      const job = this.queue.shift();
      if (!job) return;
      slot.job = job;
      const w = slot.worker ?? this.spawn(slot);
      // The deadline runs from the moment the job starts. The guest stops itself at the time limit; this timer only catches a thread that did not.
      slot.timer = setTimeout(() => {
        const dead = slot.worker;
        slot.worker = null;
        void dead?.terminate();
        this.finish(slot, { ok: false, code: "js_timeout", message: `Hết giờ chạy JavaScript (${job.timeoutMs} ms).` });
      }, job.timeoutMs + 1500);
      w.postMessage({ id: job.id, code: job.code, input: job.input, timeoutMs: job.timeoutMs });
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const s of this.slots) {
      if (s.timer) clearTimeout(s.timer);
      await s.worker?.terminate();
      s.worker = null;
    }
  }
}

let shared: JsPool | null = null;
/** The pool of this process, started at first use. */
export const jsPool = (): JsPool => (shared ??= new JsPool());
export const setJsPoolSize = (n: number): void => jsPool().setSize(n);
export async function closeJsPool(): Promise<void> {
  const p = shared;
  shared = null;
  await p?.close();
}
