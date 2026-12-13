import type { ComponentType } from "react";
import type { ActionOp } from "@/components/ui/action-icons";

/** One action of a page for the top bar. The bar shows at most one Chính and two Phụ; the rest, and every danger or "menu" action, go to the "..." menu. */
export interface PageAction {
  key: string;
  label: string;
  icon?: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
  onClick?: () => void;
  /** A link action (route path). */
  to?: string;
  priority: "primary" | "secondary" | "menu";
  /** Delete, trash, duplicate-type actions that must not sit on the bar: always in the menu. */
  danger?: boolean;
  disabled?: boolean;
  /** Shown beside a disabled action (module 12 V1: a locked button always says why). */
  disabledReason?: string;
  loading?: boolean;
  testid?: string;
  /** Operation key of the shared icon table (`components/ui/action-icons.ts`): gives the icon when `icon` is not set. */
  op?: ActionOp;
  /** A link to another page of the same module: the one secondary button that keeps its text. */
  nav?: boolean;
}

export const MAX_SECONDARY = 2;

/** Decides what stays on the bar and what moves into the menu (pure; order of the list is kept). */
export function splitActions(list: readonly PageAction[], maxSecondary = MAX_SECONDARY): { primary: PageAction | null; secondary: PageAction[]; menu: PageAction[] } {
  let primary: PageAction | null = null;
  const secondary: PageAction[] = [];
  const menu: PageAction[] = [];
  for (const a of list) {
    if (a.danger || a.priority === "menu") menu.push(a);
    else if (a.priority === "primary" && !primary) primary = a;
    else if (secondary.length < maxSecondary) secondary.push(a);
    else menu.push(a);
  }
  return { primary, secondary, menu };
}
