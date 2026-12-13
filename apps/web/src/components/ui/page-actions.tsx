import { Ellipsis } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button, buttonClass } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { splitActions, type PageAction } from "@/lib/page-actions";
import { ACTION_OPS } from "@/components/ui/action-icons";
import { TopAction, TopNavLink } from "@/components/ui/top-action";

/** Secondary action: a navigation link keeps icon and text, every other one is ghost icon-only (V1.2-U4). */
function SecondaryButton({ a }: { a: PageAction }) {
  if (a.nav && a.to) return <TopNavLink to={a.to} icon={a.icon} testid={a.testid}>{a.label}</TopNavLink>;
  const icon = a.icon ?? (a.op ? ACTION_OPS[a.op].icon : undefined);
  if (!icon) return <ActionButton a={a} variant="secondary" />;
  return <TopAction icon={icon} label={a.label} hint={a.disabled && a.disabledReason ? a.disabledReason : undefined} to={a.to} onClick={a.onClick} disabled={a.disabled} loading={a.loading} testid={a.testid} />;
}

function ActionButton({ a, variant }: { a: PageAction; variant: "primary" | "secondary" }) {
  const Icon = a.icon;
  const body = <>{Icon && <Icon size={14} aria-hidden />}{a.label}</>;
  if (a.to && !a.disabled) return <Link to={a.to} className={buttonClass({ variant })} data-testid={a.testid}>{body}</Link>;
  return <Button variant={variant} disabled={a.disabled} disabledReason={a.disabledReason} loading={a.loading} onClick={a.onClick} data-testid={a.testid}>{body}</Button>;
}

/** The actions of a page in the top bar: up to two Phụ, one Chính, and a "..." menu for the rest (see `splitActions`). */
export function PageActionBar({ items }: { items: readonly PageAction[] }) {
  const { primary, secondary, menu } = splitActions(items);
  return (
    <>
      {secondary.map((a) => <SecondaryButton key={a.key} a={a} />)}
      {menu.length > 0 && (
        <Menu trigger={<Button variant="ghost" className="!px-2" aria-label="Thêm thao tác" data-testid="page-more"><Ellipsis size={18} aria-hidden /></Button>}>
          {menu.map((a) => {
            const Icon = a.icon;
            return (
              <MenuItem key={a.key} danger={a.danger} disabled={a.disabled} onSelect={() => a.onClick?.()} data-testid={a.testid}>
                {Icon && <Icon size={14} aria-hidden />}
                {a.label}
                {a.disabled && a.disabledReason && <span className="ml-auto pl-3 text-xs text-muted-foreground">{a.disabledReason}</span>}
              </MenuItem>
            );
          })}
        </Menu>
      )}
      {primary && <ActionButton a={primary} variant="primary" />}
    </>
  );
}
