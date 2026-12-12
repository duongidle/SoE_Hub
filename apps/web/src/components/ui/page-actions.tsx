import { Ellipsis } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button, buttonClass } from "@/components/ui/form";
import { Menu, MenuItem } from "@/components/ui/dropdown";
import { splitActions, type PageAction } from "@/lib/page-actions";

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
      {secondary.map((a) => <ActionButton key={a.key} a={a} variant="secondary" />)}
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
