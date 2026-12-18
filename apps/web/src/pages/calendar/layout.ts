/** Where timed items sit in a day of the time grid: pure, shared by the Lịch menu and the Lịch view of Workhub. */

export interface Timed { start: string; end: string; all_day: boolean }
export interface Placed<T> { item: T; start: number; end: number; col: number; cols: number }

const dayStartMs = (day: string): number => Date.parse(`${day}T00:00:00+07:00`);
const DAY_MS = 86_400_000;

/** Does the item touch this Vietnam day? */
export const touchesDay = (e: Timed, day: string): boolean => Date.parse(e.start) < dayStartMs(day) + DAY_MS && Date.parse(e.end) > dayStartMs(day);

/** The whole-day items of `day` (the strip at the top of the day). An all-day end is exclusive, as in Google. */
export const allDayOf = <T extends Timed>(items: T[], day: string): T[] => items.filter((e) => e.all_day && touchesDay(e, day));

/** The timed items of `day` as blocks (minutes from midnight), cut at the edges of the day, at least 15 minutes tall; items that overlap in time go side by side. */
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

/** Side-by-side columns for blocks already in minutes, whatever their kind (tasks and events together): only blocks that overlap in time share the width. */
export function placeBlocks<T>(blocks: { item: T; start: number; end: number }[]): Placed<T>[] {
  const raw: Placed<T>[] = blocks.map((b) => ({ ...b, col: 0, cols: 1 })).sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster: Placed<T>[] = [];
  let clusterEnd = -1;
  const close = () => { const cols = Math.max(1, ...cluster.map((b) => b.col + 1)); for (const b of cluster) b.cols = cols; cluster = []; };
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
