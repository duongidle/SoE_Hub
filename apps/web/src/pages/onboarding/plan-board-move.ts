import type { Stage } from "./common";

let seq = 0;
export const newKey = () => `k${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Moves a task card inside one stage (to another week or another place in the same week). `toIndex` is the place in the target week as it is before the move, like dnd-kit's arrayMove. */
export function moveItem(stages: Stage[], key: string, si: number, toWi: number, toIndex: number): Stage[] {
  const stage = stages[si];
  if (!stage) return stages;
  let from: { wi: number; ii: number } | null = null;
  stage.weeks.forEach((w, wi) => w.items.forEach((it, ii) => { if (it._k === key) from = { wi, ii }; }));
  if (!from || !stage.weeks[toWi]) return stages;
  const { wi: fw, ii: fi } = from as { wi: number; ii: number };
  const item = stage.weeks[fw]!.items[fi]!;
  const weeks = stage.weeks.map((w) => ({ ...w, items: [...w.items] }));
  weeks[fw]!.items.splice(fi, 1);
  weeks[toWi]!.items.splice(Math.min(toIndex, weeks[toWi]!.items.length), 0, item);
  return stages.map((s, i) => (i === si ? { ...s, weeks } : s));
}

