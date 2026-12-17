// Drawn pieces of the Tết look of SoE Play (design module14, 14I): peach and apricot branches, lanterns, red envelopes, auspicious clouds, falling petals.
// Hand-written SVG, no outside picture. Corner pieces only; the layer sits BELOW the screen content and takes no clicks. Sizes come from `--u` (set per screen in decor.css).
import "./decor.css";
import { themeOf } from "./theme";

const tau = Math.PI * 2;
const r1 = (n: number) => Math.round(n * 10) / 10;

function Flower({ x, y, r, rot, petal, edge, heart }: { x: number; y: number; r: number; rot: number; petal: string; edge: string; heart: string }) {
  const pr = r * 0.46;
  const d = r - pr;
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      {[0, 1, 2, 3, 4].map((i) => <circle key={i} cx={r1(Math.sin((i * tau) / 5) * d)} cy={r1(-Math.cos((i * tau) / 5) * d)} r={r1(pr)} fill={petal} stroke={edge} strokeWidth={0.7} />)}
      <circle r={r1(r * 0.3)} fill={heart} />
      {[0, 1, 2, 3, 4].map((i) => <circle key={i} cx={r1(Math.sin((i * tau) / 5 + 0.6) * r * 0.5)} cy={r1(-Math.cos((i * tau) / 5 + 0.6) * r * 0.5)} r={r1(r * 0.07)} fill="#fde68a" />)}
    </g>
  );
}

const FLOWERS = [[168, 112, 11, 10], [132, 92, 13, 40], [96, 78, 10, 0], [112, 52, 12, 25], [66, 40, 9, 60], [48, 66, 12, 15], [24, 22, 9, 30]] as const;
const BUDS = [[150, 70, 4], [82, 100, 4], [38, 40, 3.5], [10, 52, 3.5]] as const;

/** A branch coming in from the top-left corner (viewBox 200x140). Đào = pink, mai = yellow. */
function Branch({ kind }: { kind: "dao" | "mai" }) {
  const p = kind === "dao" ? { petal: "#fbb6ce", edge: "#f472b6", heart: "#db2777", bud: "#f472b6" } : { petal: "#fcd34d", edge: "#f59e0b", heart: "#b45309", bud: "#f59e0b" };
  return (
    <svg viewBox="0 0 200 140" aria-hidden focusable="false">
      <g fill="none" stroke="#5b3a29" strokeLinecap="round">
        <path d="M-4 6 C40 14 80 40 124 92 S168 112 176 118" strokeWidth={5} />
        <path d="M60 28 C80 24 100 40 112 52" strokeWidth={3} />
        <path d="M44 22 C40 40 44 52 48 66" strokeWidth={2.4} />
        <path d="M96 66 C100 74 98 84 96 78" strokeWidth={2.2} />
        <path d="M120 88 C134 84 140 90 150 70" strokeWidth={2.4} />
        <path d="M30 14 C28 20 26 22 24 22" strokeWidth={2} />
        <path d="M70 52 C76 70 80 90 82 100" strokeWidth={2.2} />
      </g>
      {BUDS.map(([x, y, r]) => <circle key={`${x}${y}`} cx={x} cy={y} r={r} fill={p.bud} />)}
      {FLOWERS.map(([x, y, r, rot]) => <Flower key={`${x}${y}`} x={x} y={y} r={r} rot={rot} petal={p.petal} edge={p.edge} heart={p.heart} />)}
    </svg>
  );
}

function Lantern() {
  return (
    <svg viewBox="0 0 60 110" aria-hidden focusable="false">
      <line x1="30" y1="0" x2="30" y2="20" stroke="#f59e0b" strokeWidth={2} />
      <rect x="20" y="18" width="20" height="7" rx="2" fill="#f59e0b" />
      <ellipse cx="30" cy="52" rx="26" ry="28" fill="#dc2626" stroke="#fbbf24" strokeWidth={2} />
      <path d="M30 24 C14 36 14 68 30 80 M30 24 C46 36 46 68 30 80" fill="none" stroke="#fbbf24" strokeWidth={1.6} opacity={0.8} />
      <rect x="20" y="78" width="20" height="7" rx="2" fill="#f59e0b" />
      <path d="M30 85 V104 M24 85 L22 102 M36 85 L38 102" stroke="#fbbf24" strokeWidth={2.2} strokeLinecap="round" />
      <circle cx="30" cy="52" r="8" fill="#fbbf24" />
      <path d="M26 52h8M30 48v8" stroke="#dc2626" strokeWidth={2} />
    </svg>
  );
}

function Envelopes() {
  return (
    <svg viewBox="0 0 150 120" aria-hidden focusable="false">
      <g transform="rotate(-14 50 70)">
        <rect x="14" y="26" width="62" height="86" rx="6" fill="#dc2626" stroke="#fbbf24" strokeWidth={2} />
        <path d="M14 48 Q45 70 76 48" fill="none" stroke="#fbbf24" strokeWidth={2} />
        <circle cx="45" cy="76" r="12" fill="#fbbf24" />
        <path d="M40 76h10M45 71v10" stroke="#b91c1c" strokeWidth={2.2} />
      </g>
      <g transform="rotate(10 105 70)">
        <rect x="76" y="12" width="56" height="80" rx="6" fill="#ef4444" stroke="#fcd34d" strokeWidth={2} />
        <path d="M76 32 Q104 52 132 32" fill="none" stroke="#fcd34d" strokeWidth={2} />
        <circle cx="104" cy="58" r="11" fill="#fcd34d" />
        <path d="M99 58h10M104 53v10" stroke="#b91c1c" strokeWidth={2.2} />
      </g>
    </svg>
  );
}

function Cloud() {
  return (
    <svg viewBox="0 0 220 90" aria-hidden focusable="false">
      <g fill="none" stroke="#fcd34d" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" opacity={0.85}>
        <path d="M8 74 C8 56 24 54 32 60 C30 42 52 34 62 46 C66 28 94 26 100 44 C114 36 132 46 128 62 C142 60 150 72 140 78 Z" />
        <path d="M62 46 C56 52 58 60 66 60 C72 60 74 54 70 52" />
        <path d="M100 44 C94 50 96 58 104 58" />
        <path d="M150 70 C162 62 176 64 180 72 C190 66 206 70 206 80" />
      </g>
    </svg>
  );
}

const PETALS = [[8, 0, 17, 9], [20, 5, 21, 11], [33, 11, 19, 8], [46, 2, 23, 10], [58, 8, 18, 12], [70, 14, 22, 9], [82, 4, 20, 11], [93, 9, 24, 8]] as const;

/** The layer behind a screen. Nothing for a theme without drawings. `mini` = the two branches only (the preview tile of the theme box). */
export function ThemeDecor({ theme, mini }: { theme: string | null | undefined; mini?: boolean }) {
  if (!themeOf(theme).decor) return null;
  return (
    <div className={mini ? "gd gd-mini" : "gd"} aria-hidden data-testid="theme-decor">
      <span className="gd-dao"><Branch kind="dao" /></span>
      <span className="gd-mai"><Branch kind="mai" /></span>
      {!mini && (
        <>
          <span className="gd-low"><Branch kind="mai" /></span>
          <span className="gd-lan gd-lan-l"><Lantern /></span>
          <span className="gd-lan gd-lan-r"><Lantern /></span>
          <span className="gd-env"><Envelopes /></span>
          <span className="gd-cloud"><Cloud /></span>
          {PETALS.map(([left, delay, dur, size], i) => <i key={i} className="gd-p" style={{ left: `${left}%`, animationDelay: `-${delay}s`, animationDuration: `${dur}s`, width: `calc(var(--u) * ${size / 10})`, height: `calc(var(--u) * ${size / 10})` }} />)}
        </>
      )}
    </div>
  );
}
