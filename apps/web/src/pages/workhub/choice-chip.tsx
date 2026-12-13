import { cn } from "@/lib/utils";

/** A choice as a chip (the mockup of the dialogs): grey, the chosen one filled with the primary colour. */
export function ChoiceChip({ on, className, ...rest }: { on?: boolean } & React.ComponentProps<"button">) {
  return <button type="button" aria-pressed={on} {...rest} className={cn("inline-flex h-8 items-center rounded-lg px-3 text-xs transition-colors max-sm:h-11", on ? "bg-primary font-medium text-primary-foreground" : "bg-muted text-foreground hover:bg-selected", className)} />;
}

/** The title and the line under it in the head of a dialog. */
export function DialogHead({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <>
      <span className="block text-[15px] font-semibold leading-snug">{title}</span>
      {subtitle && <span className="mt-0.5 block text-xs font-normal text-muted-foreground" data-testid="dialog-subtitle">{subtitle}</span>}
    </>
  );
}

/** The foot of a dialog: a pale band, the quiet button on the left, the main one on the right. */
export function DialogFoot({ children }: { children: React.ReactNode }) {
  return <div className="-mx-6 -my-3.5 flex flex-wrap items-center justify-between gap-2 bg-sidebar px-6 py-3.5">{children}</div>;
}
