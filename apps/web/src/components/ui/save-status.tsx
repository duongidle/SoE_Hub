import { Check, CircleAlert, Loader2 } from "lucide-react";
import { useSaveSnapshot, type SaveSnapshot } from "@/lib/save-status";
import { cn } from "@/lib/utils";

/** The chip of the saving state (module 12, 12H-39): amber while saving, green once saved at hh:mm, red when it failed. Colour and text change only; the width stays. */
export function SaveChip({ snap, size = "md", className }: { snap: SaveSnapshot; size?: "sm" | "md"; className?: string }) {
  const k = snap.kind;
  if (k === "idle") return null;
  const text = k === "saving" ? "Đang lưu…" : k === "error" ? "Chưa lưu được" : `${snap.prefix} ${snap.at}`;
  return (
    <span
      data-testid="save-status"
      data-state={k}
      aria-live="polite"
      title={snap.note || undefined}
      style={{ minWidth: `calc(${snap.prefix.length + 6}ch + ${size === "sm" ? 24 : 28}px)` }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full font-medium tabular-nums",
        size === "sm" ? "h-5 px-2 text-[11px]" : "h-[22px] px-2.5 text-xs",
        k === "saving" ? "bg-warn-bg text-warn" : k === "error" ? "bg-bad-bg text-bad" : "bg-ok-bg text-ok",
        "max-sm:min-w-0 max-sm:px-1.5",
        className,
      )}
    >
      {k === "saving" ? <Loader2 size={12} className="shrink-0 animate-spin" aria-hidden /> : k === "error" ? <CircleAlert size={12} className="shrink-0" aria-hidden /> : <Check size={12} className="shrink-0" aria-hidden />}
      <span className="max-sm:sr-only">{text}</span>
    </span>
  );
}

/** The chip bound to the page state: the top bar and the row drawer draw it. */
export function SaveStatus({ size, className }: { size?: "sm" | "md"; className?: string }) {
  return <SaveChip snap={useSaveSnapshot()} size={size} className={className} />;
}
