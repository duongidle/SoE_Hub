import { Check } from "lucide-react";
import { initialsOf } from "@/lib/people";
import { cn } from "@/lib/utils";
import type { Task } from "../types";

/** Soft tones a person's round chip cycles through (mockups: DU primary, LI green, MA pink, KV yellow); one name always gets the same tone. */
const TONES = ["bg-primary-soft text-primary", "bg-ok-bg text-ok", "bg-pink-bg text-pink", "bg-yellow-bg text-yellow"];
export const toneOf = (name: string) => TONES[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length]!;

/** A 20px round chip with the initials in 9/600 (the name is in the title). */
export function PersonChip({ name, size = 20, className }: { name: string; size?: 20 | 24; className?: string }) {
  return <span title={name} aria-hidden data-initials={initialsOf(name) || "?"} className={cn("grid shrink-0 place-items-center rounded-full font-semibold before:content-[attr(data-initials)]", size === 20 ? "size-5 text-[9px]" : "size-6 text-[10px]", toneOf(name), className)} />;
}

const RING: Record<string, string> = { high: "border-bad-dot bg-bad-dot/10", medium: "border-warn-dot bg-warn-dot/10", low: "border-info-dot bg-info-dot/10" };

/** The 14px priority ring of a card or a row: coloured edge with a faint fill of the same colour; done = a solid green disc. */
export function PriorityRing({ priority, done, waiting, className }: { priority: Task["priority"]; done?: boolean; waiting?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cn("grid size-3.5 shrink-0 place-items-center rounded-full border-[1.6px] text-white", done ? "border-ok-dot bg-ok-dot" : waiting ? "border-warn-dot bg-warn-dot/10" : ((priority && RING[priority]) || "border-faint bg-faint/10"), className)}>
      {done && <Check size={9} strokeWidth={3.5} aria-hidden />}
    </span>
  );
}
