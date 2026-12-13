import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { TimeRangePicker } from "@/components/ui/time-range-picker";
import type { PickerRange } from "@/lib/datahub/time-ui";

/**
 * The "Thời gian cập nhật" filter of Knowledge and AI Hub (design module8 3.2, 4.1): the shared time picker with 6/9/12 months and a custom range.
 * The value lives in the URL as `""`, `6m`, `9m`, `12m` or `<from>_<to>` (days, YYYY-MM-DD); the server takes it as `updated_within` / `updated_from` / `updated_to`.
 */
const QUICK = ["all", "m6", "m9", "m12"];

export function updatedRange(v: string): PickerRange | undefined {
  const m = /^(6|9|12)m$/.exec(v);
  if (m) return { kind: "last_n_months", n: Number(m[1]) };
  const [from, to] = v.split("_");
  return from || to ? { kind: "between", from: from || undefined, to: to || undefined } : undefined;
}
export function updatedValue(r: PickerRange | undefined): string {
  if (r?.kind === "last_n_months" && [6, 9, 12].includes(r.n)) return `${r.n}m`;
  if (r?.kind === "between") return `${r.from ?? ""}_${r.to ?? ""}`;
  return "";
}
/** The query-string fields of a value. */
export function updatedParams(v: string): Record<string, string> {
  const m = /^(6|9|12)m$/.exec(v);
  if (m) return { updated_within: v };
  const [from, to] = v.split("_");
  if (!from && !to) return {};
  return { updated_within: "custom", ...(from ? { updated_from: from } : {}), ...(to ? { updated_to: to } : {}) };
}

export function UpdatedFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <TimeRangePicker value={updatedRange(value)} onChange={(r) => onChange(updatedValue(r))} quick={QUICK} modes={["range"]} label="Thời gian cập nhật" testid="updated-filter" />;
}

export interface WeekItem { id: string; title: string; sub?: string; meta: string; /** One line under the title (cards only). */ desc?: string }
/** A block above a library list ("Mới trong tuần", "Dùng nhiều"): a short list of links; nothing is drawn when it is empty. */
export function WeekBlock({ title, items, to, testid, single, cards }: { title: string; items: WeekItem[] | undefined; to: "/knowledge/$id" | "/ai-hub/$id"; testid: string; single?: boolean; /** Tidy cards (AI Hub, V1.2-U17): an icon tile, the name, one line of description, a small meta line; no technical slug. */ cards?: ReactNode }): ReactNode {
  if (!items?.length) return null;
  if (cards) {
    return (
      <section aria-label={title} data-testid={testid} className="flex flex-col gap-2">
        <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((x) => (
            <li key={x.id} className="min-w-0" data-testid="week-item">
              <Link to={to} params={{ id: x.id }} search={(s: unknown) => s as never} className="flex h-full min-w-0 items-start gap-3 rounded-xl border border-border-soft bg-card p-4 transition-colors hover:bg-muted/40">
                <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">{cards}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-semibold text-foreground">{x.title}</span>
                  {x.desc && <span className="truncate text-[13px] text-muted-foreground">{x.desc}</span>}
                  <span className="mt-0.5 truncate text-xs tabular-nums text-muted-foreground">{x.meta}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return (
    <section aria-label={title} data-testid={testid} className="flex flex-col gap-2 rounded-card bg-card p-4 shadow-surface">
      <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>
      <ul className={single ? "flex flex-col gap-1" : "grid gap-x-6 gap-y-1 sm:grid-cols-2 xl:grid-cols-3"}>
        {items.map((x) => (
          <li key={x.id} className="min-w-0" data-testid="week-item">
            <Link to={to} params={{ id: x.id }} search={(s: unknown) => s as never} className="flex min-h-9 flex-col justify-center rounded-lg px-2 hover:bg-muted">
              <span className="truncate text-[13px] font-medium text-foreground">{x.title}</span>
              {x.sub && <span className="truncate font-mono text-[11px] text-muted-foreground">{x.sub}</span>}
              <span className="truncate text-xs text-muted-foreground">{x.meta}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
