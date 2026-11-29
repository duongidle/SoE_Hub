import { existsSync, readFileSync } from "node:fs";
import ExcelJS from "exceljs";

/**
 * Sinh kế hoạch deal cho hệ thống test (design/du-lieu-he-thong-test.md mục 3). Hàm thuần, xác định (seed cố định): không đụng DB.
 * Phân bố (mùa vụ, tỉ lệ thắng, chu kỳ, quy mô, số đợt) tính lúc chạy từ file Excel thật trong examples/; không có giá trị nào của file nằm trong repo.
 * Tên khách, tên liên hệ, sale lấy từ bộ từ vựng ngoài repo (../SoE_hub_seed/vocab.json).
 */

// ------------------------------------------------------------------------------------------------ rng
export type Rng = () => number;
export const mulberry32 = (seed: number): Rng => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const rint = (r: Rng, a: number, b: number): number => a + Math.floor(r() * (b - a + 1));
const pick = <T>(r: Rng, a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
const wpick = <T>(r: Rng, a: readonly (readonly [T, number])[]): T => {
  const tot = a.reduce((s, x) => s + x[1], 0);
  let u = r() * tot;
  for (const [v, w] of a) { u -= w; if (u <= 0) return v; }
  return a[a.length - 1]![0];
};
const normal = (r: Rng): number => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const roundTo = (x: number, step: number): number => Math.round(x / step) * step;

// ------------------------------------------------------------------------------------------------ dates (UTC days, "YYYY-MM-DD")
export const dayNo = (iso: string): number => Math.floor(Date.parse(iso + "T00:00:00Z") / 86400000);
export const isoOf = (n: number): string => new Date(n * 86400000).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number): string => isoOf(dayNo(iso) + n);
export const monthOf = (iso: string): string => iso.slice(0, 7);
export const monthEnd = (ym: string): string => { const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return isoOf(Math.floor(Date.UTC(y, m, 0) / 86400000)); };
export const nextMonth = (ym: string): string => { const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return m === 12 ? (y + 1) + "-01" : y + "-" + String(m + 1).padStart(2, "0"); };
export const ascii = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");

// ------------------------------------------------------------------------------------------------ cấu hình ngoài repo
export interface PersonCfg { key: string; name: string; email: string; role: "manager" | "leader" | "user"; manager?: string; leader?: string; from: string; rate: number; win: number; size: number; isNew?: boolean; onboard?: { start: string; end: string } }
export interface PeopleFile { today: string; people: PersonCfg[] }
export interface PolicyCfg { policy_from: string; soe_rate: number; ps_pod_rate: number; ps_soe_share: [number, number]; lead_split: [number, number][]; rev_split: [number, number][]; ps_packages: [number, number, number] }
export interface Vocab { brandA: string[]; brandB: string[]; brandLatin: string[]; types: [string, number][]; industries: string[]; provinces: string[]; surnames: string[]; middlesM: string[]; middlesF: string[]; givenM: string[]; givenF: string[]; titles: string[]; notes: string[]; saleFirst: string[]; saleLast: string[]; banks: [string, string][] }
export const SEED_DIR_DEFAULT = new URL("../../../../../SoE_hub_seed/", import.meta.url).pathname;
export function loadSeedFile<T>(dir: string, name: string): T {
  const p = dir + name;
  if (!existsSync(p)) throw new Error("Thiếu file seed ngoài repo: " + p + " (xem design/du-lieu-he-thong-test.md mục 3; thư mục đặt bằng TEST_SYSTEM_SEED_DIR).");
  return JSON.parse(readFileSync(p, "utf8")) as T;
}

// ------------------------------------------------------------------------------------------------ hồ sơ phân bố từ file Excel thật
export interface PolicyRow { lead: "ML" | "SH"; level: string; perf: string; min: number | null; rate: number }
export interface Profile {
  season: number[]; podShare: number; psWithPodShare: number;
  pWon: { pod: number; ps: number }; lostOfLost: { pod: number; ps: number };
  cycle: { won: { pod: number[]; ps: number[] }; lost: { pod: number[]; ps: number[] }; disq: { pod: number[]; ps: number[] } };
  revenue: { pod: number[]; ps: number[] }; forecast: { pod: number[]; ps: number[] };
  payCount: [number, number][]; firstPct: number[]; psBands: [number, number, number];
}
const cellValue = (c: ExcelJS.Cell): unknown => {
  const v = c.value as unknown;
  if (v && typeof v === "object" && !(v instanceof Date)) {
    const o = v as { result?: unknown; richText?: { text: string }[]; text?: unknown };
    if ("result" in o) return o.result;
    if (o.richText) return o.richText.map((t) => t.text).join("");
    if ("text" in o) return o.text;
  }
  return v;
};
const toNum = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[,\s]/g, "").replace("%", ""));
  return Number.isFinite(n) ? n : null;
};
const toDate = (v: unknown): string | null => (v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const toStr = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim());

export async function readWorkbook(file: string): Promise<{ policy: PolicyRow[]; profile: Profile }> {
  if (!existsSync(file)) throw new Error("Không thấy file Excel thật: " + file + ". Phân bố deal lấy từ file này; dừng, không dựng dữ liệu bịa.");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const policy: PolicyRow[] = [];
  const seen = new Set<string>();
  const addPolicy = (lead: "ML" | "SH", level: unknown, perf: unknown, min: unknown, rate: unknown): void => {
    const l = toStr(level), p = toStr(perf), r = toNum(rate);
    if (!l || !/^Level \d$/.test(l) || !p || r === null || r <= 0) return;
    const k = lead + "|" + l + "|" + p;
    if (seen.has(k)) return;
    seen.add(k);
    policy.push({ lead, level: l, perf: p, min: toNum(min), rate: r });
  };
  const ml = wb.getWorksheet("BC-ML Com Policy"), sh = wb.getWorksheet("BC-SH Com Policy"), raw = wb.getWorksheet("Raw PODPS");
  if (!ml || !sh || !raw) throw new Error("File Excel thiếu sheet BC-ML Com Policy, BC-SH Com Policy hoặc Raw PODPS.");
  ml.eachRow((row) => addPolicy("ML", cellValue(row.getCell(3)), cellValue(row.getCell(4)), cellValue(row.getCell(5)), cellValue(row.getCell(6))));
  sh.eachRow((row) => addPolicy("SH", cellValue(row.getCell(2)), cellValue(row.getCell(3)), cellValue(row.getCell(4)), cellValue(row.getCell(5))));
  const col: Record<string, number> = {};
  raw.getRow(1).eachCell((c, i) => { col[String(cellValue(c) ?? "").replace(/\s+/g, " ").trim()] = i; });
  const need = (n: string): number => { const i = col[n]; if (!i) throw new Error('Raw PODPS thiếu cột "' + n + '".'); return i; };
  const ix = { service: need("Dịch vụ"), status: need("Trạng thái deal"), start: need("Ngày tiếp nhận"), forecast: need("Forecast Revenue"), revenue: need("Total Revenue (Non VAT)"), closing: need("Closing Day"), payCount: need("Số lần thanh toán"), payPct: need("% Thanh toán") };
  const seasonCnt = new Array<number>(12).fill(0);
  const n = { pod: { won: 0, lost: 0, disq: 0 }, ps: { won: 0, lost: 0, disq: 0 } };
  const cyc = { won: { pod: [] as number[], ps: [] as number[] }, lost: { pod: [] as number[], ps: [] as number[] }, disq: { pod: [] as number[], ps: [] as number[] } };
  const rev = { pod: [] as number[], ps: [] as number[] }, fc = { pod: [] as number[], ps: [] as number[] };
  const pc = new Map<number, number>();
  const pct: number[] = [];
  let podN = 0, psN = 0;
  raw.eachRow((row, rn) => {
    if (rn === 1) return;
    const g = (i: number): unknown => cellValue(row.getCell(i));
    const status = toStr(g(ix.status)), svc = toStr(g(ix.service));
    if (!status || !svc) return;
    const k = svc === "PS" ? "ps" : "pod";
    if (k === "pod") podN++; else psN++;
    const start = toDate(g(ix.start)), closing = toDate(g(ix.closing));
    if (start) seasonCnt[Number(start.slice(5, 7)) - 1]!++;
    const gap = start && closing ? dayNo(closing) - dayNo(start) : null;
    const f = toNum(g(ix.forecast)), r = toNum(g(ix.revenue));
    if (f && f > 0) fc[k].push(f);
    if (status === "Won") {
      n[k].won++;
      if (r && r > 0) rev[k].push(r);
      if (gap !== null && gap >= 1) cyc.won[k].push(gap);
      const c = toNum(g(ix.payCount)); if (c && c >= 1 && c <= 6) pc.set(Math.round(c), (pc.get(Math.round(c)) ?? 0) + 1);
      const p = toNum(g(ix.payPct)); if (p && p > 0 && p <= 1) pct.push(p);
    } else if (status === "Lost") { n[k].lost++; if (gap !== null && gap >= 1) cyc.lost[k].push(gap); }
    else if (status === "Disqualified") { n[k].disq++; if (gap !== null && gap >= 1) cyc.disq[k].push(gap); }
  });
  const avg = seasonCnt.reduce((a, b) => a + b, 0) / 12;
  const season = seasonCnt.map((c) => (c + avg * 0.6) / (avg * 1.6)); // làm mượt: mùa vụ của file nhưng không cực đoan
  const closedPod = n.pod.won + n.pod.lost + n.pod.disq, closedPs = n.ps.won + n.ps.lost + n.ps.disq;
  const small = rev.ps.filter((x) => x <= 20e6).length, mid = rev.ps.filter((x) => x > 20e6 && x <= 60e6).length, big = rev.ps.filter((x) => x > 60e6).length, tot = Math.max(1, small + mid + big);
  const profile: Profile = {
    season, podShare: podN / (podN + psN), psWithPodShare: 0.35,
    pWon: { pod: n.pod.won / Math.max(1, closedPod), ps: n.ps.won / Math.max(1, closedPs) },
    lostOfLost: { pod: n.pod.lost / Math.max(1, n.pod.lost + n.pod.disq), ps: n.ps.lost / Math.max(1, n.ps.lost + n.ps.disq) },
    cycle: cyc, revenue: rev, forecast: fc,
    payCount: [...pc.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k, v] as [number, number]),
    firstPct: pct, psBands: [small / tot, mid / tot, big / tot],
  };
  for (const k of ["pod", "ps"] as const) {
    if (!profile.cycle.won[k].length || !profile.revenue[k].length) throw new Error("File Excel thiếu đủ deal Won loại " + k + " để suy phân bố.");
    for (const o of ["lost", "disq"] as const) if (!profile.cycle[o][k].length) profile.cycle[o][k] = profile.cycle.won[k];
    if (!profile.forecast[k].length) profile.forecast[k] = profile.revenue[k];
  }
  return { policy, profile };
}

// ------------------------------------------------------------------------------------------------ kế hoạch deal
export type DealType = "POD bán mới" | "PS kèm POD" | "PS không kèm POD";
export type Outcome = "won" | "lost" | "disq" | "open" | "pending";
export interface Participant { key: string; role: "Leading" | "Associate" | "Advisor"; dt: number; com: number; deal: boolean }
export interface InstalmentPlan { seq: number; amount: number; due: string; paidOn: string | null }
export interface DealPlan {
  n: number; company: string; legal: string; tax: string; contract: string; type: DealType; owner: string; start: string; expected: string; forecast: number; clearForecast: boolean;
  sale: string; source?: "ML" | "SH"; level?: string; perf?: string; bant?: [string, string, string, string]; note: string;
  people: Participant[]; outcome: Outcome; closeOn: string | null; signOn: string | null; instalments: InstalmentPlan[];
  payer: string; account: string; bank: string; vat: number;
}
export interface PlanInput { people: PersonCfg[]; profile: Profile; vocab: Vocab; policy: PolicyCfg; combos: PolicyRow[]; today: string; target: number; seed: number }

const FIRST_MONTH = "2024-01";
/** Hiệu chỉnh tỉ lệ thắng: nhận dưới mức file thật vì deal mở trong seed (11%) ít hơn file (21%), nên Won/đã đóng thấp hơn để Won/mọi deal ≈ file. */
const WIN_SCALE = 0.88;
const monthsTo = (today: string): string[] => { const out: string[] = []; for (let m = FIRST_MONTH; m <= monthOf(today); m = nextMonth(m)) out.push(m); return out; };
const sample = (r: Rng, a: readonly number[]): number => a[Math.floor(r() * a.length)]!;
const q99 = (a: readonly number[]): number => [...a].sort((x, y) => x - y)[Math.max(0, Math.floor(a.length * 0.99) - 1)]!;

export function planDeals(inp: PlanInput): DealPlan[] {
  const { people, profile, vocab, policy, combos, today } = inp;
  const byKey = new Map(people.map((p) => [p.key, p]));
  const months = monthsTo(today);
  // 1. số deal của từng người từng tháng
  const weight = (p: PersonCfg, ym: string): number => {
    const first = p.from > ym + "-01" ? p.from : ym + "-01", last = monthEnd(ym) < today ? monthEnd(ym) : today;
    if (first > last || p.from > last) return 0;
    const frac = (dayNo(last) - dayNo(first) + 1) / (dayNo(monthEnd(ym)) - dayNo(ym + "-01") + 1);
    const since = (dayNo(ym + "-01") - dayNo(p.from)) / 30;
    const ramp = since >= 3 ? 1 : 0.4 + 0.6 * Math.max(0, since) / 3; // người mới lên dần trong 3 tháng
    return p.rate * profile.season[Number(ym.slice(5, 7)) - 1]! * ramp * frac;
  };
  const sumW = people.reduce((s, p) => s + months.reduce((t, m) => t + weight(p, m), 0), 0);
  let k = inp.target / sumW;
  let slots: { owner: string; ym: string }[] = [];
  for (let attempt = 0; attempt < 20; attempt++) {
    const r = mulberry32(inp.seed + attempt * 7919);
    slots = [];
    for (const p of people) for (const ym of months) {
      const lam = weight(p, ym) * k;
      if (lam <= 0) continue;
      const n = Math.max(0, Math.round(lam * (1 + 0.14 * normal(r))));
      for (let i = 0; i < n; i++) slots.push({ owner: p.key, ym });
    }
    if (slots.length >= inp.target) break;
    k *= 1.02;
  }
  // 2. ngày bắt đầu, sắp theo ngày
  const r = mulberry32(inp.seed ^ 0x5bd1e995);
  const pre = slots.map((s) => {
    const p = byKey.get(s.owner)!;
    const lo = p.from > s.ym + "-01" ? p.from : s.ym + "-01", hi = monthEnd(s.ym) < today ? monthEnd(s.ym) : today;
    let d = rint(r, dayNo(lo), dayNo(hi));
    for (let t = 0; t < 4 && [0, 6].includes(new Date(d * 86400000).getUTCDay()) && r() < 0.88; t++) d = rint(r, dayNo(lo), dayNo(hi)); // ít deal vào cuối tuần
    return { owner: s.owner, start: isoOf(d) };
  }).sort((a, b) => a.start.localeCompare(b.start) || a.owner.localeCompare(b.owner));

  // 3. thuộc tính từng deal
  const usedNames = new Set<string>();
  const taxUsed = new Set<string>();
  const wonPod = new Map<string, { company: string; legal: string; tax: string; payer: string; account: string; bank: string; closeOn: string }[]>();
  const saleOf = new Map<string, string[]>();
  const makeSale = (): string => ascii(pick(r, vocab.saleFirst)).toLowerCase() + "." + ascii(pick(r, vocab.saleLast)).toLowerCase() + "@base.vn";
  for (const p of people) saleOf.set(p.key, Array.from({ length: 6 }, makeSale));
  const makeCompany = (): string => {
    for (let t = 0; t < 50; t++) {
      const type = wpick(r, vocab.types);
      const brand = r() < 0.12 ? pick(r, vocab.brandLatin) : pick(r, vocab.brandA) + " " + pick(r, vocab.brandB);
      const ind = pick(r, vocab.industries);
      const form = r();
      let name = form < 0.55 ? type + " " + ind + " " + brand : form < 0.8 ? type + " " + brand + " " + ind.split(" ")[0] : type + " " + ind + " " + brand + " " + pick(r, vocab.provinces);
      name = name.replace(/\s+/g, " ").trim();
      if (!usedNames.has(name)) { usedNames.add(name); return name; }
    }
    const x = pick(r, vocab.brandA) + " " + pick(r, vocab.brandB) + " " + rint(r, 2, 99);
    usedNames.add(x);
    return "Công ty TNHH " + x;
  };
  const makeTax = (): string => { for (;;) { const t = "0" + String(rint(r, 100000000, 999999999)); if (!taxUsed.has(t)) { taxUsed.add(t); return t; } } };
  const makeContact = (): { name: string; title: string } => {
    const f = r() < 0.45;
    return { name: pick(r, vocab.surnames) + " " + pick(r, f ? vocab.middlesF : vocab.middlesM) + " " + pick(r, f ? vocab.givenF : vocab.givenM), title: pick(r, vocab.titles) };
  };
  const cycleOf = (o: "won" | "lost" | "disq", k2: "pod" | "ps"): number => Math.max(1, Math.round(sample(r, profile.cycle[o][k2]) * (0.8 + r() * 0.4)));
  // Quy mô deal lấy thẳng từ phân bố của file thật (lấy mẫu lại, lệch ±8%). Ngoại lệ trên P99 của file (vài deal tỉ) chỉ lấy hiếm, không lặp lại cả đuôi.
  const pools = (a: readonly number[]): { body: number[]; tail: number[] } => { const cut = q99(a); return { body: a.filter((x) => x <= cut), tail: a.filter((x) => x > cut) }; };
  const poolOf = { pod: pools(profile.revenue.pod), ps: pools(profile.revenue.ps), fpod: pools(profile.forecast.pod), fps: pools(profile.forecast.ps) };
  const draw = (p: { body: number[]; tail: number[] }): number => { const base = p.tail.length && r() < 0.004 ? pick(r, p.tail) : sample(r, p.body); const v = base * (0.92 + r() * 0.16); return v < 1e9 ? Math.max(5e6, roundTo(v, 100000)) : roundTo(v, 1000000); };
  const wonRevenue = (k2: "pod" | "ps"): number => draw(poolOf[k2]);
  const out: DealPlan[] = [];
  const members = (leaderKey: string): PersonCfg[] => people.filter((p) => p.leader === leaderKey);
  for (const [i, d] of pre.entries()) {
    const owner = byKey.get(d.owner)!;
    const start = d.start;
    const active = (p: PersonCfg): boolean => p.from <= start;
    // loại deal
    const isPod = r() < profile.podShare;
    let type: DealType = isPod ? "POD bán mới" : "PS không kèm POD";
    let reuse: { company: string; legal: string; tax: string; payer: string; account: string; bank: string } | null = null;
    if (!isPod && r() < profile.psWithPodShare) {
      const cand = (wonPod.get(owner.key) ?? []).filter((c) => c.closeOn <= start && dayNo(start) - dayNo(c.closeOn) <= 400);
      if (cand.length) { reuse = pick(r, cand); type = "PS kèm POD"; }
    }
    const kind: "pod" | "ps" = isPod ? "pod" : "ps";
    // kết cục
    const pWon = clamp(profile.pWon[kind] * owner.win * WIN_SCALE, 0.05, 0.85);
    const closedKind = r() < pWon ? "won" : r() < profile.lostOfLost[kind] ? "lost" : "disq";
    const gap = cycleOf(closedKind, kind);
    let closeOn: string | null = addDays(start, gap);
    let outcome: Outcome = closedKind;
    if (closeOn > today) { outcome = "open"; closeOn = null; }
    else if (outcome !== "won" && dayNo(today) - dayNo(start) > 200 && r() < 0.02) { outcome = r() < 0.6 ? "pending" : "open"; closeOn = null; } // vài deal tồn đọng như thật
    // tiền
    const wonRev = outcome === "won" ? wonRevenue(kind) : 0;
    const forecastRev = outcome === "won" ? roundTo(wonRev * (0.9 + r() * 0.25), 100000) : draw(kind === "ps" ? poolOf.fps : poolOf.fpod);
    // ngày dự kiến chốt
    let expected = addDays(start, Math.max(7, Math.round((closeOn ? gap : cycleOf("won", kind)) * (0.75 + r() * 0.6))));
    if (!closeOn && expected <= today) expected = addDays(today, rint(r, 3, 60));
    // khách hàng
    const company = reuse ? reuse.company : makeCompany();
    const tax = reuse ? reuse.tax : makeTax();
    const legal = reuse ? reuse.legal : r() < 0.88 ? company : company.replace(/^Công ty (TNHH|Cổ phần)/, "Công ty $1") + " - Chi nhánh " + pick(r, vocab.provinces);
    const payer = reuse ? reuse.payer : ascii(legal).toUpperCase();
    const account = reuse ? reuse.account : String(rint(r, 10000000, 99999999)) + String(rint(r, 1000, 9999));
    const bank = reuse ? reuse.bank : pick(r, vocab.banks)[0];
    const ct = makeContact();
    const note = r() < 0.7 ? pick(r, vocab.notes).replace("{c}", (r() < 0.5 ? "Anh " : "Chị ") + ct.name).replace("{t}", ct.title.toLowerCase()).replace("{n}", String(rint(r, 5, 80))) : "";
    // người tham gia
    const people_: Participant[] = [];
    if (kind === "ps") {
      const lo = policy.ps_soe_share[0], hi = policy.ps_soe_share[1];
      people_.push({ key: owner.key, role: "Leading", dt: 1, com: Math.round((lo + r() * (hi - lo)) * 20) / 20, deal: true });
    } else {
      const peers = owner.role === "user" ? people.filter((p) => p.key !== owner.key && active(p) && (p.leader === owner.leader)) : owner.role === "leader" ? members(owner.key).filter(active) : [];
      const assoc = peers.length && r() < 0.33 ? pick(r, peers) : null;
      if (assoc) {
        const [lc, ac] = pick(r, policy.lead_split), [lr, ar] = pick(r, policy.rev_split);
        people_.push({ key: owner.key, role: "Leading", dt: lr, com: lc, deal: true }, { key: assoc.key, role: "Associate", dt: ar, com: ac, deal: false });
      } else people_.push({ key: owner.key, role: "Leading", dt: 1, com: policy.soe_rate, deal: true });
      const boss = owner.role === "user" ? byKey.get(owner.leader!) : owner.role === "leader" ? byKey.get(owner.manager!) : null;
      if (boss && active(boss) && r() < (owner.role === "user" ? 0.3 : 0.22)) people_.push({ key: boss.key, role: "Advisor", dt: 0, com: 0, deal: false });
      const top = byKey.get("mgr");
      if (top && owner.role === "user" && top.key !== boss?.key && active(top) && r() < 0.06) people_.push({ key: top.key, role: "Advisor", dt: 0, com: 0, deal: false });
    }
    // chính sách com (POD)
    let source: "ML" | "SH" | undefined, level: string | undefined, perf: string | undefined;
    if (kind === "pod") {
      const basis = outcome === "won" ? wonRev : forecastRev;
      const ok = combos.filter((c) => (c.min ?? 0) <= basis);
      const row = ok.length ? pick(r, ok) : combos.reduce((a, b) => ((a.min ?? 0) <= (b.min ?? 0) ? a : b));
      source = row.lead; level = row.level; perf = row.perf;
    }
    let bant: [string, string, string, string] | undefined;
    if (kind === "pod" && r() < 0.75) {
      const sets: [string, string, string, string][] = outcome === "won" ? [["Có bằng chứng", "Có bằng chứng", "Có bằng chứng", "Có bằng chứng"], ["Có bằng chứng", "Chưa rõ", "Có bằng chứng", "Có bằng chứng"]] : outcome === "lost" || outcome === "disq" ? [["Chưa rõ", "Âm", "Chưa rõ", "Chưa rõ"], ["Có bằng chứng", "Chưa rõ", "Âm", "Chưa rõ"], ["Âm", "Chưa rõ", "Chưa rõ", "Âm"]] : [["Có bằng chứng", "Có bằng chứng", "Có bằng chứng", "Chưa rõ"], ["Chưa rõ", "Có bằng chứng", "Có bằng chứng", "Chưa rõ"], ["Có bằng chứng", "Chưa rõ", "Chưa rõ", "Chưa rõ"], ["Chưa rõ", "Âm", "Chưa rõ", "Chưa rõ"]];
      bant = pick(r, sets);
    }
    // thanh toán
    let signOn: string | null = null;
    const instalments: InstalmentPlan[] = [];
    const vat = r() < 0.4 ? 0.08 : 0.1;
    const plan = (total: number, first: string, count: number): void => {
      let pct1: number;
      if (count === 1) pct1 = 1;
      else if (count === 2) pct1 = r() < 0.5 ? 0.5 : clamp(sample(r, profile.firstPct.filter((x) => x < 1).length ? profile.firstPct.filter((x) => x < 1) : [0.5]), 0.3, 0.7);
      else if (count === 3) pct1 = 0.4;
      else pct1 = 0.25;
      const amounts: number[] = [];
      if (count === 1) amounts.push(total);
      else {
        const a1 = roundTo(total * pct1, 100000);
        amounts.push(a1);
        const rest = total - a1;
        for (let j = 1; j < count; j++) amounts.push(j === count - 1 ? total - amounts.reduce((s, x) => s + x, 0) : roundTo(rest / (count - 1), 100000));
      }
      let due = first;
      for (let j = 0; j < count; j++) {
        if (j > 0) due = addDays(due, wpick(r, [[30, 5], [45, 2], [60, 2], [90, 1]]));
        instalments.push({ seq: j + 1, amount: amounts[j]!, due, paidOn: null });
      }
    };
    if (outcome === "won") {
      const count = wpick(r, profile.payCount.length ? profile.payCount : [[1, 1]]);
      plan(wonRev, closeOn!, count);
      const sd = addDays(closeOn!, -rint(r, 2, 25));
      signOn = sd < start ? start : sd;
      // ngày tiền về của từng đợt: đợt đầu đúng ngày chốt; sau đó trễ vài ngày, hiếm khi trễ lâu
      instalments.forEach((x, j) => {
        const delay = j === 0 ? 0 : r() < 0.85 ? rint(r, 0, 3) : r() < 0.8 ? rint(r, 4, 14) : rint(r, 15, 40);
        const paid = addDays(x.due, delay);
        x.paidOn = paid <= today ? paid : null;
      });
    } else if ((outcome === "open" || outcome === "pending") && kind === "pod" && r() < 0.18 && dayNo(today) - dayNo(start) > 25) {
      // đã ký, chờ tiền về: đợt đầu có hạn quanh hôm nay (vài đợt quá hạn, phần lớn sắp đến hạn)
      const first = r() < 0.2 ? addDays(today, -rint(r, 3, 25)) : addDays(today, rint(r, 1, 45));
      const first2 = first < monthOf(today) + "-01" ? monthOf(today) + "-01" : first;
      plan(Math.min(forecastRev, 800e6), first2, wpick(r, [[1, 6], [2, 3], [3, 1]]));
      signOn = addDays(start, rint(r, 5, Math.max(5, Math.min(60, dayNo(today) - dayNo(start) - 2))));
      if (signOn > addDays(today, -1)) signOn = addDays(today, -1);
      if (signOn < start) signOn = start;
    }
    // như file thật: gần như chỉ deal thắng có doanh thu dự kiến; deal đang mở có khoảng nửa; deal thua thì sale thường xoá khi đóng
    const hasForecast = outcome === "won" ? r() < 0.96 : r() < 0.55;
    const contract = "HD-" + start.slice(2, 4) + start.slice(5, 7) + "-" + String(i + 1).padStart(4, "0");
    const pr: DealPlan = {
      n: i, company, legal, tax, contract, type, owner: owner.key, start, expected, forecast: hasForecast ? forecastRev : 0, clearForecast: !hasForecast ? false : (outcome === "lost" || outcome === "disq") && r() < 0.9, sale: pick(r, saleOf.get(owner.key)!),
      ...(source ? { source, level, perf } : {}), ...(bant ? { bant } : {}), note, people: people_, outcome, closeOn, signOn, instalments, payer, account, bank, vat,
    };
    out.push(pr);
    if (outcome === "won" && kind === "pod") { const arr = wonPod.get(owner.key) ?? []; arr.push({ company, legal, tax, payer, account, bank, closeOn: closeOn! }); wonPod.set(owner.key, arr); }
  }
  return out;
}
