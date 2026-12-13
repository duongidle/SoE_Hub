import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The look of a settings page (V1-G): a title, then ONE card whose lines are "label + one grey line, control on the right". */
export function SettingsSection({ title, right, children, className, testid }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; testid?: string }) {
  return (
    <section data-testid={testid} className={cn("flex flex-col gap-2.5", className)}>
      {(title || right) && (
        <div className="flex items-center justify-between gap-3">
          {title && <h2 className="text-[15px] font-semibold text-foreground">{title}</h2>}
          {right}
        </div>
      )}
      <div className="overflow-hidden rounded-card bg-card shadow-surface [&>*+*]:border-t [&>*+*]:border-border-soft">{children}</div>
    </section>
  );
}

/** One line of a settings card. `children` is the control (a switch, a button, a value). */
export function SettingsRow({ label, hint, children, testid, className, stack }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; testid?: string; className?: string; stack?: boolean }) {
  return (
    <div data-testid={testid} className={cn("flex gap-x-4 gap-y-2 px-[18px] py-3.5", stack ? "flex-col" : "flex-wrap items-center", className)}>
      <div className={cn("min-w-0 flex-1", !stack && "basis-56")}>
        <div className="text-[13px] font-medium text-foreground">{label}</div>
        {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
      </div>
      {children != null && <div className="flex min-w-0 max-w-full shrink-0 flex-wrap items-center justify-end gap-2 text-[13px] [overflow-wrap:anywhere]">{children}</div>}
    </div>
  );
}

/** The bare switch of a row: the name goes to a screen reader (the row shows the visible label), the box under it is a real checkbox. */
export function Toggle({ checked, onChange, label, disabled, testid }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; testid?: string }) {
  return (
    <label className={cn("relative inline-block h-5 w-[34px] shrink-0", disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer")}>
      <input type="checkbox" aria-label={label} className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testid} />
      <span aria-hidden className="absolute inset-0 rounded-full bg-border transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-knob after:shadow-sm after:transition-transform peer-checked:bg-primary peer-checked:after:translate-x-[14px] peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2" />
    </label>
  );
}
