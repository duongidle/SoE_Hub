import { initialsOf } from "@/lib/people";
import { cn } from "@/lib/utils";

/** The pastel pairs of the avatars of the mockup; a person always gets the same one (by name). */
const TONES = ["bg-primary-soft text-primary", "bg-ok-bg text-ok", "bg-pink-bg text-pink", "bg-warn-bg text-warn", "bg-info-bg text-info", "bg-teal-bg text-teal", "bg-ai-bg text-ai"];
const toneOf = (name: string): string => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.codePointAt(0)!) % 997;
  return TONES[h % TONES.length]!;
};

/** A 22px round avatar with the initials (the receiver on a row of a list). Decorative: the name is in the title. */
export function PersonDot({ name, size = 22, className }: { name: string; size?: 22 | 26 | 28; className?: string }) {
  return (
    <span aria-hidden title={name} data-initials={initialsOf(name) || "?"} className={cn("inline-flex shrink-0 items-center justify-center rounded-full text-[10px] font-semibold before:content-[attr(data-initials)]", toneOf(name), size === 22 ? "size-[22px]" : size === 26 ? "size-[26px]" : "size-7", className)} />
  );
}
