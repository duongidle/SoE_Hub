import type { ComponentType, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { buttonClass } from "@/components/ui/form";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { ACTION_OPS, type ActionOp } from "./action-icons";

type Icon = ComponentType<{ size?: number; "aria-hidden"?: boolean }>;

/** The one look of a secondary top bar button: ghost, icon only, 32x32, no border (V1.2-U4). */
export const topActionClass = "relative inline-grid size-8 min-h-8 min-w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors duration-[130ms] hover:bg-primary-soft hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50";

interface TopActionProps {
  /** The operation: icon and default name come from the shared table. */
  op?: ActionOp;
  /** Name of the action (title and aria-label); defaults to the operation's name. */
  label?: string;
  /** Only for an operation the table does not know. */
  icon?: Icon;
  onClick?: () => void;
  /** A link action (route path). */
  to?: string;
  disabled?: boolean;
  /** Tooltip text when it differs from the name (for example why the action is locked). */
  hint?: string;
  loading?: boolean;
  pressed?: boolean;
  /** A small count on the corner. */
  badge?: ReactNode;
  testid?: string;
}

/** Secondary action of a page: a ghost icon-only button with title and aria-label. */
export function TopAction({ op, label, icon, onClick, to, disabled, hint, loading, pressed, badge, testid }: TopActionProps) {
  const def = op ? ACTION_OPS[op] : null;
  const name = label ?? def?.label ?? "";
  const Ico = icon ?? def?.icon;
  const body = <>{loading ? <Loader2 size={16} aria-hidden className="animate-spin" /> : Ico ? <Ico size={16} aria-hidden /> : null}{badge}</>;
  const cls = cn(topActionClass, pressed && "bg-muted text-foreground");
  return (
    <Tip label={hint ?? name}>
      {to && !disabled ? (
        <Link to={to} className={cls} aria-label={name} data-testid={testid}>{body}</Link>
      ) : (
        <button type="button" className={cls} aria-label={name} aria-pressed={pressed} disabled={disabled || loading} onClick={onClick} data-testid={testid}>{body}</button>
      )}
    </Tip>
  );
}

/** Link to another page of the same module (Thanh toán và com, Chốt kỳ, Mẫu, Duyệt bài...): ghost with icon and text, no border. The only secondary button that keeps its text. */
export function TopNavLink({ to, icon: Ico, children, testid, search }: { to: string; icon?: Icon; children: ReactNode; testid?: string; search?: Record<string, unknown> }) {
  return (
    <Link to={to} search={search as never} className={buttonClass({ variant: "ghost" })} data-testid={testid}>
      {Ico && <Ico size={14} aria-hidden />}{children}
    </Link>
  );
}
