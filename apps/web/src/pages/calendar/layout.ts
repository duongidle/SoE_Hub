/** Where timed items sit in a day of the time grid: pure, shared by the Lịch menu and the Lịch view of Workhub. */

export interface Timed { start: string; end: string; all_day: boolean }
/** `left` and `width` are fractions (0 to 1) of the width of the day. Blocks that overlap in time stack like Google Calendar: the later one is drawn over the earlier one, leaving a strip of the earlier one on its left. */
export interface Placed<T> { item: T; start: number; end: number; col: number; cols: number; left: number; width: number }

const dayStartMs = (day: string): number => Date.parse(`${day}T00:00:00+07:00`);
const DAY_MS = 86_400_000;

/** Does the item touch this Vietnam day? */
export const touchesDay = (e: Timed, day: string): boolean => Date.parse(e.start) < dayStartMs(day) + DAY_MS && Date.parse(e.end) > dayStartMs(day);

/** The whole-day items of `day` (the strip at the top of the day). An all-day end is exclusive, as in Google. */
export const allDayOf = <T extends Timed>(items: T[], day: string): T[] => items.filter((e) => e.all_day && touchesDay(e, day));

/** The timed items of `day` as blocks (minutes from midnight), cut at the edges of the day, at least 15 minutes tall; items that overlap in time stack (see `placeBlocks`). */
export function timedBlocks<T extends Timed>(items: T[], day: string): Placed<T>[] {
  const d0 = dayStartMs(day);
  return placeBlocks(items
    .filter((e) => !e.all_day && touchesDay(e, day))
    .map((e) => {
      const start = Math.max(0, Math.round((Date.parse(e.start) - d0) / 60_000));
      const end = Math.min(1440, Math.round((Date.parse(e.end) - d0) / 60_000));
      return { item: e, start, end: Math.max(end, start + 15) };
    }));
}

/** A block that starts at least this long after the block under it only steps in a little and takes almost the whole width. */
export const LATE_MIN = 45;
/** How far (fraction of the day width) a late block steps in. */
export const LATE_STEP = 0.12;
/** The narrowest a block may be (fraction of the day width). */
export const MIN_WIDTH = 0.3;

/**
 * Stacked columns for blocks already in minutes, whatever their kind (tasks and events together). Only blocks that overlap in time share the width; blocks that follow each other
 * are not overlapping. Inside a group of overlapping blocks (a cluster) every block takes a column (the first one free), and the step of a column is 1 / columns. Like Google:
 * - a block is drawn over the blocks that started before it, and starts one step to the right of the ones under it, so a strip of each of them stays on the left;
 * - a block that starts long after the one under it (LATE_MIN) steps in only a little (LATE_STEP) and takes almost all the width;
 * - a block stretches to the right edge when nothing on its right overlaps it, else it ends a little past where the next block starts (and never over the title of an earlier block on its right).
 * Draw the result in the order returned (by start), so the later block is on top.
 */
export function placeBlocks<T>(blocks: { item: T; start: number; end: number }[]): Placed<T>[] {
  const raw: Placed<T>[] = blocks.map((b) => ({ ...b, col: 0, cols: 1, left: 0, width: 1 })).sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster: Placed<T>[] = [];
  let clusterEnd = -1;
  const close = () => {
    const cols = Math.max(1, ...cluster.map((b) => b.col + 1));
    for (const b of cluster) b.cols = cols;
    if (cols > 1) stack(cluster, 1 / cols);
    cluster = [];
  };
  for (const b of raw) {
    if (cluster.length && b.start >= clusterEnd) { close(); clusterEnd = -1; }
    const taken = new Set(cluster.filter((c) => c.end > b.start).map((c) => c.col));
    let col = 0;
    while (taken.has(col)) col++;
    b.col = col;
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, b.end);
  }
  close();
  return raw;
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean => a.start < b.end && b.start < a.end;

function stack<T>(cluster: Placed<T>[], step: number): void {
  const order = new Map(cluster.map((b, i) => [b, i]));
  for (const b of cluster) {
    const under = cluster.filter((j) => j.col < b.col && overlaps(j, b));
    b.left = Math.min(1 - MIN_WIDTH, Math.max(0, ...under.map((j) => j.left + (b.start - j.start >= LATE_MIN ? Math.min(LATE_STEP, step) : step))));
  }
  for (const b of cluster) {
    let right = 1;
    for (const k of cluster) {
      if (k === b || k.col <= b.col || !overlaps(k, b)) continue;
      if (order.get(k)! > order.get(b)!) {
        // k is drawn over b: b may reach a little under it, unless k starts late (then b keeps its width)
        if (k.start - b.start < LATE_MIN) right = Math.min(right, k.left + step * 0.7);
      } else if (b.start - k.start < LATE_MIN) right = Math.min(right, k.left); // k came first, is on its right and b starts soon after it: stay beside it, never cover its title
      // (b starts late over k: it may cover the lower part of k, like any late block)
    }
    b.width = Math.max(Math.min(MIN_WIDTH, 1 - b.left), right - b.left);
  }
}

/** CSS position of a stacked block inside the lane of its day (the lane already leaves the right margin, see `TimeColumn`): 2px of room at the left, none at the right. */
export const spotOf = (p: { left: number; width: number }): { left: string; width: string } => ({ left: `calc(${p.left * 100}% + 2px)`, width: `calc(${p.width * 100}% - 2px)` });
