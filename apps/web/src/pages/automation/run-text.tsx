import { CircleCheck, CircleX, Clock, Loader, MinusCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RunOut } from "./api";

/** What started a run, as the server wrote it ("Dòng ACME được thêm"), with the name in bold. */
export function EventText({ run }: { run: Pick<RunOut, "event_text" | "event_subject"> }) {
  const { event_text: text, event_subject: s } = run;
  const at = s ? text.indexOf(s) : -1;
  if (!s || at < 0) return <>{text}</>;
  return <>{text.slice(0, at)}<b className="font-medium text-foreground">{s}</b>{text.slice(at + s.length)}</>;
}

const RUN_ICON = { succeeded: [CircleCheck, "text-ok"], failed: [CircleX, "text-bad"], waiting: [Clock, "text-warn"], running: [Loader, "text-info"], queued: [Clock, "text-faint"], skipped: [MinusCircle, "text-faint"], cancelled: [MinusCircle, "text-faint"] } as const;

/** The state of a run as an icon (the word is in the tooltip and for the screen reader). */
export function RunStatusIcon({ status, label, size = 18 }: { status: string; label: string; size?: number }) {
  const [Icon, tone] = RUN_ICON[status as keyof typeof RUN_ICON] ?? RUN_ICON.skipped;
  return <span role="img" aria-label={label} title={label} className={cn("inline-flex shrink-0", tone)}><Icon size={size} aria-hidden /></span>;
}

/** 2 giây, 1 phút 5 giây: how long a run took. */
export function durationText(from: string | null, to: string | null): string {
  if (!from || !to) return "—";
  const s = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000));
  if (s < 1) return "dưới 1 giây";
  if (s < 60) return `${s} giây`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} phút${s % 60 ? ` ${s % 60} giây` : ""}`;
  return `${Math.floor(m / 60)} giờ ${m % 60} phút`;
}
