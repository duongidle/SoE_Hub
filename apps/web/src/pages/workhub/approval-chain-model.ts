/**
 * The approval chain of a list (design 3.9 "Chuỗi duyệt cấu hình sẵn theo list"): the default approver, then `next_approver_ids` in order. These helpers only build
 * the array the settings send; the server checks it (at most 5 people with the default approver, no duplicate, not the default approver) and decides who approves.
 */
export const MAX_CHAIN = 5;

/** Moves the person at `i` one place up (-1) or down (+1); out of range leaves the array as it is. */
export function chainMove(ids: readonly string[], i: number, dir: -1 | 1): string[] {
  const j = i + dir;
  if (i < 0 || i >= ids.length || j < 0 || j >= ids.length) return [...ids];
  const out = [...ids];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** Takes the person at `i` out of the chain. */
export function chainRemove(ids: readonly string[], i: number): string[] {
  return ids.filter((_, k) => k !== i);
}

/** Puts `id` in place of the person at `i`; a person already elsewhere in the chain leaves that place (one place per person). */
export function chainReplace(ids: readonly string[], i: number, id: string): string[] {
  if (i < 0 || i >= ids.length) return [...ids];
  return ids.map((x, k) => (k === i ? id : x)).filter((x, k) => k === i || x !== id);
}

/** Adds `id` at the end, when there is room and the person is not the default approver or already in the chain. */
export function chainAdd(ids: readonly string[], id: string, defaultId: string | null): string[] {
  if (!canAddApprover(defaultId, ids) || id === defaultId || ids.includes(id)) return [...ids];
  return [...ids, id];
}

/** "Thêm người duyệt" shows only once there is a default approver and the chain has fewer than five people. */
export function canAddApprover(defaultId: string | null, ids: readonly string[]): boolean {
  return !!defaultId && 1 + ids.length < MAX_CHAIN;
}
