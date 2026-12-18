// Meetings read from the person's Google Calendar (design module10 8.2): where they sit in a day. The layout is the shared one of the Lịch (pages/calendar/layout.ts).
import type { GoogleEvent } from "@/lib/google";
import { allDayOf, timedBlocks } from "../../calendar/layout";

export interface GoogleBlock { event: GoogleEvent; start: number; end: number; col: number; cols: number }

/** The whole-day meetings of `day` (the strip at the top of the day). */
export const googleAllDay = (events: GoogleEvent[], day: string): GoogleEvent[] => allDayOf(events, day);

/** The timed meetings of `day` as blocks of the time grid, cut at the edges of the day; the overlapping ones share the width of their lane. */
export const googleDayBlocks = (events: GoogleEvent[], day: string): GoogleBlock[] => timedBlocks(events, day).map((b) => ({ event: b.item, start: b.start, end: b.end, col: b.col, cols: b.cols }));
