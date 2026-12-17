import { ArrowRight, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { plain, type Seg } from "./describe";
import { NodeIcon, toneOf, TRIGGER_KIND } from "./meta";
import type { Chain } from "./trigger-sentences";

/** A sentence inside a chip: plain words, values a little heavier, variables as their text. */
function ChipText({ segs }: { segs: Seg[] }) {
  return <>{segs.map((s, i) => (s.k === "v" ? <b key={i} className="font-medium">{s.s}</b> : <span key={i}>{s.s}</span>))}</>;
}

/** How an automation starts, as a list column: the kind (icon, soft colour: "Định kỳ", "Thủ công", "Dòng mới"...) and under it the short sentence of the trigger. */
export function TriggerCell({ type, chain }: { type: string | undefined; chain: Chain | undefined }) {
  const kind = type ? TRIGGER_KIND[type] : undefined;
  const tone = toneOf(kind?.tone ?? "trigger");
  const detail = chain?.trigger ? plain(chain.trigger.segs) : chain ? "" : "…";
  if (!type) return <span className="flex min-w-0 flex-col gap-1"><span className="inline-flex w-fit items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground" data-testid="row-trigger-kind"><Play size={12} aria-hidden /> Chưa chọn</span></span>;
  return (
    <span className="flex min-w-0 flex-col items-start gap-1" data-testid="row-trigger">
      <span className={cn("inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium", tone.chip)} data-testid="row-trigger-kind"><NodeIcon type={type} group="trigger" size={12} /><span className="truncate">{kind?.label ?? "Khác"}</span></span>
      <span className="w-full truncate text-xs text-muted-foreground" title={detail} data-testid="row-trigger-detail">{detail}</span>
    </span>
  );
}

/**
 * What an automation does as a short chain on the list: an arrow-less row of the first steps (a small tile and a few words each) and "+N bước".
 * On a phone, where the trigger has no column, the chain starts with the trigger's sentence. The sentences come from `describeNode` through `useChains`, the same source as the builder's "Luồng này làm gì" card.
 */
export function ChainLine({ chain, nodeCount }: { chain: Chain | undefined; nodeCount: number }) {
  const t = chain?.trigger;
  const steps = chain?.steps ?? [];
  const more = Math.max(0, nodeCount - 1 - steps.length);
  if (!t) return <span className="text-xs text-faint">{nodeCount === 0 || chain ? "Chưa có bước nào" : "…"}</span>;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" title={plain([...t.segs, ...steps.flatMap((s) => [{ k: "t", s: " → " } as Seg, ...s.segs])])} data-testid="row-chain">
      <span className="truncate md:hidden" title={plain(t.segs)}><ChipText segs={t.segs} /></span>
      <span className="flex min-w-0 items-center gap-1.5 overflow-hidden max-md:hidden">
        {steps.length === 0 && <span className="text-faint">Chưa có bước nào</span>}
        {steps.map((s, i) => (
          <span key={s.id} className="inline-flex min-w-0 items-center gap-1" data-testid="row-step-chip">
            {i > 0 && <ArrowRight size={11} aria-hidden className="shrink-0 text-faint" />}
            <span aria-hidden className={cn("inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px]", toneOf(s.group).tile)}><NodeIcon type={s.type} group={s.group} size={11} /></span>
            <span className="truncate text-foreground/80 max-w-[150px]" title={plain(s.segs)}>{plain(s.segs)}</span>
          </span>
        ))}
      </span>
      {more > 0 && <span className="shrink-0 rounded-md bg-muted px-1.5 text-xs font-medium text-muted-foreground max-md:hidden" data-testid="row-steps">+{more} bước</span>}
    </span>
  );
}
