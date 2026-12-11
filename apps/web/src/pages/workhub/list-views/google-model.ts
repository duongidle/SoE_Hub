// Meetings read from the person's Google Calendar (design module10 8.2): where they sit in a day. Pure, so it is tested without a screen.
import type { GoogleEvent } from "@/lib/google";

export interface GoogleBlock { event: GoogleEvent; start: number; end: number; col: number; cols: number }

const dayStartMs = (day: string): number => Date.parse(`${day}T00:00:00+07:00`);
const DAY_MS = 86_400_000;

/** Does the meeting touch this Vietnam day? */
const touches = (e: GoogleEvent, day: string): boolean => Date.parse(e.start) < dayStartMs(day) + DAY_MS && Date.parse(e.end) > dayStartMs(day);

/** The whole-day meetings of `day` (the strip at the top of the day). */
export const googleAllDay = (events: GoogleEvent[], day: string): GoogleEvent[] => events.filter((e) => e.all_day && touches(e, day));

/** The timed meetings of `day` as blocks of the time grid, cut at the edges of the day; the overlapping ones share the width of their lane. */
export function googleDayBlocks(events: GoogleEvent[], day: string): GoogleBlock[] {
  const d0 = dayStartMs(day);
  const raw: GoogleBlock[] = events
    .filter((e) => !e.all_day && touches(e, day))
    .map((e) => {
      const start = Math.max(0, Math.round((Date.parse(e.start) - d0) / 60_000));
      const end = Math.min(1440, Math.round((Date.parse(e.end) - d0) / 60_000));
      return { event: e, start, end: Math.max(end, start + 15), col: 0, cols: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster: GoogleBlock[] = [];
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
