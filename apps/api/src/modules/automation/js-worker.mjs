// The worker thread of the JavaScript node (design module13 6.5). Plain .mjs so it runs the same under tsx, vitest and the tsup bundle (own entry: dist/js-worker.js).
// One job at a time: a fresh QuickJS runtime (WebAssembly, no fetch, no timers, no require, no process) with a memory limit and a deadline, the input as JSON.
import { parentPort } from "node:worker_threads";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import variant from "@jitl/quickjs-singlefile-mjs-release-sync";

const MEMORY_BYTES = 32 * 1024 * 1024;
const MAX_STACK_BYTES = 512 * 1024;
const MAX_OUTPUT_CHARS = 256 * 1024;

let moduleReady = null;
const quickjs = () => (moduleReady ??= newQuickJSWASMModuleFromVariant(variant));

async function run({ code, input, timeoutMs }) {
  const qjs = await quickjs();
  const runtime = qjs.newRuntime();
  runtime.setMemoryLimit(MEMORY_BYTES);
  runtime.setMaxStackSize(MAX_STACK_BYTES);
  const deadline = Date.now() + timeoutMs;
  let timedOut = false;
  runtime.setInterruptHandler(() => {
    if (Date.now() > deadline) {
      timedOut = true;
      return true;
    }
    return false;
  });
  const vm = runtime.newContext();
  try {
    // The user code is the body of a function that gets `input` and returns a JSON value.
    const source =
      "(() => { const __r = (function (input) {\n" + code + "\n})(JSON.parse(" + JSON.stringify(JSON.stringify(input)) + "));" +
      " const __s = JSON.stringify(__r === undefined ? null : __r);" +
      " if (__s === undefined) throw new TypeError('Kết quả không chuyển được sang JSON.');" +
      " if (__s.length > " + MAX_OUTPUT_CHARS + ") throw new RangeError('__OUTPUT_TOO_LARGE__');" +
      " return __s; })()";
    const res = vm.evalCode(source, "automation.js");
    if (res.error) {
      const err = vm.dump(res.error);
      res.error.dispose();
      if (timedOut) return { ok: false, code: "js_timeout", message: "Hết giờ chạy JavaScript (" + timeoutMs + " ms)." };
      const text = err && typeof err === "object" ? String(err.message ?? err.name ?? "Lỗi") : String(err);
      if (text.includes("__OUTPUT_TOO_LARGE__")) return { ok: false, code: "js_output_too_large", message: "Kết quả JavaScript quá lớn (tối đa 256 KB)." };
      if (/out of memory/i.test(text)) return { ok: false, code: "js_memory", message: "JavaScript dùng quá bộ nhớ (tối đa 32 MB)." };
      const name = err && typeof err === "object" && err.name ? String(err.name) : "Error";
      return { ok: false, code: "js_error", message: name === "Error" ? text : name + ": " + text };
    }
    const out = vm.dump(res.value);
    res.value.dispose();
    return { ok: true, json: typeof out === "string" ? out : "null" };
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

parentPort.on("message", async (job) => {
  let result;
  try {
    result = await run(job);
  } catch (e) {
    result = { ok: false, code: "js_error", message: String(e && e.message ? e.message : e) };
  }
  parentPort.postMessage({ id: job.id, ...result });
});
