import { z } from "zod";

/** Constants and field schemas of tasks that other files read when they load. A leaf file (imports nothing of Workhub) so the import cycle tasks > comments > rows > tasks cannot leave them undefined. */
export const OPEN_STATUSES = ["todo", "doing", "review"] as const;
export const STATUSES = ["todo", "doing", "review", "done", "wont_do", "cancelled"] as const;
export const PRIORITIES = ["high", "medium", "low"] as const;
export const KINDS = ["task", "meeting"] as const;
export const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày dạng YYYY-MM-DD.");
export const TimeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ dạng HH:MM.");
export const IsoTime = z.iso.datetime({ offset: true });
export const Priority = z.enum(PRIORITIES);

/** A list has at most this many approvers in its configured chain: the default approver (#1) and up to 4 next approvers (design 3.9). Here (a leaf) because list schemas read it at load time. */
export const MAX_LIST_APPROVERS = 5;
