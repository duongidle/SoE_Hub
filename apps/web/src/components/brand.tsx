import { cn } from "@/lib/utils";

export const BRAND_NAME = "SoE HUB";
export const BRAND_SLOGAN = "Solution of Excellence";

/** The square logo mark. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 512 512" className={cn("size-9 shrink-0", className)}>
      <rect width="512" height="512" rx="112" className="fill-primary" />
      <rect x="128" y="132" width="256" height="56" rx="28" className="fill-primary-foreground" />
      <rect x="128" y="228" width="190" height="56" rx="28" className="fill-primary-foreground" opacity=".85" />
      <rect x="128" y="324" width="128" height="56" rx="28" className="fill-primary-foreground" opacity=".7" />
    </svg>
  );
}

/** Name with the slogan under it. `center` stacks it for the sign-in pages. */
export function Brand({ center, compact }: { center?: boolean; compact?: boolean }) {
  if (compact) return <BrandMark />;
  return (
    <span className={cn("flex items-center gap-2", center && "flex-col text-center")}>
      <BrandMark className={center ? "size-11" : "size-8"} />
      <span className="flex min-w-0 flex-col leading-tight">
        <span className={cn("font-bold tracking-tight text-foreground", center ? "text-xl" : "text-base")}>{BRAND_NAME}</span>
        <span className="whitespace-nowrap text-xs text-muted-foreground">{BRAND_SLOGAN}</span>
      </span>
    </span>
  );
}
