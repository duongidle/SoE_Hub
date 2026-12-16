import { ArrowRight, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { plain, type Seg } from "./describe";
import { NodeIcon, toneOf } from "./meta";
import type { Chain } from "./trigger-sentences";

/** A sentence inside a chip: plain words, values a little heavier, variables as their text. */
function ChipText({ segs }: { segs: Seg[] }) {
  return <>{segs.map((s, i) => (s.k === "v" ? <b key={i} className="font-medium">{s.s}</b> : <span key={i}>{s.s}</span>))}</>;
}

/**
 * What an automation does as a short chain on the list: the trigger chip, an arrow, the first steps (a small tile and a few words each), "+N bước".
 * The sentences come from `describeNode` through `useChains`, the same source as the builder's "Luồng này làm gì" card.
 */
export function ChainLine({ chain, nodeCount }: { chain: Chain | undefined; nodeCount: number }) {
  const t = chain?.trigger;
  const steps = chain?.steps ?? [];
  const more = Math.max(0, nodeCount - 1 - steps.length);
  if (!t) {
    return nodeCount === 0 || chain ? (
      <span className="flex min-w-0 items-center gap-1.5 text-xs">
        <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 py-[1px] text-muted-foreground"><Play size={12} aria-hidden className="shrink-0" /><span className="truncate">Chưa chọn khi nào chạy</span></span>
      </span>
    ) : <span className="text-xs text-faint">…</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" title={plain([...t.segs, ...steps.flatMap((s) => [{ k: "t", s: " → " } as Seg, ...s.segs])])} data-testid="row-chain">
      <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-primary-soft/70 px-1.5 py-[1px] text-primary md:shrink-0" data-testid="row-trigger">
        <NodeIcon type={t.type} group="trigger" size={12} />
        <span className="truncate md:max-w-[340px]" title={plain(t.segs)}><ChipText segs={t.segs} /></span>
      </span>
      {steps.length > 0 && <ArrowRight size={12} aria-hidden className="shrink-0 text-faint max-md:hidden" />}
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden max-md:hidden">
        {steps.map((s, i) => (
          <span key={s.id} className="inline-flex min-w-0 items-center gap-1" data-testid="row-step-chip">
            {i > 0 && <span aria-hidden className="text-faint">·</span>}
            <span aria-hidden className={cn("inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px]", toneOf(s.group).tile)}><NodeIcon type={s.type} group={s.group} size={11} /></span>
            <span className="truncate text-foreground/80 max-w-[220px]" title={plain(s.segs)}>{plain(s.segs)}</span>
          </span>
        ))}
      </span>
      {more > 0 && <span className="shrink-0 rounded-md bg-muted px-1.5 text-xs font-medium text-muted-foreground max-md:hidden" data-testid="row-steps">+{more} bước</span>}
    </span>
  );
}
