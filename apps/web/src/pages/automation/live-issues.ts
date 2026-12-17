import type { Flow } from "@soe/shared";

interface Issue { node_id?: string | null; path: string }

/**
 * The server checks the draft it saved, a moment after the edit. Until the new check arrives, a complaint about one plain field ("Chưa chọn lặp theo") must not stay
 * once that field has a different value than when it was checked: such an issue is dropped when the value of its field changed since `checked`.
 * (Nested paths, such as the rules of a condition, are judged by their own card: `ruleProblem`.)
 */
export function liveIssues<I extends Issue>(issues: I[], checked: Flow, now: Flow): I[] {
  const was = new Map(checked.nodes.map((n) => [n.id, n.config as Record<string, unknown> | undefined]));
  const cur = new Map(now.nodes.map((n) => [n.id, n.config as Record<string, unknown> | undefined]));
  return issues.filter((i) => {
    if (!i.node_id || !i.path || i.path.includes(".")) return true;
    if (!was.has(i.node_id) || !cur.has(i.node_id)) return true;
    return JSON.stringify(was.get(i.node_id)?.[i.path]) === JSON.stringify(cur.get(i.node_id)?.[i.path]);
  });
}
