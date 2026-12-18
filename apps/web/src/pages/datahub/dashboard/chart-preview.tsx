import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MenuItem } from "@/components/ui/dropdown";
import { TYPE_HINTS, TYPE_LABELS } from "@/lib/dashboard/config";
import { CHART_TYPES, type ChartType } from "@/lib/dashboard/types";

/** Static hand-drawn pictures of each chart type for the "Thêm biểu đồ" menu: no data, no chart library, colours from tokens only. */

const P = "fill-primary";
const P2 = "fill-primary/45";
const P3 = "fill-primary/20";
const G = "fill-muted-foreground/45";
const AX = "stroke-border";
const LN = "stroke-primary fill-none";
const LN2 = "stroke-muted-foreground/60 fill-none";

const Axes = () => <path d="M14 8V84H146" className={AX} fill="none" strokeWidth="1.5" />;
const Bars = ({ x0 = 22, w = 14, gap = 6.4, hs, cls = P }: { x0?: number; w?: number; gap?: number; hs: number[]; cls?: string }) => (
  <>{hs.map((h, i) => <rect key={i} x={x0 + i * (w + gap)} y={84 - h} width={w} height={h} rx="2" className={cls} />)}</>
);
const arc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const p = (a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M${cx} ${cy}L${x0} ${y0}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1} ${y1}Z`;
};
const pie = (hole: boolean) => {
  const cuts = [0, 0.4, 0.68, 0.88, 1].map((f) => -Math.PI / 2 + f * Math.PI * 2);
  const cls = [P, P2, G, P3];
  return (
    <>
      {cls.map((c, i) => <path key={i} d={arc(80, 48, 38, cuts[i]!, cuts[i + 1]!)} className={c} />)}
      {hole && <circle cx="80" cy="48" r="20" className="fill-card" />}
    </>
  );
};
const heat = (rows: number, cols: number, tri: boolean) => (
  <>
    {Array.from({ length: rows * cols }, (_, k) => {
      const r = Math.floor(k / cols);
      const c = k % cols;
      if (tri && c > cols - 1 - r) return null;
      const lvl = tri ? 1 - c / cols : ((r * 5 + c * 3) % 7) / 7;
      return <rect key={k} x={21.5 + c * 20} y={12 + r * 15} width="17" height="12" rx="2" className={P} opacity={0.15 + lvl * 0.75} />;
    })}
  </>
);
const Lines = ({ ys }: { ys: number[] }) => <>{ys.map((y, i) => <rect key={i} x="36" y={y} width={i % 2 ? 62 : 88} height="5" rx="2.5" className={G} />)}</>;

const DRAW: Record<ChartType, () => ReactNode> = {
  kpi: () => (<><text x="20" y="52" className="fill-foreground" fontSize="30" fontWeight="700">128</text><path d="M24 70L24 62M24 62L20 66M24 62L28 66" className={LN} strokeWidth="2" strokeLinecap="round" /><rect x="36" y="62" width="34" height="6" rx="3" className={G} /><path d="M96 78L108 68L118 72L130 56L142 60" className={LN} strokeWidth="2" strokeLinejoin="round" /></>),
  column: () => (<><Axes /><Bars hs={[34, 52, 40, 64, 48, 70]} /></>),
  bar: () => (<><path d="M14 8V84H146" className={AX} fill="none" strokeWidth="1.5" />{[62, 96, 78, 120, 50].map((w, i) => <rect key={i} x="16" y={12 + i * 14} width={w} height="10" rx="2" className={P} />)}</>),
  line: () => (<><Axes /><path d="M20 66L44 50L68 58L92 30L116 38L140 18" className={LN} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" /><path d="M20 76L44 70L68 72L92 58L116 62L140 52" className={LN2} strokeWidth="2" strokeLinejoin="round" /></>),
  area: () => (<><Axes /><path d="M20 84L20 64L44 48L68 56L92 30L116 38L140 20L140 84Z" className={P3} /><path d="M20 64L44 48L68 56L92 30L116 38L140 20" className={LN} strokeWidth="2.5" strokeLinejoin="round" /></>),
  combo: () => (<><path d="M14 8V84H146M146 8V84" className={AX} fill="none" strokeWidth="1.5" /><Bars x0={22} w={12} gap={8.8} hs={[30, 48, 38, 58, 44, 60]} cls={P3} /><path d="M28 60L48.8 40L69.6 50L90.4 24L111.2 36L132 16" className={LN} strokeWidth="2.5" strokeLinejoin="round" /><circle cx="28" cy="60" r="2.5" className={P} /><circle cx="90.4" cy="24" r="2.5" className={P} /><circle cx="132" cy="16" r="2.5" className={P} /></>),
  pie: () => pie(false),
  donut: () => pie(true),
  table: () => (<><rect x="14" y="12" width="132" height="14" rx="3" className={P3} />{[0, 1, 2, 3].map((r) => [0, 1, 2].map((c) => <rect key={r + "-" + c} x={20 + c * 44} y={34 + r * 14} width={c === 0 ? 30 : 20} height="6" rx="3" className={c === 0 ? G : P2} />))}</>),
  pivot: () => (<><rect x="14" y="12" width="132" height="12" rx="3" className={P3} /><rect x="14" y="28" width="30" height="52" rx="3" className={P3} />{[0, 1, 2].map((r) => [0, 1, 2].map((c) => <rect key={r + "-" + c} x={52 + c * 31} y={31 + r * 16} width="22" height="8" rx="3" className={G} />))}<rect x="14" y="82" width="132" height="2" className={P} /></>),
  note: () => (<><rect x="26" y="14" width="108" height="72" rx="6" className={P3} /><Lines ys={[28, 42, 56, 70]} /></>),
  bullet: () => (<>{[0, 1].map((i) => (<g key={i}><rect x="20" y={24 + i * 34} width="120" height="18" rx="2" className={P3} /><rect x="20" y={24 + i * 34} width="84" height="18" rx="2" className={P3} opacity="0.8" /><rect x="20" y={29 + i * 34} width={i ? 62 : 96} height="8" rx="2" className={P} /><rect x={i ? 108 : 118} y={20 + i * 34} width="3" height="26" className="fill-foreground" /></g>))}</>),
  gauge: () => (<><path d="M28 76A52 52 0 0 1 132 76" className={AX} fill="none" strokeWidth="12" strokeLinecap="round" /><path d="M28 76A52 52 0 0 1 106 31" className={LN} strokeWidth="12" strokeLinecap="round" /><text x="80" y="76" textAnchor="middle" className="fill-foreground" fontSize="18" fontWeight="700">72%</text></>),
  funnel: () => (<>{[120, 94, 70, 46].map((w, i) => <rect key={i} x={80 - w / 2} y={12 + i * 18} width={w} height="14" rx="2" className={P} opacity={1 - i * 0.2} />)}</>),
  boxplot: () => (<><Axes />{[[38, 12, 28, 46, 66], [80, 20, 34, 50, 66], [122, 10, 22, 38, 58]].map(([x, lo, q1, q3, hi], i) => { const y = (v: number) => 84 - v; return (<g key={i}><path d={`M${x} ${y(hi!)}V${y(lo!)}`} className={LN2} strokeWidth="1.5" /><rect x={x! - 13} y={y(q3!)} width="26" height={q3! - q1!} rx="2" className={P2} /><path d={`M${x! - 13} ${(y(q3!) + y(q1!)) / 2}H${x! + 13}`} className="stroke-primary" strokeWidth="2" /><path d={`M${x! - 6} ${y(hi!)}h12M${x! - 6} ${y(lo!)}h12`} className={LN2} strokeWidth="1.5" /></g>); })}<circle cx="122" cy="16" r="2.5" className={G} /></>),
  histogram: () => (<><Axes /><Bars x0={18} w={12.4} gap={0} hs={[10, 22, 38, 56, 70, 60, 42, 26, 14, 6]} cls={P2} /></>),
  scatter: () => (<><Axes />{[[30, 70], [44, 58], [52, 64], [66, 46], [78, 50], [90, 36], [104, 38], [118, 22], [128, 28], [60, 74], [96, 54], [136, 16]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3.5" className={i % 3 ? P : G} />)}</>),
  matrix: () => (<><rect x="14" y="8" width="132" height="76" rx="3" className={AX} fill="none" strokeWidth="1.5" /><path d="M80 8V84M14 46H146" className={AX} strokeDasharray="3 3" strokeWidth="1.5" />{[[34, 62], [52, 70], [48, 54], [104, 22], [120, 32], [96, 36], [112, 66], [34, 22]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4" className={i % 2 ? P : G} />)}</>),
  heatmap: () => heat(5, 6, false),
  waterfall: () => (<><path d="M14 84H146" className={AX} fill="none" strokeWidth="1.5" /><rect x="20" y="30" width="18" height="54" rx="2" className={P} /><rect x="44" y="22" width="18" height="8" rx="2" className={P2} /><rect x="68" y="22" width="18" height="22" rx="2" className={G} /><rect x="92" y="44" width="18" height="14" rx="2" className={P2} /><rect x="116" y="44" width="18" height="40" rx="2" className={P} /><path d="M38 30H44M62 22H68M86 44H92M110 44H116" className={LN2} strokeWidth="1" strokeDasharray="2 2" /></>),
  ranking: () => (<>{[110, 92, 74, 54, 36].map((w, i) => (<g key={i}><text x="16" y={21 + i * 15} className="fill-muted-foreground" fontSize="9">{i + 1}</text><rect x="28" y={13 + i * 15} width={w} height="10" rx="2" className={P} opacity={1 - i * 0.15} /></g>))}</>),
  cohort: () => heat(5, 6, true),
  eisenhower: () => (<>{[[16, 8, P], [82, 8, P2], [16, 49, P3], [82, 49, G]].map(([x, y, cls], i) => <rect key={i} x={x as number} y={y as number} width="62" height="38" rx="4" className={cls as string} />)}{[[24, 16, 34], [24, 24, 22], [90, 16, 28], [24, 57, 30], [90, 57, 24]].map(([x, y, w], i) => <rect key={i} x={x} y={y} width={w} height="4" rx="2" className="fill-card" opacity="0.85" />)}</>),
};

export const ChartPreview = ({ type, className }: { type: ChartType; className?: string }) => (
  <svg viewBox="0 0 160 96" className={className} aria-hidden="true" focusable="false">{DRAW[type]()}</svg>
);

const WIDTH = 240;
const GAP = 8;
const canPreview = () => typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine) and (min-width: 768px)").matches;

type Shown = { type: ChartType; menu: DOMRect };

/** The lines of the add-chart menu, plus a still preview card beside the menu that changes with the hovered or arrowed line. It is decoration only. */
export function AddChartItems({ onPick }: { onPick: (t: ChartType) => void }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [ok] = useState(canPreview);
  const place = (() => {
    if (!shown) return null;
    const m = shown.menu;
    const left = m.left - GAP - WIDTH >= GAP ? m.left - GAP - WIDTH : m.right + GAP;
    if (left + WIDTH > window.innerWidth - GAP) return null;
    return { left, top: Math.max(GAP, Math.min(m.top, window.innerHeight - 250 - GAP)) };
  })();
  return (
    <>
      {CHART_TYPES.map((t) => (
        <MenuItem
          key={t}
          onSelect={() => onPick(t)}
          onFocus={(e) => { if (ok) setShown({ type: t, menu: (e.currentTarget.closest("[role=menu]") ?? e.currentTarget).getBoundingClientRect() }); }}
        >
          {TYPE_LABELS[t]}
        </MenuItem>
      ))}
      {ok && shown && place && createPortal(
        <div aria-hidden="true" data-testid="chart-preview" style={{ left: place.left, top: place.top, width: WIDTH }} className="pointer-events-none fixed z-[61] rounded-pop bg-card p-3 shadow-pop">
          <ChartPreview type={shown.type} className="h-auto w-full rounded-lg bg-muted" />
          <div className="mt-2 text-[13px] font-medium">{TYPE_LABELS[shown.type]}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">{TYPE_HINTS[shown.type]}</div>
        </div>,
        document.body,
      )}
    </>
  );
}
