import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * A text value that reads as plain text (the Chi tiết of the mockup): empty shows a faint "Thêm …", a click turns it into an input, leaving it saves.
 * Used for the facts of a meeting (guest, place, link) so empty ones take one line, not a box.
 */
export function InlineText({ label, value, placeholder, maxLength, disabled, onCommit }: { label: string; value: string; placeholder: string; maxLength: number; disabled?: boolean; onCommit: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (editing && !disabled) {
    return (
      <input
        autoFocus
        defaultValue={value}
        aria-label={label}
        maxLength={maxLength}
        className="-ml-2 h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-primary"
        onBlur={(e) => { setEditing(false); onCommit(e.target.value.trim()); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = value; e.currentTarget.blur(); } }}
      />
    );
  }
  if (disabled) return <span className={cn(!value && "text-faint")}>{value || "Chưa có"}</span>;
  return (
    <button type="button" aria-label={label} onClick={() => setEditing(true)} className={cn("-ml-2 inline-flex min-h-8 max-w-full items-center rounded-lg px-2 text-left text-[13px] hover:bg-muted", !value && "text-faint")}>
      <span className="truncate">{value || placeholder}</span>
    </button>
  );
}
