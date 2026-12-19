import type { QueryClient } from "@tanstack/react-query";
import { createKeyThrottle, type KeyThrottle } from "./live-throttle";

const byClient = new WeakMap<QueryClient, KeyThrottle>();
/** Bộ gộp làm tươi của một QueryClient, dùng chung cho tín hiệu SSE và việc làm tươi sau thay đổi của chính mình. */
export function liveThrottle(qc: QueryClient): KeyThrottle {
  let t = byClient.get(qc);
  if (!t) byClient.set(qc, (t = createKeyThrottle(1000)));
  return t;
}
