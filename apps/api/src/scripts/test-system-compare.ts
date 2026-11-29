import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { SEED_DIR_DEFAULT, dayNo, loadSeedFile, planDeals, readWorkbook, type DealPlan, type PeopleFile, type PolicyCfg, type Vocab } from "./test-system-gen";

/** So sánh phân bố file Excel thật với kế hoạch seed (pnpm --filter @soe/api tsx src/scripts/test-system-compare.ts [--target N]). Chỉ in, không đụng DB. */
const FILE = fileURLToPath(new URL("../../../../examples/Quản lý Deal SoE (Dương TVD).xlsx", import.meta.url));
const arg = (n: string): string | undefined => { const i = process.argv.indexOf("--" + n); return i >= 0 ? process.argv[i + 1] : undefined; };
const q = (a: number[], p: number): number => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))]! : 0; };
const mean = (a: number[]): number => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const m = (x: number): string => (x / 1e6).toFixed(0) + "tr";
const pc = (x: number): string => (x * 100).toFixed(0) + "%";
const SEED_DIR = (arg("seed-dir") ?? SEED_DIR_DEFAULT).replace(/\/?$/, "/");
const people = loadSeedFile<PeopleFile>(SEED_DIR, "people.json");
const policy = loadSeedFile<PolicyCfg>(SEED_DIR, "policy.json");
const vocab = loadSeedFile<Vocab>(SEED_DIR, "vocab.json");
const { policy: combos, profile } = await readWorkbook(FILE);
const plans = planDeals({ people: people.people, profile, vocab, policy, combos, today: people.today, target: Number(arg("target") ?? 5300), seed: 20261129 });

// ---- file thật
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(FILE);
const raw = wb.getWorksheet("Raw PODPS")!;
const col: Record<string, number> = {};
raw.getRow(1).eachCell((c, i) => { col[String(c.value).replace(/\s+/g, " ").trim()] = i; });
const v = (r: ExcelJS.Row, n: string): unknown => { const x = r.getCell(col[n]!).value as unknown; return x && typeof x === "object" && !(x instanceof Date) ? ((x as { result?: unknown }).result ?? (x as { text?: unknown }).text) : x; };
const num = (x: unknown): number | null => { const n = typeof x === "number" ? x : Number(String(x ?? "").replace(/[,\s%]/g, "")); return x !== null && x !== "" && x !== undefined && Number.isFinite(n) ? n : null; };
interface R { soe: string; svc: "pod" | "ps"; st: string; start: Date | null; close: Date | null; rev: number | null; pays: number | null }
const real: R[] = [];
raw.eachRow((r, n) => {
  if (n === 1) return;
  const st = String(v(r, "Trạng thái deal") ?? ""); if (!st) return;
  const s = v(r, "Ngày tiếp nhận"), c = v(r, "Closing Day");
  real.push({ soe: String(v(r, "SoE") ?? "-"), svc: v(r, "Dịch vụ") === "PS" ? "ps" : "pod", st, start: s instanceof Date ? s : null, close: c instanceof Date ? c : null, rev: num(v(r, "Total Revenue (Non VAT)")), pays: num(v(r, "Số lần thanh toán")) });
});
const yrs = (d: Date | null): number | null => (d ? d.getUTCFullYear() : null);
const outcome = (list: { st: string }[]): string => { const t = list.length || 1; const c = (s: string): number => list.filter((x) => x.st === s).length; const closed = c("Won") + c("Lost") + c("Disqualified"); return "n=" + list.length + " Won " + pc(c("Won") / t) + " Lost " + pc(c("Lost") / t) + " Disq " + pc(c("Disqualified") / t) + " mở " + pc(c("Processing") / t) + " | Won/đã đóng " + pc(c("Won") / Math.max(1, closed)); };
const out: string[] = [];
const L = (s: string): void => { out.push(s); };
L("== Kết cục (tỉ lệ trên mọi deal) ==");
L("THẬT  mọi loại: " + outcome(real)); 
const seedOut = (list: DealPlan[]): string => { const t = list.length || 1; const c = (s: string): number => list.filter((x) => x.outcome === s).length; return "n=" + list.length + " Won " + pc(c("won") / t) + " Lost " + pc(c("lost") / t) + " Disq " + pc(c("disq") / t) + " mở " + pc((c("open") + c("pending")) / t) + " | Won/đã đóng " + pc(c("won") / Math.max(1, c("won") + c("lost") + c("disq"))); };
L("SEED  mọi loại: " + seedOut(plans));
for (const k of ["pod", "ps"] as const) { L("THẬT  " + k + ": " + outcome(real.filter((x) => x.svc === k))); L("SEED  " + k + ": " + seedOut(plans.filter((x) => (x.type === "POD bán mới") === (k === "pod")))); }
L("== Giá trị deal Won (chưa VAT): trung vị / trung bình / P90 / max ==");
const wonSeed = (k: "pod" | "ps"): number[] => plans.filter((x) => x.outcome === "won" && (x.type === "POD bán mới") === (k === "pod")).map((x) => x.instalments.reduce((s, i) => s + i.amount, 0));
for (const k of ["pod", "ps"] as const) {
  const a = real.filter((x) => x.svc === k && x.st === "Won" && x.rev).map((x) => x.rev!), b = wonSeed(k);
  L("THẬT  " + k + ": " + m(q(a, 0.5)) + " / " + m(mean(a)) + " / " + m(q(a, 0.9)) + " / " + m(Math.max(...a)) + " (n=" + a.length + ")");
  L("SEED  " + k + ": " + m(q(b, 0.5)) + " / " + m(mean(b)) + " / " + m(q(b, 0.9)) + " / " + m(Math.max(...b)) + " (n=" + b.length + ")");
}
L("== Chu kỳ deal (ngày từ nhận đến đóng): trung vị / P75 ==");
for (const st of ["Won", "Lost", "Disqualified"] as const) {
  const a = real.filter((x) => x.st === st && x.start && x.close && +x.close >= +x.start).map((x) => (+x.close! - +x.start!) / 864e5);
  const b = plans.filter((x) => x.outcome === (st === "Won" ? "won" : st === "Lost" ? "lost" : "disq") && x.closeOn).map((x) => dayNo(x.closeOn!) - dayNo(x.start));
  L(st + "  THẬT " + q(a, 0.5).toFixed(0) + " / " + q(a, 0.75).toFixed(0) + "  SEED " + q(b, 0.5).toFixed(0) + " / " + q(b, 0.75).toFixed(0));
}
L("== Số đợt thanh toán của deal Won ==");
const cnt = (a: number[]): string => [1, 2, 3, 4].map((n) => n + ":" + pc(a.filter((x) => x === n).length / Math.max(1, a.length))).join(" ");
L("THẬT  " + cnt(real.filter((x) => x.st === "Won" && x.pays).map((x) => x.pays!)));
L("SEED  " + cnt(plans.filter((x) => x.outcome === "won").map((x) => x.instalments.length)));
L("== Theo người-năm: số deal nhận / số deal Won (theo năm đóng) / doanh thu Won (chưa VAT, SoE chính 100%) ==");
for (const soe of [...new Set(real.map((x) => x.soe))].filter((s) => real.filter((x) => x.soe === s).length >= 40)) for (const y of [2022, 2023, 2024, 2025, 2026]) {
  const a = real.filter((x) => x.soe === soe && yrs(x.start) === y), w = real.filter((x) => x.soe === soe && x.st === "Won" && yrs(x.close) === y);
  if (a.length || w.length) L("THẬT  " + soe.padEnd(13) + y + ": nhận " + String(a.length).padStart(3) + "  Won " + String(w.length).padStart(3) + "  doanh thu " + m(w.reduce((s, x) => s + (x.rev ?? 0), 0)));
}
const rate = (d: DealPlan): number => (d.type === "POD bán mới" ? combos.find((x) => x.lead === d.source && x.level === d.level && x.perf === d.perf)!.rate : policy.ps_pod_rate);
for (const p of people.people) for (const y of ["2024", "2025", "2026"]) {
  const a = plans.filter((x) => x.owner === p.key && x.start.startsWith(y));
  let rev = 0, com = 0, won = 0;
  for (const d of plans) { const me = d.people.find((x) => x.key === p.key); if (!me) continue; for (const i of d.instalments) if (i.paidOn?.startsWith(y)) { rev += i.amount * me.dt; com += i.amount * rate(d) * me.com; } if (d.outcome === "won" && d.closeOn?.startsWith(y) && d.owner === p.key) won++; }
  if (a.length || rev) L("SEED  " + p.name.padEnd(13) + y + ": nhận " + String(a.length).padStart(3) + "  Won " + String(won).padStart(3) + "  doanh thu " + m(rev) + "  com " + m(com));
}
const mr = mean(combos.map((c) => c.rate));
L("Ước com từ file thật (doanh thu Won POD × tỉ lệ com sale trung bình " + pc(mr) + " × 20% + PS × 25% × 45%): " + m(real.filter((x) => x.st === "Won" && x.rev).reduce((s, x) => s + (x.svc === "pod" ? x.rev! * mr * 0.2 : x.rev! * 0.25 * 0.45), 0)) + " trên doanh thu " + m(real.filter((x) => x.st === "Won" && x.rev).reduce((s, x) => s + x.rev!, 0)) + " (toàn file ~5 năm)");
L("Seed: com " + m(plans.reduce((s, d) => s + d.instalments.filter((i) => i.paidOn).reduce((t, i) => t + i.amount * rate(d) * d.people.reduce((u, p) => u + p.com, 0), 0), 0)) + " trên doanh thu " + m(plans.reduce((s, d) => s + d.instalments.filter((i) => i.paidOn).reduce((t, i) => t + i.amount, 0), 0)));
console.log(out.join("\n"));
