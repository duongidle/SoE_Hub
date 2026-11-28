import { Link } from "@tanstack/react-router";
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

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
  link?: { to: string; params?: Record<string, string>; search?: Record<string, unknown> };
}

/**
 * The one segmented control of the app (pill buttons in a muted track; the open one is a white card with primary text).
 * role: "radio" picks a value (radiogroup), "tab" switches a view or step (tablist), "pressed" is a group of toggle buttons,
 * "nav" is a group of links (the open one has aria-current).
 */
export function Segmented<T extends string>({ items, value, onChange, role = "radio", label, size = "md", fill, className, testid }: {
  items: SegmentedItem<T>[];
  value: T | null;
  onChange?: (v: T) => void;
  role?: "radio" | "tab" | "pressed" | "nav";
  label: string;
  size?: "sm" | "md";
  /** Items share the full width equally. */
  fill?: boolean;
  className?: string;
  testid?: string;
}) {
  const groupRole = role === "radio" ? "radiogroup" : role === "tab" ? "tablist" : "group";
  return (
    <div role={groupRole} aria-label={label} data-testid={testid} className={cn("items-center overflow-x-auto rounded-[11px] border border-border bg-muted p-1 max-w-full", size === "sm" && "rounded-[9px] p-0.5", fill ? "flex w-full" : "inline-flex", className)}>
      {items.map((it) => {
        const on = value === it.value;
        const cls = cn(
          "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap border transition-colors duration-[130ms] disabled:cursor-not-allowed disabled:opacity-50",
          size === "sm" ? "min-h-10 rounded-[7px] px-2.5 text-xs sm:min-h-[22px]" : "min-h-11 rounded-[8px] px-3 py-1 text-[13px] sm:min-h-7",
          fill && "flex-1",
          on ? "border-border-soft bg-card font-semibold text-primary shadow-[0_1px_2px_rgba(30,27,58,0.07)]" : "border-transparent font-medium text-muted-foreground hover:text-foreground",
        );
        const iconSize = 14;
        const inner = (
          <>
            {it.icon && <it.icon size={iconSize} aria-hidden className={cn("shrink-0", it.iconClassName)} />}
            {it.label != null && <span className={it.labelClassName}>{it.label}</span>}
            {it.count != null && <span className="rounded-full bg-primary-soft px-1.5 text-[11px] font-medium tabular-nums text-primary">{it.count}</span>}
          </>
        );
        if (it.link) {
          const L = Link as unknown as ComponentType<Record<string, unknown>>;
          return <L key={it.value} {...it.link} aria-current={on ? "page" : undefined} aria-label={it.ariaLabel} title={it.title} data-testid={it.testid} className={cls}>{inner}</L>;
        }
        return (
          <button key={it.value} type="button" disabled={it.disabled} aria-label={it.ariaLabel} title={it.title} data-testid={it.testid} onClick={() => onChange?.(it.value)} className={cls}
            {...(role === "radio" ? { role: "radio", "aria-checked": on } : role === "tab" ? { role: "tab", "aria-selected": on } : { "aria-pressed": on })}>
            {inner}
          </button>
        );
      })}
    </div>
  );
}
