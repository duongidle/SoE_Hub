import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Snippet } from "./common";

/**
 * The one card of the library lists (V1.2-U17/U17b): a grey 32px icon tile, the name (14/600), a description cut with "…" (1 or 2 lines), and a small
 * meta line (12px, tabular numbers). A thin border, the card background, hover `bg-muted/40`; no shadow, no colour. The whole card is the link.
 * `tile` (AI Hub, redesign 16/12) replaces the grey tile with the skill's own coloured icon; Knowledge keeps the grey tile.
 * The technical slug is not shown (it stays on the detail page); `slug` is kept as a `data-slug` attribute for tests and tools.
 */
export function LibCard({ to, params, title, desc, snippet, meta, icon, tile, lines = 1, slug, testid }: { to: "/knowledge/$id" | "/ai-hub/$id"; params: { id: string }; title: string; desc?: string; /** The server's search snippet (escaped HTML with <b>): shown instead of the description while searching. */ snippet?: string; meta: string; icon: ReactNode; /** A ready tile (the skill icon) in place of the grey one. */ tile?: ReactNode; lines?: 1 | 2; slug?: string; testid?: string }) {
  return (
    <li className="min-w-0" data-testid={testid ?? "week-item"} data-slug={slug}>
      <Link to={to} params={params} search={(s: unknown) => s as never} className="flex h-full min-w-0 items-start gap-3 rounded-xl border border-border-soft bg-card p-4 transition-colors hover:bg-muted/40">
        {tile ?? <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">{icon}</span>}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-semibold text-foreground">{title}</span>
          {snippet ? <span className={cn("block text-[13px] leading-5 text-muted-foreground [&_p]:inline [&_p]:text-[13px] [&_p]:leading-5", lines === 2 ? "line-clamp-2" : "truncate")}><Snippet html={snippet} /></span>
            : desc && <span className={cn("text-[13px] leading-5 text-muted-foreground", lines === 2 ? "line-clamp-2" : "truncate")}>{desc}</span>}
          <span className="mt-0.5 truncate text-xs tabular-nums text-muted-foreground">{meta}</span>
        </span>
      </Link>
    </li>
  );
}
