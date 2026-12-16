// Building blocks of the right panel of the Design step (V1.2-F, mockup form-sidebar): one layout for every group of every tab.
// A group folds and shows a one-line summary while closed; a label sits above its control (12px/500); group titles are 13px/600.
import { ChevronDown, Plus } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/** Which groups of a panel are closed. `start` gives the groups closed at first; the rest start open. */
export function useFolds(start: Record<string, boolean>) {
  const [closed, setClosed] = useState(start);
  return { isOpen: (id: string) => !closed[id], toggle: (id: string) => setClosed((c) => ({ ...c, [id]: !c[id] })) };
}
export type Folds = ReturnType<typeof useFolds>;

/** A foldable group: title at the left, the summary at the right while closed, then a chevron. */
export function PanelSection({ id, title, summary, folds, children, testid }: { id: string; title: string; summary?: React.ReactNode; folds: Folds; children: React.ReactNode; testid?: string }) {
  const open = folds.isOpen(id);
  return (
    <section className="border-t border-border-soft first:border-t-0" data-testid={testid}>
      <h3 className="m-0">
        <button type="button" aria-expanded={open} onClick={() => folds.toggle(id)} data-testid={`fold-${id}`} className="flex min-h-11 w-full cursor-pointer items-center gap-2 px-5 py-3 text-left outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary">
          <span className="shrink-0 text-[14px] font-semibold text-foreground">{title}</span>
          <span className={cn("min-w-0 flex-1 truncate text-right text-xs text-muted-foreground", open && "invisible")}>{summary}</span>
          <ChevronDown size={14} aria-hidden className={cn("shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", !open && "-rotate-90")} />
        </button>
      </h3>
      {open && <div className="flex flex-col gap-3 px-5 pb-[18px]">{children}</div>}
    </section>
  );
}

/** A label above its control. `note` is a small grey word at the right of the label ("tuỳ chọn"). */
export function Fld({ label, note, children, className }: { label: string; note?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">{label}{note && <span className="ml-auto font-normal">{note}</span>}</span>
      {children}
    </label>
  );
}

/** A small title inside a group (the two halves of Logic). */
export const SubLabel = ({ children, className }: { children: React.ReactNode; className?: string }) => <p className={cn("m-0 text-xs font-semibold text-foreground", className)}>{children}</p>;

export const Hint = ({ children, className }: { children: React.ReactNode; className?: string }) => <p className={cn("m-0 text-xs text-muted-foreground", className)}>{children}</p>;

/** "+ Thêm …" as a text button of the accent color. */
export function AddLink({ children, onClick, testid }: { children: React.ReactNode; onClick: () => void; testid?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testid} className="flex min-h-11 cursor-pointer items-center gap-1.5 self-start text-[14px] font-medium text-primary hover:underline sm:min-h-8">
      <Plus size={14} aria-hidden />{children}
    </button>
  );
}
