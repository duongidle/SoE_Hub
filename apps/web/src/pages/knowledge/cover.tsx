import { Briefcase, CheckSquare, FileText, RefreshCw, Sparkles, Users, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { storageAddress } from "@/lib/datahub/api";
import { optionChipVar } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** Colour and icon of each category (and type), shared by the chips, the category tree and the drawn cover. */
export const CAT_COLOR: Record<string, string> = { base_app: "blue", business: "green", changelog: "purple" };
export const CAT_ICON: Record<string, LucideIcon> = { base_app: CheckSquare, business: Briefcase, changelog: Sparkles, guide: RefreshCw, use_case: Users };

/**
 * The cover of an article (design module8 3.1): the image when there is one (lazy-loaded, cropped to 16:9), else a cover drawn from the colour and
 * icon of the category (nothing stored). An image that fails to load falls back to the drawn cover.
 */
export function ArticleCover({ url, category, className, eager, iconSize = 28 }: { url: string | null | undefined; category: string | null | undefined; className?: string; eager?: boolean; iconSize?: number }) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  if (url && brokenUrl !== url) {
    return <img src={storageAddress(url)} alt="" loading={eager ? "eager" : "lazy"} decoding="async" onError={() => setBrokenUrl(url)} className={cn("aspect-video w-full bg-muted object-cover", className)} data-testid="cover-img" />;
  }
  const Icon = (category && CAT_ICON[category]) || FileText;
  const s = optionChipVar(category ? CAT_COLOR[category] : undefined, 0);
  return (
    <div aria-hidden className={cn("relative flex aspect-video w-full items-center justify-center overflow-hidden", className)} style={{ background: s.background, color: s.color }} data-testid="cover-drawn">
      <Icon size={iconSize * 3} strokeWidth={1} className="absolute -right-3 -bottom-4 opacity-15" />
      <Icon size={iconSize} strokeWidth={1.6} />
    </div>
  );
}
