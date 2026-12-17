import * as Dialog from "@radix-ui/react-dialog";
import { Loader2, X } from "lucide-react";
import * as React from "react";
import { ERROR_CODES, type ErrorCode } from "@soe/shared";
import { ApiError, parseVnDateTime } from "@/lib/api";
import { suggestMenuOpen } from "@/components/rich-editor/suggest-open";
import { cn } from "@/lib/utils";
import { createPortal } from "react-dom";
import { useCrumbs, usePageChrome } from "@/lib/page-chrome";
import type { PageAction } from "@/lib/page-actions";
import { PageActionBar } from "@/components/ui/page-actions";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

/** The one button look (32px, 13px/500, 14px icons). Use it for a Link that must look like a Button: `<Link className={buttonClass({ variant: "secondary" })}>`. */
export function buttonClass({ variant = "primary", className }: { variant?: ButtonVariant; className?: string } = {}) {
  const styles = {
    primary: "bg-primary text-primary-foreground shadow-btn-primary hover:bg-primary-hover",
    secondary: "bg-card text-foreground shadow-btn-secondary hover:bg-primary-soft",
    danger: "bg-bad text-card shadow-sm hover:opacity-90",
    ghost: "text-foreground hover:bg-primary-soft",
  }[variant];
  return cn("inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] px-3 py-1.5 text-[13px] font-medium transition-[transform,background-color,border-color] duration-[130ms] ease-out active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 sm:min-h-8 sm:min-w-0", styles, className);
}

/** The 30px icon button of the top bar and toolbars (mockup: 16px icon, muted, radius 8). */
export const iconButtonClass = "relative inline-grid size-[30px] min-h-[30px] min-w-[30px] shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors duration-[130ms] hover:bg-primary-soft hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50";

export function Button({ className, variant = "primary", loading, disabled, disabledReason, children, ...props }: React.ComponentProps<"button"> & { variant?: ButtonVariant; loading?: boolean; /** Why the button is locked: shown beside it and as its tooltip while `disabled`. */ disabledReason?: string }) {
  const why = disabled && disabledReason ? disabledReason : null;
  const id = React.useId();
  const btn = (
    <button
      type="button"
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-describedby={why ? id : undefined}
      title={why ?? props.title}
      className={buttonClass({ variant, className })}
      {...props}
    >
      {loading && <Loader2 size={16} aria-hidden className="animate-spin motion-reduce:animate-none" />}
      {children}
    </button>
  );
  if (!why) return btn;
  return <>{btn}<span id={id} className="text-xs text-muted-foreground">{why}</span></>;
}

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn("min-h-11 w-full rounded-[9px] border border-border bg-card px-3 py-1.5 text-[16px] outline-none transition-colors placeholder:text-faint hover:border-primary-border focus:border-primary disabled:bg-muted disabled:text-muted-foreground aria-[invalid=true]:border-bad sm:min-h-9 sm:text-sm", className)} {...props} />;
}

/** Text input for a date and time in the Vietnamese format `dd/mm/yyyy` or `dd/mm/yyyy hh:mm` (24h). */
export function DateTimeInput({ value, onChange, ...props }: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & { value: string; onChange: (v: string) => void }) {
  const bad = value.trim() !== "" && parseVnDateTime(value) === null;
  return (
    <>
      <Input inputMode="numeric" placeholder="dd/mm/yyyy hh:mm" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={bad} {...props} />
      {bad && <span className="text-xs text-bad">Nhập theo dạng dd/mm/yyyy hoặc dd/mm/yyyy hh:mm, ví dụ 18/11/2026 09:30.</span>}
    </>
  );
}

export { Select } from "./select";
export type { SelectChange } from "./select";

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea className={cn("w-full rounded-[9px] border border-border bg-card px-3 py-1.5 text-[16px] outline-none transition-colors placeholder:text-faint hover:border-primary-border focus:border-primary disabled:bg-muted disabled:text-muted-foreground aria-[invalid=true]:border-bad sm:text-sm", className)} {...props} />;
}

export function Field({ label, hint, error, required, name, flag, group, action, children }: { action?: React.ReactNode; flag?: boolean; group?: boolean; label: string; hint?: string; error?: string | null; required?: boolean; name?: string; children: React.ReactNode }) {
  // A field made of several controls (a list, a condition) is a group, not a <label>: a click on a label is passed to its first button, which would press "Dùng công thức" by itself.
  const Wrap = group ? "div" : "label";
  return (
    <Wrap {...(group ? { role: "group", "aria-label": label } : {})} className={cn("flex flex-col gap-1 text-sm", flag && "[&_input]:!border-bad [&_textarea]:!border-bad [&_select]:!border-bad [&_[role=combobox]]:!border-bad")} data-field={name} data-invalid={flag || undefined}>
      <span className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-foreground">{label}{required && <span className="text-bad" aria-hidden> *</span>}</span>{action}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      {error && <span role="alert" className="text-xs text-bad">{error}</span>}
    </Wrap>
  );
}

/** Readable Vietnamese text for an API error: the server's own message when it is Vietnamese, else the description of its error code. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const generic = error.code && error.code in ERROR_CODES ? ERROR_CODES[error.code as ErrorCode].description : undefined;
    const own = error.body?.error.message;
    if (own && /[\u00C0-\u1EF9]/.test(own)) return own; // already Vietnamese
    return generic ?? own ?? `Lỗi ${error.status}`;
  }
  if (error instanceof TypeError) return "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";
  return error instanceof Error ? error.message : String(error);
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  const msg = errorMessage(error);
  return <p className="rounded-md border border-bad-border bg-bad-bg px-3 py-2 text-sm text-bad" role="alert">{msg}</p>;
}

export function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-ok-border bg-ok-bg px-3 py-2 text-sm text-ok">{children}</p>;
}

/**
 * Page title. Inside the shell the breadcrumb already names the page, so the h1 stays only for screen readers (sr-only)
 * and the title becomes the last breadcrumb when the menu does not already say it. `actions` move to the top bar.
 */
export function PageTitle({ children, actions, items, rename }: { children: React.ReactNode; actions?: React.ReactNode; items?: readonly PageAction[]; rename?: (name: string) => void }) {
  const chrome = usePageChrome();
  const text = typeof children === "string" ? children : null;
  useCrumbs(text, rename);
  const add = chrome?.addActions;
  const has = !!actions || !!items?.length;
  const node = has ? <>{actions}{items?.length ? <PageActionBar items={items} /> : null}</> : null;
  React.useLayoutEffect(() => {
    if (!add || !has) return;
    add(1);
    return () => add(-1);
  }, [add, has]);
  const slot = chrome?.actionsEl ?? null;
  if (chrome && text !== null) {
    return <>
      <h1 className="sr-only">{children}</h1>
      {node && slot ? createPortal(node, slot) : null}
    </>;
  }
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-lg font-semibold tracking-tight text-foreground">{children}</h1>
      {node && (slot ? createPortal(node, slot) : <div className="flex flex-wrap gap-2">{node}</div>)}
    </div>
  );
}

/** Horizontal scroll on small screens instead of squashing columns. */
/** `fill`: the table is the one scroll area of a page that has the height of the screen (both ways), the header row stays on top while the rows scroll. */
export function Table({ children, fill }: { children: React.ReactNode; fill?: boolean }) {
  return (
    <div className={cn("rounded-card bg-card shadow-surface", fill ? "min-h-0 flex-1 overflow-auto [&_th]:sticky [&_th]:top-0 [&_th]:z-10" : "overflow-x-auto")}>
      <table className="w-full min-w-max text-left text-sm [&_td]:border-t [&_td]:border-border-soft [&_td]:px-4 [&_td]:py-2.5 [&_th]:bg-table-head [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted-foreground [&_td.num]:text-right [&_td.num]:tabular-nums [&_th.num]:text-right [&_tbody_tr:hover]:bg-primary-soft/40">{children}</table>
    </div>
  );
}

/**
 * Dialog with focus trap, Esc to close and a close button. `dirty` asks before closing with unsaved changes.
 * `headerActions` (buttons beside the close button, reachable by a screen reader unlike `headerNode`). `headerNode` (shown in place of the text of `title`, which stays the accessible name) and `footer` switch to the panel layout: a header strip, a body that scrolls inside the box, and a footer strip that stays at the bottom.
 */
export function Modal({ title, open, onClose, children, dirty, wide, maxWidth, headerNode, headerActions, footer, fixedHeader }: { fixedHeader?: boolean; title: string; open: boolean; onClose: () => void; children: React.ReactNode; dirty?: boolean; wide?: boolean; maxWidth?: string; headerNode?: React.ReactNode; headerActions?: React.ReactNode; footer?: React.ReactNode }) {
  const [asking, setAsking] = React.useState(false);
  const tryClose = () => {
    if (dirty) setAsking(true);
    else onClose();
  };
  const panel = !!headerNode || !!footer || !!fixedHeader;
  const closeBtn = (
    <Button variant="ghost" onClick={tryClose} aria-label="Đóng" className="shrink-0 !px-2">
      <X size={18} aria-hidden className="text-muted-foreground" />
    </Button>
  );
  const askBar = asking && (
    <div role="alertdialog" aria-label="Bỏ thay đổi?" className={cn("flex flex-wrap items-center justify-between gap-2 rounded-md border border-warn-border bg-warn-bg p-3 text-sm", panel ? "m-3" : "mt-4")}>
      <span>Có thay đổi chưa lưu. Đóng và bỏ thay đổi?</span>
      <span className="flex gap-2">
        <Button variant="secondary" onClick={() => setAsking(false)}>Tiếp tục sửa</Button>
        <Button variant="danger" onClick={() => { setAsking(false); onClose(); }}>Bỏ thay đổi</Button>
      </span>
    </div>
  );
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && tryClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay-fade fixed inset-0 z-50 bg-overlay backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => { if (suggestMenuOpen()) e.preventDefault(); }}
          className={cn(
            "fade-up fixed bottom-0 left-1/2 z-50 max-h-[90dvh] w-full -translate-x-1/2 rounded-t-[20px] bg-card shadow-dialog sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-[20px]",
            panel ? "flex flex-col overflow-hidden" : "contain-scroll-y overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]",
            maxWidth ?? (wide ? "max-w-2xl" : "max-w-lg"),
          )}
        >
          {panel ? (
            <>
              <div className="flex items-center justify-between gap-2 px-6 pb-2 pt-5">
                <Dialog.Title className="min-w-0 flex-1 text-[17px] font-semibold tracking-tight text-foreground [overflow-wrap:anywhere]">
                  {headerNode ? (
                    <>
                      <span className="sr-only">{title}</span>
                      <span aria-hidden className="block min-w-0">{headerNode}</span>
                    </>
                  ) : title}
                </Dialog.Title>
                {headerActions}
                {closeBtn}
              </div>
              <div className="contain-scroll-y min-h-0 flex-1 overflow-y-auto px-6 py-4">{children}</div>
              {askBar}
              {footer && <div className="border-t border-border-soft px-6 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">{footer}</div>}
            </>
          ) : (
            <>
              <div className="mb-4 flex items-center justify-between gap-2">
                <Dialog.Title className="text-[17px] font-semibold tracking-tight text-foreground [overflow-wrap:anywhere]">{title}</Dialog.Title>
                {closeBtn}
              </div>
              {children}
              {askBar}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Confirmation of a destructive action: the danger button is apart from the safe one. */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose, busy, cancelLabel = "Giữ lại" }: { title: string; message: React.ReactNode; confirmLabel: string; onConfirm: () => void; onClose: () => void; busy?: boolean; cancelLabel?: string }) {
  return (
    <Modal title={title} open onClose={onClose}>
      <div className="text-sm [overflow-wrap:anywhere]">{message}</div>
      <div className="mt-5 flex flex-wrap justify-between gap-2">
        <Button variant="secondary" onClick={onClose}>{cancelLabel}</Button>
        <Button variant="danger" loading={busy} onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: string }[] }) {
  return (
    <div role="tablist" className="no-scrollbar mb-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border-soft">
      {items.map((i) => (
        <button key={i.value} type="button" role="tab" aria-selected={value === i.value} onClick={() => onChange(i.value)} className={cn("-mb-px whitespace-nowrap rounded-t-md border-b-2 px-3 py-3 text-[13px] transition-colors sm:py-2", value === i.value ? "border-primary font-medium text-primary" : "border-transparent text-muted-foreground hover:bg-primary-soft hover:text-foreground")}>
          {i.label}
        </button>
      ))}
    </div>
  );
}
