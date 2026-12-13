import { CircleCheck, CircleX, Clock, Loader, MinusCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDatahubTables } from "./api";

const EVENT: Record<string, string> = {
  "row.created": "Có dòng mới",
  "row.updated": "Có dòng được sửa",
  "row.changed": "Có dòng thay đổi",
  "row.deleted": "Có dòng bị xoá",
  schedule: "Chạy theo lịch",
  manual: "Chạy tay",
  webhook: "Hệ thống ngoài gọi vào",
  date_offset: "Đến mốc theo ngày",
  "deal.status_changed": "Deal đổi trạng thái",
};

/** What started a run, in words ("Có dòng mới ở Danh sách khách"); a kind this list does not know is shown as a plain sentence, never as the code. */
export function useEventText(): (trigger: unknown) => string {
  const tables = useDatahubTables();
  return (t) => {
    const o = t && typeof t === "object" ? (t as { kind?: unknown; table_id?: unknown }) : {};
    const kind = typeof o.kind === "string" ? o.kind : "";
    const base = EVENT[kind] ?? "Lượt chạy tự động";
    const tid = typeof o.table_id === "string" ? o.table_id : null;
    if (!tid) return base;
    const name = tables.data?.find((x) => x.id === tid)?.name;
    return `${base} ở ${name ?? "…"}`;
  };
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
