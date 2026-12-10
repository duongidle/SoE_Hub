import type { Node } from "./markdown";

/** Ids of the `commentAnchor` marks in a saved document (design 6; the server computes the state of a comment with the same walk in `comment-anchors.ts`). */
export function anchorIds(doc: Node | null | undefined): Set<string> {
  const out = new Set<string>();
  const walk = (n: Node) => {
    for (const m of n.marks ?? []) if (m.type === "commentAnchor" && typeof m.attrs?.id === "string") out.add(m.attrs.id);
    n.content?.forEach(walk);
  };
  if (doc) walk(doc);
  return out;
}

export const ANCHOR_STATE_LABEL: Record<string, string> = { ok: "", changed: "Đoạn gốc đã đổi", removed: "Đoạn đã bị xoá" };

/** A new id for an anchor: 8-64 characters of [A-Za-z0-9_-] (the server's rule). */
export const newAnchorId = (): string => (globalThis.crypto?.randomUUID?.() ?? `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);

export type DiffLine = { kind: "same" | "add" | "del"; text: string };

/** Line diff of two texts (longest common subsequence) for "so với bản hiện tại" in the version history. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ kind: "same", text: a[i]! }); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) out.push({ kind: "del", text: a[i++]! });
    else out.push({ kind: "add", text: b[j++]! });
  }
  while (i < n) out.push({ kind: "del", text: a[i++]! });
  while (j < m) out.push({ kind: "add", text: b[j++]! });
  return out;
}
