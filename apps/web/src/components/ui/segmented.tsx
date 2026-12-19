import { Link } from "@tanstack/react-router";
import * as React from "react";
import type { ComponentType, ReactNode } from "react";
import { FilterStripContext } from "@/components/ui/filter-bar";
import { cn } from "@/lib/utils";

/** Base style (V1-U22): inside a FilterCard strip the items stand loose, the chosen one a pale tint, a count a small pill badge. */
const BADGE_ON: Record<string, string> = { accent: "bg-primary/15 text-primary", info: "bg-info/15 text-info", ok: "bg-ok/15 text-ok", warn: "bg-warn/15 text-warn", bad: "bg-bad/15 text-bad", muted: "bg-foreground/10 text-foreground" };

export type SegmentedTone = "accent" | "info" | "ok" | "warn" | "bad" | "muted";

const TONE_ON: Record<SegmentedTone, string> = {
  accent: "bg-primary-soft text-primary",
  info: "bg-info-bg text-info",
  ok: "bg-ok-bg text-ok",
  warn: "bg-warn-bg text-warn",
  bad: "bg-bad-bg text-bad",
  muted: "bg-muted text-foreground",
};

export interface SegmentedItem<T extends string> {
  value: T;
  label?: ReactNode;
  icon?: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  count?: number | string;
  testid?: string;
  /** Accessible name when the label is an icon only or hidden on a narrow screen. */
  ariaLabel?: string;
  title?: string;
  disabled?: boolean;
  /** Classes for the label text (to hide it on a narrow screen, for example). */
  labelClassName?: string;
  /** Classes for the icon (to show it only on a wide screen, for example). */
  iconClassName?: string;
  /** A link item: the page is the value (navigation, not a choice). */
  /** Color of this item when it is the chosen one (only used with a tone). Default: the group tone. */
  tone?: SegmentedTone;
  link?: { to: string; params?: Record<string, string>; search?: Record<string, unknown> };
}

/**
 * The one segmented control of the app (pill buttons in a muted track; the open one is a white card with primary text).
 * role: "radio" picks a value (radiogroup), "tab" switches a view or step (tablist), "pressed" is a group of toggle buttons,
 * "nav" is a group of links (the open one has aria-current).
 */
export function Segmented<T extends string>({ items, value, onChange, role = "radio", label, tone = "neutral", fill, itemTabIndex, className, testid }: {
  items: SegmentedItem<T>[];
  value: T | null;
  onChange?: (v: T) => void;
  role?: "radio" | "tab" | "pressed" | "nav";
  label: string;
  /** "accent": the chosen pill is tinted (its own item tone, else the accent color) instead of white. */
  tone?: "neutral" | "accent";
  /** Items share the full width equally. */
  fill?: boolean;
  /** Set to -1 to keep the pills out of the Tab order (a host that drives the keyboard itself, like the palette). */
  itemTabIndex?: number;
  className?: string;
  testid?: string;
}) {
  const base = React.useContext(FilterStripContext);
  const groupRole = role === "radio" ? "radiogroup" : role === "tab" ? "tablist" : "group";
  return (
    <div role={groupRole} aria-label={label} data-testid={testid} className={cn("no-scrollbar max-w-full items-center overflow-x-auto overflow-y-hidden", base ? "gap-1 shrink-0" : "gap-0.5 rounded-[10px] bg-track p-[3px]", fill ? "flex w-full" : "inline-flex w-fit", className)}>
      {items.map((it) => {
        const on = value === it.value;
        const itemTone = it.tone ?? (tone === "accent" || base ? "accent" : undefined);
        const cls = cn(
          "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap transition-colors duration-[130ms] disabled:cursor-not-allowed disabled:opacity-50",
          "min-h-11 px-[11px] text-xs sm:min-h-7",
          base ? "rounded-lg" : "rounded-[7px]",
          fill && "flex-1",
          on ? cn("font-medium", !base && "shadow-[0_1px_2px_rgba(30,27,58,0.1)]", itemTone ? TONE_ON[itemTone] : "bg-card text-foreground") : base ? "text-muted-foreground hover:bg-muted hover:text-foreground" : "text-muted-foreground hover:text-foreground",
        );
        const iconSize = 14;
        const inner = (
          <>
            {it.icon && <it.icon size={iconSize} aria-hidden className={cn("shrink-0", it.iconClassName)} />}
            {it.label != null && <span className={it.labelClassName}>{it.label}</span>}
            {it.count != null && (base ? <span className={cn("rounded-full px-1.5 text-xs font-normal tabular-nums", on ? BADGE_ON[itemTone ?? "accent"] : "bg-muted text-muted-foreground")}>{it.count}</span> : <span className="text-[11px] font-normal tabular-nums text-faint">{it.count}</span>)}
          </>
        );
        if (it.link) {
          const L = Link as unknown as ComponentType<Record<string, unknown>>;
          return <L key={it.value} {...it.link} aria-current={on ? "page" : undefined} aria-label={it.ariaLabel} title={it.title} data-testid={it.testid} className={cls}>{inner}</L>;
        }
        return (
          <button key={it.value} type="button" disabled={it.disabled} aria-label={it.ariaLabel} title={it.title} data-testid={it.testid} tabIndex={itemTabIndex} onClick={() => onChange?.(it.value)} className={cls}
            {...(role === "radio" ? { role: "radio", "aria-checked": on } : role === "tab" ? { role: "tab", "aria-selected": on } : { "aria-pressed": on })}>
            {inner}
          </button>
        );
      })}
    </div>
  );
}
