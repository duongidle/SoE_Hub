import type { ReactNode } from "react";
import type { DecorId } from "@/lib/appearance";

/**
 * Seasonal decoration (V1.2-U18). Hand-drawn inline SVG, still (no motion), corner pieces only. Drawn in a layer BELOW the cards
 * (`ThemeDecor` in the shell, one place); the thumbnails of the Giao diện page draw the same pieces small via `--dw`.
 * No outside image, no icon font; colors are literals of the drawing (they are not UI tokens). Opacity: branches ~0.7, snow and petals ~0.3.
 */

const tau = Math.PI * 2;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** A five-petal flower with stamens: `r` is the outer radius. */
function Flower({ x, y, r, rot, petal, edge, heart, stamen }: { x: number; y: number; r: number; rot: number; petal: string; edge: string; heart: string; stamen: string }) {
  const pr = r * 0.44;
  const d = r - pr;
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      {[0, 1, 2, 3, 4].map((i) => <circle key={i} cx={r1(Math.sin((i * tau) / 5) * d)} cy={r1(-Math.cos((i * tau) / 5) * d)} r={r1(pr)} fill={petal} stroke={edge} strokeWidth={0.6} />)}
      <circle r={r1(r * 0.3)} fill={heart} />
      {[0, 1, 2, 3, 4, 5, 6].map((i) => {
        const a = (i * tau) / 7 + 0.3;
        const ex = r1(Math.sin(a) * r * 0.5);
        const ey = r1(-Math.cos(a) * r * 0.5);
        return <g key={i}><line x1={0} y1={0} x2={ex} y2={ey} stroke={stamen} strokeWidth={0.8} /><circle cx={ex} cy={ey} r={r1(r * 0.07)} fill={stamen} /></g>;
      })}
    </g>
  );
}

const BLOSSOM = [[246, 30, 16, 10], [205, 48, 19, 40], [163, 70, 15, 0], [160, 114, 17, 25], [118, 26, 14, 60], [88, 120, 18, 15], [50, 152, 14, 50]] as const;
const BUDS = [[190, 82, 5], [135, 94, 5], [104, 42, 4], [70, 136, 5], [28, 170, 4]] as const;

/** A blossom branch coming in from the top-right corner (300x220). Mai = yellow, đào = pink. */
function Blossom({ kind }: { kind: "mai" | "dao" }) {
  const mai = kind === "mai";
  const p = mai ? { petal: "#f6c026", edge: "#e0a410", heart: "#d97706", stamen: "#b45309", bud: "#f0b429" } : { petal: "#f7a8c4", edge: "#ef86ab", heart: "#d6336c", stamen: "#be185d", bud: "#f08db0" };
  return (
    <svg viewBox="0 0 300 220" aria-hidden focusable="false">
      <g fill="none" stroke="#7a5a3e" strokeLinecap="round" opacity={0.9}>
        <path d="M304 -4 C250 20 200 30 150 70 S60 140 18 176" strokeWidth={4.5} />
        <path d="M215 30 C200 60 190 85 163 112" strokeWidth={3} />
        <path d="M150 70 C140 44 125 34 106 20" strokeWidth={2.6} />
        <path d="M98 112 C85 98 66 98 46 104" strokeWidth={2.4} />
        <path d="M60 140 C58 150 54 156 48 160" strokeWidth={2} />
      </g>
      {BUDS.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill={p.bud} />)}
      {BLOSSOM.map(([x, y, r, rot], i) => <Flower key={i} x={x} y={y} r={r} rot={rot} {...p} />)}
    </svg>
  );
}

/** A pine branch with baubles, from the top-right corner (300x220). */
function Pine() {
  const P0 = [304, -4], P1 = [170, 30], P2 = [30, 176];
  const at = (t: number) => ({ x: (1 - t) ** 2 * P0[0]! + 2 * (1 - t) * t * P1[0]! + t * t * P2[0]!, y: (1 - t) ** 2 * P0[1]! + 2 * (1 - t) * t * P1[1]! + t * t * P2[1]! });
  const tan = (t: number) => { const dx = 2 * (1 - t) * (P1[0]! - P0[0]!) + 2 * t * (P2[0]! - P1[0]!); const dy = 2 * (1 - t) * (P1[1]! - P0[1]!) + 2 * t * (P2[1]! - P1[1]!); const l = Math.hypot(dx, dy); return { x: dx / l, y: dy / l }; };
  const needles: ReactNode[] = [];
  for (let i = 0, t = 0.05; t < 0.99; t += 0.04, i++) {
    const c = at(t), d = tan(t);
    const len = 30 * (1 - t * 0.35);
    for (const s of [-1, 1]) for (const a of [0.9, 1.5]) {
      const ang = Math.atan2(d.y, d.x) + s * a;
      const L = a === 0.9 ? len : len * 0.62;
      needles.push(<line key={`${i}${s}${a}`} x1={r1(c.x)} y1={r1(c.y)} x2={r1(c.x + Math.cos(ang) * L)} y2={r1(c.y + Math.sin(ang) * L)} stroke={i % 2 ? "#3f8a63" : "#2f6b4f"} />);
    }
  }
  const balls = [[0.3, "#c0392b"], [0.55, "#2f855a"], [0.8, "#c0392b"]] as const;
  return (
    <svg viewBox="0 0 300 220" aria-hidden focusable="false">
      <g strokeWidth={2.4} strokeLinecap="round" opacity={0.95}>{needles}</g>
      <path d="M304 -4 Q170 30 30 176" fill="none" stroke="#5b4636" strokeWidth={3.2} strokeLinecap="round" />
      {balls.map(([t, col], i) => {
        const c = at(t);
        const by = c.y + 30;
        return (
          <g key={i}>
            <line x1={r1(c.x)} y1={r1(c.y)} x2={r1(c.x)} y2={r1(by - 8)} stroke="#a78b5a" strokeWidth={1.2} />
            <rect x={r1(c.x - 3)} y={r1(by - 11)} width={6} height={4} rx={1} fill="#d4a93a" />
            <circle cx={r1(c.x)} cy={by} r={10} fill={col} />
            <circle cx={r1(c.x - 3.5)} cy={r1(by - 3.5)} r={2.6} fill="#fff" opacity={0.55} />
          </g>
        );
      })}
    </svg>
  );
}

/** A snowflake (units of 1 = half the arm length 10). */
function Flake({ x, y, s, rot }: { x: number; y: number; s: number; rot: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${s})`} stroke="#8fb0cc" strokeWidth={1.4 / s} strokeLinecap="round" fill="none">
      {[0, 60, 120].map((a) => <g key={a} transform={`rotate(${a})`}><line x1={-10} y1={0} x2={10} y2={0} /><path d="M-6 -3 L-8.5 0 L-6 3 M6 -3 L8.5 0 L6 3" /></g>)}
    </g>
  );
}
const FLAKES = [[3, 30, 8, 0], [7, 62, 5, 20], [4, 88, 6, 40], [93, 40, 6, 10], [96, 70, 8, 30], [90, 92, 5, 50], [50, 96, 5, 15], [30, 8, 5, 35], [70, 6, 6, 5]] as const;

/** Sparse pieces over the whole layer (percent of the width and height). */
function Scatter({ items, draw }: { items: readonly (readonly [number, number, number, number])[]; draw: (s: number, rot: number) => ReactNode }) {
  return (
    <>
      {items.map(([l, t, s, rot], i) => (
        <svg key={i} viewBox="-12 -12 24 24" aria-hidden focusable="false" className="absolute" style={{ left: `${l}%`, top: `${t}%`, width: `calc(var(--dw) * ${s * 0.012})`, opacity: 0.32 }}>{draw(1, rot)}</svg>
      ))}
    </>
  );
}
const Petal = ({ rot, fill }: { rot: number; fill: string }) => <g transform={`rotate(${rot})`}><path d="M0 -9 C7 -6 7 5 0 9 C-7 5 -7 -6 0 -9Z" fill={fill} /></g>;
const PETALS = [[5, 20, 7, 20], [95, 55, 8, 70], [6, 74, 6, 130], [92, 84, 7, 200], [45, 94, 6, 250]] as const;

const LEAF = "M0 -22 L5 -12 L14 -16 L11 -4 L22 -2 L13 6 L16 14 L4 11 L2 22 L-2 22 L-4 11 L-16 14 L-13 6 L-22 -2 L-11 -4 L-14 -16 L-5 -12Z";
function Leaf({ x, y, s, rot, fill }: { x: number; y: number; s: number; rot: number; fill: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot}) scale(${s})`}>
      <path d={LEAF} fill={fill} stroke="#00000022" strokeWidth={0.6} />
      <path d="M0 -14 L0 24 M0 4 L-9 -4 M0 4 L9 -4" stroke="#ffffff55" strokeWidth={0.9} fill="none" />
    </g>
  );
}
const LEAF_COL = ["#d9531e", "#e8a33d", "#b83a1b", "#c9871f"] as const;
const LEAVES_A = [[250, 40, 1.15, 20, 0], [205, 78, 0.9, -30, 1], [262, 108, 0.8, 60, 2], [170, 36, 0.7, 100, 3], [226, 150, 0.7, 10, 1]] as const;

function Lantern({ x, w, h, body, trim }: { x: number; w: number; h: number; body: string; trim: string }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <line x1={0} y1={0} x2={0} y2={h} stroke="#a78b5a" strokeWidth={1.2} />
      <rect x={-w * 0.3} y={h} width={w * 0.6} height={5} rx={2} fill={trim} />
      <ellipse cx={0} cy={h + 5 + w * 0.5} rx={w / 2} ry={w * 0.5} fill={body} />
      <path d={`M0 ${h + 5} C${w * 0.28} ${h + 5 + w * 0.2} ${w * 0.28} ${h + 5 + w * 0.8} 0 ${h + 5 + w}M0 ${h + 5} C${-w * 0.28} ${h + 5 + w * 0.2} ${-w * 0.28} ${h + 5 + w * 0.8} 0 ${h + 5 + w}`} stroke={trim} strokeWidth={1.2} fill="none" opacity={0.7} />
      <rect x={-w * 0.3} y={h + 5 + w} width={w * 0.6} height={5} rx={2} fill={trim} />
      <path d={`M${-w * 0.15} ${h + 10 + w} v${w * 0.35} M0 ${h + 10 + w} v${w * 0.45} M${w * 0.15} ${h + 10 + w} v${w * 0.35}`} stroke={trim} strokeWidth={1.4} strokeLinecap="round" />
    </g>
  );
}

const corner = "absolute bottom-0 right-0 w-[var(--dw)] scale-y-[-1]";
const cornerBL = "absolute bottom-0 left-0 w-[var(--dw)] rotate-180";

/** The drawing of one concept. The parent sets `--dw` (width of a corner piece) and clips it. */
export function DecorArt({ id }: { id: DecorId }) {
  switch (id) {
    case "noel":
      return (
        <>
          <div className={corner} style={{ opacity: 0.8 }}><Pine /></div>
          <div style={{ opacity: 0.4 }}><Scatter items={FLAKES} draw={(s, rot) => <Flake x={0} y={0} s={s * 0.9} rot={rot} />} /></div>
        </>
      );
    case "tet":
      return (
        <>
          <div className={corner} style={{ opacity: 0.75 }}><Blossom kind="mai" /></div>
          <div className={cornerBL} style={{ opacity: 0.75 }}><Blossom kind="dao" /></div>
          <Scatter items={PETALS} draw={(_, rot) => <Petal rot={rot} fill={rot % 2 ? "#f7a8c4" : "#f6c026"} />} />
        </>
      );
    case "trung_thu":
      return (
        <>
          <svg viewBox="0 0 150 230" aria-hidden focusable="false" className="absolute bottom-0 right-0" style={{ width: "calc(var(--dw) * 0.6)", opacity: 0.8 }}>
            <path d="M154 30 C120 20 80 14 24 34" fill="none" stroke="#7a5a3e" strokeWidth={3.2} strokeLinecap="round" />
            <g transform="translate(0 22)">
              <Lantern x={102} w={46} h={20} body="#d9482b" trim="#d4a93a" />
              <Lantern x={46} w={32} h={50} body="#f2a33a" trim="#b9892a" />
            </g>
          </svg>
          <svg viewBox="0 0 80 80" aria-hidden focusable="false" className="absolute bottom-0 left-0" style={{ width: "calc(var(--dw) * 0.5)", opacity: 0.6 }}>
            <path d="M52 8 A30 30 0 1 0 52 72 A24 24 0 1 1 52 8Z" fill="#f2d98a" />
          </svg>
        </>
      );
    case "thu":
      return (
        <>
          <svg viewBox="0 0 300 200" aria-hidden focusable="false" className={corner} style={{ opacity: 0.75 }}>{LEAVES_A.map(([x, y, s, rot, c], i) => <Leaf key={i} x={x} y={y} s={s} rot={rot} fill={LEAF_COL[c]} />)}</svg>
          <svg viewBox="0 0 300 200" aria-hidden focusable="false" className={cornerBL} style={{ opacity: 0.7 }}>{LEAVES_A.slice(0, 4).map(([x, y, s, rot, c], i) => <Leaf key={i} x={x} y={y} s={s} rot={rot} fill={LEAF_COL[(c + 2) % 4]!} />)}</svg>
        </>
      );
  }
}
