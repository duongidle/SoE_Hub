import { Ellipsis } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Fragment, type ComponentType, type ReactNode } from "react";
import { Button } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { cn } from "@/lib/utils";

/** Building blocks of the v1 interface (module 12 V1). Calm: one surface, thin lines, accent colour only where it matters. */

export type Tone = "ok" | "warn" | "bad" | "muted" | "primary";
const DOT: Record<Tone, string> = { ok: "bg-ok-dot", warn: "bg-warn-dot", bad: "bg-bad", muted: "bg-faint", primary: "bg-primary" };

/** State in a read-only list: a dot and plain text (chips are only for labels). */
export function StatusDot({ tone = "muted", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-[13px]", className)}>
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[tone])} />
      {children}
    </span>
  );
}

export interface StatItem {
  label: string;
  value: ReactNode;
  /** A line under the number (12px). */
  sub?: ReactNode;
  onClick?: () => void;
  testid?: string;
}

/** The row of figures at the top of a page: ONE surface split by thin lines (not separate cards), no coloured icons. */
export function StatStrip({ items, label, className, testid }: { items: StatItem[]; label?: string; className?: string; testid?: string }) {
  return (
    <section aria-label={label} data-testid={testid} className={cn("grid grid-cols-2 overflow-hidden rounded-card bg-card shadow-surface lg:flex", className)}>
      {items.map((s, i) => {
        const body = (
          <>
            <span className="text-xs text-muted-foreground">{s.label}</span>
            <span className="num text-[26px] font-semibold leading-none tracking-[-0.5px] tabular-nums text-foreground">{s.value}</span>
            {s.sub != null && <span className="text-xs text-muted-foreground">{s.sub}</span>}
          </>
        );
        const cls = cn("flex min-w-0 flex-1 flex-col gap-1.5 px-5 py-4 text-left", i > 0 && "max-lg:border-l-0", i % 2 === 1 && "max-lg:border-l max-lg:border-border-soft", i >= 2 && "max-lg:border-t max-lg:border-border-soft");
        return (
          <Fragment key={s.label}>
            {i > 0 && <span aria-hidden className="my-3.5 hidden w-px bg-border-soft lg:block" />}
            {s.onClick ? (
              <button type="button" onClick={s.onClick} data-testid={s.testid} className={cn(cls, "transition-colors hover:bg-muted/60")}>{body}</button>
            ) : (
              <div data-testid={s.testid} className={cls}>{body}</div>
            )}
          </Fragment>
        );
      })}
    </section>
  );
}

/** Block title: 15/600 plus a grey count. Replaces the small upper-case labels with a coloured bar. */
export function SectionTitle({ children, count, right, as: Tag = "h2" }: { children: ReactNode; count?: number | string; right?: ReactNode; as?: "h2" | "h3" }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Tag className="flex items-baseline gap-2 text-[15px] font-semibold text-foreground">
        {children}
        {count != null && <span className="num text-[13px] font-normal text-muted-foreground">{count}</span>}
      </Tag>
      {right}
    </div>
  );
}

/** The one library card (Datahub, Form, Knowledge, AI Hub): icon 32, title 14/600 on at most two lines, meta 12, footer with a status chip and a figure. */
export function LibraryCard({ icon: Icon, title, meta, status, figure, to, params, onClick, menu, testid, className }: {
  icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  title: string;
  meta?: ReactNode;
  /** The status chip (a Badge) in the footer. */
  status?: ReactNode;
  /** The figure at the right of the footer. */
  figure?: ReactNode;
  to?: string;
  params?: Record<string, string>;
  onClick?: () => void;
  /** A "..." menu at the top right (shown on hover and focus). */
  menu?: ReactNode;
  testid?: string;
  className?: string;
}) {
  const inner = (
    <>
      <span aria-hidden className="inline-flex size-8 items-center justify-center rounded-[9px] bg-muted text-muted-foreground"><Icon size={18} aria-hidden /></span>
      <span className="line-clamp-2 text-sm font-semibold leading-5 text-foreground">{title}</span>
      {meta != null && <span className="truncate text-xs text-muted-foreground">{meta}</span>}
      {(status || figure != null) && (
        <span className="mt-auto flex items-center justify-between gap-2 pt-2 text-xs text-muted-foreground">
          <span>{status}</span>
          {figure != null && <span className="num tabular-nums">{figure}</span>}
        </span>
      )}
    </>
  );
  const cls = "flex h-full min-h-[132px] w-full flex-col items-start gap-1.5 rounded-card bg-card p-4 text-left shadow-surface transition-colors hover:shadow-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary";
  return (
    <div className={cn("group relative", className)} data-testid={testid}>
      {to ? <Link to={to} params={params} className={cls}>{inner}</Link> : <button type="button" onClick={onClick} className={cls}>{inner}</button>}
      {menu && <div className="absolute right-2 top-2 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">{menu}</div>}
    </div>
  );
}

export interface RowMenuItem { key: string; label: string; onClick: () => void; danger?: boolean; disabled?: boolean }

/** A "..." button with a menu: where every secondary or destructive action of a row goes. */
export function RowMenu({ items, label = "Thêm thao tác" }: { items: RowMenuItem[]; label?: string }) {
  if (items.length === 0) return null;
  return (
    <Menu trigger={<Button variant="ghost" className="!px-2" aria-label={label}><Ellipsis size={16} aria-hidden /></Button>}>
      {items.map((m) => <MenuItem key={m.key} danger={m.danger} disabled={m.disabled} onSelect={m.onClick}>{m.label}</MenuItem>)}
    </Menu>
  );
}

/** A list line with actions: at most ONE visible secondary button, the rest in the "..." menu. */
export function ListRow({ lead, title, meta, trailing, action, menu, onClick, testid, className }: {
  lead?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  action?: { label: string; onClick: () => void; disabled?: boolean; disabledReason?: string };
  menu?: RowMenuItem[];
  onClick?: () => void;
  testid?: string;
  className?: string;
}) {
  return (
    <div data-testid={testid} className={cn("flex min-h-12 items-center gap-3 border-b border-border-soft px-4 py-2 last:border-b-0 hover:bg-muted/40", className)}>
      {lead}
      <div className="min-w-0 flex-1">
        {onClick ? <button type="button" onClick={onClick} className="block max-w-full truncate text-left text-[13px] font-medium text-foreground hover:underline">{title}</button> : <div className="truncate text-[13px] font-medium text-foreground">{title}</div>}
        {meta != null && <div className="truncate text-xs text-muted-foreground">{meta}</div>}
      </div>
      {trailing}
      {action && <Button variant="secondary" disabled={action.disabled} disabledReason={action.disabledReason} onClick={action.onClick}>{action.label}</Button>}
      {menu && <RowMenu items={menu} />}
    </div>
  );
}

/** Tabs of a page body: plain text with a line under the open one (the page tabs of a list, of Nhân viên của tôi). */
export function UnderlineTabs<T extends string>({ items, value, onChange, label, className, variant = "line" }: { variant?: "line" | "pill"; items: { value: T; label: ReactNode; count?: number | string; testid?: string }[]; value: T; onChange: (v: T) => void; label: string; className?: string }) {
  if (variant === "pill") {
    // Base style (V1-U18): loose text items, the open one a pale tint with the accent text, the count a small pill badge.
    return (
      <div role="tablist" aria-label={label} className={cn("no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto overflow-y-hidden", className)}>
        {items.map((it) => {
          const on = it.value === value;
          return (
            <button key={it.value} type="button" role="tab" aria-selected={on} data-testid={it.testid} onClick={() => onChange(it.value)}
              className={cn("inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] transition-colors", on ? "bg-primary-soft font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
              {it.label}{it.count != null && <span className={cn("rounded-full px-1.5 text-xs font-normal tabular-nums", on ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>{it.count}</span>}
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <div role="tablist" aria-label={label} className={cn("no-scrollbar flex shrink-0 items-center gap-[22px] overflow-x-auto overflow-y-hidden border-b border-border-soft", className)}>
      {items.map((it) => {
        const on = it.value === value;
        return (
          <button key={it.value} type="button" role="tab" aria-selected={on} data-testid={it.testid} onClick={() => onChange(it.value)}
            className={cn("-mb-px inline-flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 text-[13px] transition-colors sm:min-h-9", on ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
            {it.label}{it.count != null && <span className="text-[11px] tabular-nums text-faint">{it.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
