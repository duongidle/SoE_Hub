import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import ExcelJS from "exceljs";
import { sql } from "drizzle-orm";
import { ensureSamplePlan, FORM_SPECS, MOCKUP_CRITERIA, samplePlan } from "../../modules/onboarding/sample";
import { quizConfig } from "../demo-onboarding";
import { EXAMPLES, REPO_PARENT, addDays, backdate, hhmm, log, pick, readJson, rint, shuffle, wdayOf, type Call, type Env } from "./common";

/**
 * Onboarding đã hoàn thành của Dương Trần, Linh Nguyễn, Phúc Đào (design/du-lieu-he-thong-test.md mục 4).
 * Mọi thao tác đi qua lệnh của hệ thống (gắn lộ trình, tick, nộp form, chấm bài, xác nhận checkpoint, chốt đánh giá cuối); chỉ mốc thời gian
 * (ngày tạo dòng, ngày tick, ngày chấm, ngày kết thúc) được đặt lại bằng SQL về đúng mốc lịch sử.
 * Nội dung bài làm: sheet "Bài thu hoạch on-job" và "QnA" của file lộ trình thật (đọc lúc chạy), kho bài viết ngoài repo ../SoE_hub_seed/onboarding/.
 */
const SCORE_COLUMNS = ["Điểm", "Điểm tối đa", "Kết quả", "Lần làm", "Người chấm", "Ngày chấm"];
const PLAN_NAME = "Lộ trình onboard SoE";
const QNA_PER_WEEK = [10, 13, 13, 13, 10, 15, 15, 20];
const ONJOB_PER_WEEK = [2, 3, 3, 4, 3, 3, 4, 7, 4];
const ONB_FILE = EXAMPLES + "Lộ trình onboard Dương.xlsx";
const TEST_FILE = REPO_PARENT + "SoE_hub_demo-test.json";

type Q = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface TestQ { t: "s" | "m" | "e"; q: string; o?: string[]; k?: number[] }
interface TestFile { title: string; sections: { name: string; info?: string; desc?: string; questions: TestQ[] }[] }
interface Pack {
  tests: { test1: TestFile; test3: TestFile };
  onjob: string[][];
  daily: { onboarding: { weeks: { a: string[]; b: string[]; c: string[]; d: string[] }[] } };
  comments: { qna_leader: string[]; onjob_leader: string[]; mockup_strong: string[]; mockup_improve: string[]; final: Record<string, string>; review_note: string[] };
}

const cellValue = (c: ExcelJS.Cell): unknown => {
  const v = c.value as unknown;
  if (v && typeof v === "object" && !(v instanceof Date)) { const o = v as { result?: unknown; richText?: { text: string }[]; text?: unknown }; if ("result" in o) return o.result; if (o.richText) return o.richText.map((t) => t.text).join(""); if ("text" in o) return o.text; }
  return v;
};
const str = (v: unknown): string => (v === null || v === undefined ? "" : String(v).normalize("NFC").trim());
const isoDate = (v: unknown): string | null => (v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

async function readSheets(): Promise<{ onjob: { answers: string[] }[]; qna: { app: string; question: string; answer: string; wd: number }[] }> {
  if (!existsSync(ONB_FILE)) throw new Error("Thiếu file " + ONB_FILE);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(ONB_FILE);
  const a = wb.getWorksheet("Bài thu hoạch on-job")!, b = wb.getWorksheet("QnA")!;
  const onjob: { date: string; answers: string[] }[] = [];
  a.eachRow((row, n) => { if (n === 1) return; const date = isoDate(cellValue(row.getCell(2))); if (!date) return; const answers = [3, 4, 5, 6].map((i) => str(cellValue(row.getCell(i)))); if (answers.every((x) => !x)) return; onjob.push({ date, answers }); });
  const qna: { date: string; app: string; question: string; answer: string }[] = [];
  b.eachRow((row, n) => { if (n === 1) return; const date = isoDate(cellValue(row.getCell(2))); const question = str(cellValue(row.getCell(4))); if (!date || !question) return; qna.push({ date, app: str(cellValue(row.getCell(3))), question, answer: str(cellValue(row.getCell(5))) }); });
  onjob.sort((x, y) => x.date.localeCompare(y.date)); qna.sort((x, y) => x.date.localeCompare(y.date));
  return { onjob: onjob.map((x) => ({ answers: x.answers })), qna: qna.map((x) => ({ app: x.app, question: x.question, answer: x.answer, wd: wdayOf(x.date) })) };
}

/** Đáp án cho một bài kiểm tra: đúng hết, trừ `miss` câu chọn sai; câu tự luận là đường dẫn video. */
function answersFor(config: Q, r: () => number, miss: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const qs: Q[] = [];
  for (const g of config.blocks as Q[]) for (const b of (g.blocks ?? []) as Q[]) if (b.type === "question") qs.push(b);
  const choice = qs.filter((x) => x.options?.length);
  const wrong = new Set(shuffle(r, choice.map((x) => x.id as string)).slice(0, miss));
  for (const x of qs) {
    if (x.rubric?.length) { out[x.id] = "https://drive.google.com/file/d/" + Array.from({ length: 33 }, () => "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-"[Math.floor(r() * 64)]).join("") + "/view?usp=sharing"; continue; }
    if (!x.options?.length) continue;
    const labels = (x.options as { label: string }[]).map((o) => o.label);
    const right = x.input === "single_select" ? [x.answer as string] : (x.answer as string[]);
    if (!wrong.has(x.id)) { out[x.id] = x.input === "single_select" ? right[0] : right; continue; }
    const others = labels.filter((l) => !right.includes(l));
    if (x.input === "single_select") out[x.id] = pick(r, others);
    else out[x.id] = right.length > 1 ? right.slice(1) : [...right, pick(r, others)];
  }
  return out;
}

interface Stamp { rowId?: string | null; respId?: string | null; at: string; upd?: string }
export async function seedOnboarding(e: Env): Promise<void> {
  const pack = { tests: readJson<Pack["tests"]>("onboarding/tests.json"), onjob: readJson<Pack["onjob"]>("onboarding/onjob.json"), daily: readJson<Pack["daily"]>("onboarding/daily.json"), comments: readJson<Pack["comments"]>("onboarding/comments.json") };
  const work: TestFile = JSON.parse((await import("node:fs")).readFileSync(TEST_FILE, "utf8"));
  work.title = work.title.normalize("NFC");
  const sheets = await readSheets();
  const staffInfo = e.people.filter((p) => p.onboard);
  for (const k of ["mgr", "ld1", "ld2", "ld3"]) await ensureSamplePlan(e.db, e.c.executor, e.ids[k]!); // lộ trình chuẩn của mọi Manager và Leader
  for (const leaderKey of ["mgr", "ld1", "ld2", "ld3"]) {
    const L = e.call(leaderKey), lid = e.ids[leaderKey]!;
    await ensureSamplePlan(e.db, e.c.executor, lid);
    const hub = ((await e.db.execute(sql`SELECT id FROM dh_datahubs WHERE /*scope:system*/ owner_id = ${lid}::uuid AND name = 'Onboarding' AND deleted_at IS NULL`)).rows[0] as { id: string }).id;
    const forms = async () => (await e.db.execute(sql`SELECT f.id, f.name, f.code, f.table_id FROM forms f JOIN dh_tables t ON t.id = f.table_id WHERE /*scope:system*/ f.owner_id = ${lid}::uuid AND t.datahub_id = ${hub}::uuid AND f.deleted_at IS NULL ORDER BY f.created_at`)).rows as { id: string; name: string; code: string; table_id: string }[];
    let have = await forms();
    const formOf = (n: string) => have.find((f) => f.name === n);
    // 1. ba bài kiểm tra thật (thay ba form kiểm tra rỗng của lộ trình chuẩn)
    const quiz: Record<string, { id: string; config: Q }> = {};
    for (const [key, file] of [["test1", pack.tests.test1], ["test2", work], ["test3", pack.tests.test3]] as [string, TestFile][]) {
      const existing = formOf(file.title.normalize("NFC"));
      const built = quizConfig(file);
      if (existing) { quiz[key] = { id: existing.id, config: built.config }; continue; }
      const f = await L("form.form.create", { name: file.title.normalize("NFC"), datahub_id: hub });
      await L("form.form.save_draft", { form_id: f.id, config: built.config });
      await L("form.question.create_columns", { form_id: f.id });
      await L("form.form.publish", { form_id: f.id });
      await L("form.form.update", { form_id: f.id, access: "selected", audience: { user_ids: [] } });
      quiz[key] = { id: f.id, config: built.config };
    }
    have = await forms();
    const formIds: Record<string, string> = {};
    for (const spec of FORM_SPECS) { const f = formOf(spec.name); if (f) formIds[spec.key] = f.id; }
    for (const k of ["test1", "test2", "test3"]) formIds[k] = quiz[k]!.id;
    // 2. lộ trình chuẩn của Leader: dùng ba bài kiểm tra thật, bỏ ba form rỗng
    const { structure, checkpoints } = samplePlan(formIds);
    for (const c of checkpoints as Q[]) c.name = String(c.name).replace("Bài kiểm tra 1 đạt", "Test sản phẩm cơ bản đạt").replace("Bài kiểm tra 2 đạt", "Test sản phẩm nâng cao đạt").replace("Bài kiểm tra 3 đạt", "Test sản phẩm mới đạt");
    // Bài kiểm tra nộp qua cột "Người điền": người làm phải là thành viên của bảng, nên mục kiểm tra chia sẻ bảng (khoá phân chia: chỉ thấy dòng của mình) và các cột điểm chỉ Leader sửa.
    const testIds = new Set([quiz.test1!.id, quiz.test2!.id, quiz.test3!.id]);
    for (const s of structure.stages) for (const w of s.weeks) for (const it of w.items as Q[]) if (testIds.has(it.form_id)) { it.share_table = true; it.leader_columns = SCORE_COLUMNS; }
    const tpl = ((await e.db.execute(sql`SELECT id FROM onb_plans WHERE /*scope:system*/ owner_id = ${lid}::uuid AND builtin = 'sample'`)).rows[0] as { id: string });
    await L("onboarding.plan.save", { plan_id: tpl.id, name: PLAN_NAME + " 18 tuần - " + e.names[leaderKey], structure, checkpoints });
    for (const n of ["Bài kiểm tra 1", "Bài kiểm tra 2", "Bài kiểm tra 3"]) { const f = formOf(n); if (f) { await L("form.form.delete", { form_id: f.id }); await L("datahub.table.delete", { table_id: f.table_id }); } }
    have = await forms();
    const mockup = formOf("Phiếu chấm mockup")!;
    // 3. từng nhân sự
    for (const p of staffInfo.filter((x) => x.leader === leaderKey)) await onboardOne(e, { p, L, lid, leaderKey, tplId: tpl.id, forms: have, quiz, mockupTable: mockup.table_id, sheets, pack });
  }
  await renameSamples(e);
}

/** Lộ trình chuẩn của Manager và Leader chưa đổi tên: dùng tên của team. */
async function renameSamples(e: Env): Promise<void> {
  const rows = await e.sql<{ id: string; owner_id: string }>("SELECT id, owner_id FROM onb_plans WHERE builtin = 'sample' AND name LIKE 'Lộ trình mẫu%'");
  for (const r of rows) { const key = Object.entries(e.ids).find(([, id]) => id === r.owner_id)?.[0]; if (key) await e.call(key)("onboarding.plan.save", { plan_id: r.id, name: PLAN_NAME + " 18 tuần - " + e.names[key] }); }
}

interface One { p: Env["people"][number]; L: Call; lid: string; leaderKey: string; tplId: string; forms: { id: string; name: string; code: string; table_id: string }[]; quiz: Record<string, { id: string; config: Q }>; mockupTable: string; sheets: Awaited<ReturnType<typeof readSheets>>; pack: Pack }

async function onboardOne(e: Env, o: One): Promise<void> {
  const { p, L, pack } = o;
  const stamps: Stamp[] = []; // mốc thời gian của riêng người này, áp ngay trước khi đọc checkpoint (checkpoint đếm theo ngày tạo dòng)
  const U = e.call(p.key), uid = e.ids[p.key]!;
  const start = p.onboard!.start;
  const idx = Number(p.key.slice(2));
  const r = e.rng(100 + idx);
  const date = (w: number, d: number): string => addDays(start, (w - 1) * 7 + d - 1);
  const formByName = (n: string) => o.forms.find((f) => f.name === n)!;
  // gắn lộ trình (bản sao của lộ trình chuẩn cho riêng người này)
  const plan = await L("onboarding.plan.assign", { plan_id: o.tplId, staff_id: uid, start_date: start });
  const planId = plan.id as string;
  await e.drain(); // quyền form và bảng của nhân sự được cấp qua hàng đợi sự kiện
  log("Onboarding " + p.name + ": lộ trình " + planId + " từ " + start);
  const submit = async (formName: string, answers: Record<string, unknown>, day: string, time: string): Promise<{ id: string; row_id: string | null }> => {
    const f = formByName(formName);
    const res = await U("form.response.submit", { code: f.code, answers, attempt_id: randomUUID() });
    stamps.push({ rowId: res.row_id, respId: res.id, at: e.at(day, time) });
    return res;
  };
  const leaderRows: { rowId: string; table: string; at: string; comment: string; mark: string }[] = [];
  // báo cáo ngày (tuần 1-9, thứ 2 - thứ 6)
  const dw = pack.daily.onboarding.weeks;
  for (let w = 1; w <= 9; w++) for (let d = 1; d <= 5; d++) {
    const g = dw[w - 1]!, k = (d - 1 + idx * 2) % g.a.length;
    await submit("Báo cáo ngày", { a: g.a[k], b: g.b[(k + 3) % g.b.length], c: g.c[(k + 1) % g.c.length], d: g.d[(k + 5) % g.d.length] }, date(w, d), hhmm(17 * 60 + 40 + rint(r, 0, 55)));
  }
  // Q&A: 109 câu, xoay vòng bộ câu hỏi của file lộ trình theo người
  const qpool = [...o.sheets.qna.slice((idx - 1) * 37 % o.sheets.qna.length), ...o.sheets.qna.slice(0, (idx - 1) * 37 % o.sheets.qna.length)];
  let qi = 0;
  for (let w = 1; w <= 8; w++) for (let n = 0; n < QNA_PER_WEEK[w - 1]!; n++) {
    const x = qpool[qi++ % qpool.length]!;
    const day = date(w, Math.min(6, Math.max(2, x.wd)));
    const res = await submit("Q&A", { ngay: day, ...(x.app ? { app: x.app } : {}), cau_hoi: x.question, ...(x.answer ? { tra_loi: x.answer } : {}) }, day, hhmm(9 * 60 + rint(r, 0, 540)));
    if (res.row_id) leaderRows.push({ rowId: res.row_id, table: formByName("Q&A").table_id, at: e.at(addDays(day, 1 + (r() < 0.3 ? 1 : 0)), hhmm(9 * 60 + rint(r, 0, 480))), comment: r() < 0.55 ? pick(r, pack.comments.qna_leader) : "", mark: r() < 0.82 ? "Đúng" : r() < 0.8 ? "Cần sửa" : "Sai" });
  }
  // On-job: 33 buổi (file lộ trình cho Dương, bộ viết riêng cho hai người còn lại)
  const ojPool = idx === 1 ? [...o.sheets.onjob.map((x) => x.answers), ...pack.onjob.slice(0, 3)] : shuffle(r, pack.onjob).slice(0, 33);
  let oi = 0;
  const OJ_DAYS = [3, 5, 2, 4, 1, 6, 3];
  for (let w = 1; w <= 9; w++) for (let n = 0; n < ONJOB_PER_WEEK[w - 1]!; n++) {
    const a = ojPool[oi++]!;
    const day = date(w, OJ_DAYS[n]!);
    const res = await submit("Bài thu hoạch on-job", { ngay: day, c1: a[0], c2: a[1], c3: a[2], c4: a[3] }, day, hhmm(16 * 60 + rint(r, 0, 200)));
    if (res.row_id) leaderRows.push({ rowId: res.row_id, table: formByName("Bài thu hoạch on-job").table_id, at: e.at(addDays(day, 1), hhmm(10 * 60 + rint(r, 0, 360))), comment: r() < 0.7 ? pick(r, pack.comments.onjob_leader) : "", mark: r() < 0.85 ? "Đúng" : "Cần sửa" });
  }
  // bài kiểm tra: Phúc làm bài 2 hai lần (lần đầu chưa đạt)
  const miss: Record<string, number[]> = { test1: [[1], [2], [1]][idx - 1]!, test2: [[2], [3], [14, 3]][idx - 1]!, test3: [[1], [2], [1]][idx - 1]! };
  const testDay: Record<string, [number, number]> = { test1: [1, 6], test2: [2, 6], test3: [9, 6] };
  const graded: { respId: string; day: string; key: string; essay: boolean; stamp: Stamp }[] = [];
  for (const key of ["test1", "test2", "test3"]) {
    const q = o.quiz[key]!;
    const f = o.forms.find((x) => x.id === q.id)!;
    const [w, d] = testDay[key]!;
    let tries = 0;
    for (const m of miss[key]!) {
      const day = tries === 0 ? date(w, d) : date(w, d + 0), ans = answersFor(q.config, r, m);
      const res = await U("form.response.submit", { code: f.code, answers: ans, attempt_id: randomUUID() });
      const st: Stamp = { rowId: res.row_id, respId: res.id, at: e.at(day, hhmm(9 * 60 + 5 + tries * 100 + rint(r, 0, 30))) };
      stamps.push(st);
      graded.push({ respId: res.id, day, key, essay: key !== "test1", stamp: st });
      tries++;
    }
  }
  // chấm bài tự luận (Leader), nếu có
  for (const g of graded.filter((x) => x.essay)) {
    const det = await L("form.grade.get", { response_id: g.respId });
    const items = (det.items as Q[]).filter((i) => i.manual && !i.graded).map((i) => ({
      question_id: i.question_id as string,
      criteria: Object.fromEntries(((i.rubric as Q[]) ?? []).map((c) => [c.id as string, [5, 4, 5, 4, 3][Math.floor(r() * 5)]!])),
      comment: pick(r, ["Giải quyết đúng yêu cầu, trình bày rõ từng bước.", "Hướng làm đúng, cần nói rõ hơn lý do chọn cách này.", "Thao tác gọn, nhưng bài toán cuối còn thiếu bước kiểm tra kết quả.", "Tốt. Lần sau nêu thêm phương án thay thế cho khách."]),
    }));
    if (items.length) await L("form.grade.submit", { response_id: g.respId, items, comment: "Đã xem video, nhận xét ở từng bài toán." });
    g.stamp.upd = e.at(addDays(g.day, 2), "15:20");
  }
  // phiếu chấm mockup (Leader): 3 buổi, mỗi buổi 2 phiếu. Cột "Người được chấm" chỉ nhận thành viên của bảng: chia sẻ quyền Xem, khoá phân chia theo cột này (mỗi người chỉ thấy phiếu của mình).
  {
    const hubId = ((await e.sql<{ datahub_id: string }>("SELECT datahub_id FROM dh_tables WHERE id = $1", [o.mockupTable]))[0]!).datahub_id;
    const colKey = ((await e.sql<{ key: string }>("SELECT key FROM dh_columns WHERE table_id = $1 AND name = 'Người được chấm' AND deleted_at IS NULL", [o.mockupTable]))[0]!).key;
    await L("datahub.table.share_options.set", { table_id: o.mockupTable, key_split: true, key_columns: [colKey] });
    await L("datahub.share.set", { datahub_id: hubId, grantee_id: uid, table_id: o.mockupTable, permission: "view" });
  }
  const mockSessions: [number, number, string][] = [[4, 1, "Mockup lần 1: khai thác nhu cầu với khách ngành sản xuất"], [5, 6, "Mockup: trình bày sản phẩm cho khách ngành bán lẻ"], [6, 1, "Mockup lần 2: trình bày với team"]];
  for (const [w, d, title] of mockSessions) for (let k = 0; k < 2; k++) {
    const data: Record<string, unknown> = { "Người được chấm": uid, Buổi: title, "Vai trò": k === 0 ? "Người trình bày" : "Người hỗ trợ", "Điểm mạnh": pick(r, pack.comments.mockup_strong), "Cần cải thiện": pick(r, pack.comments.mockup_improve), "Tính vào trung bình": true };
    MOCKUP_CRITERIA.forEach(([label, weight], i) => { data[label] = w === 4 && i >= 5 && k === 0 ? 3 : r() < 0.45 ? 5 : 4; void weight; });
    const row = await L("datahub.row.create", { table_id: o.mockupTable, data });
    stamps.push({ rowId: row.id, at: e.at(date(w, d), hhmm(15 * 60 + k * 25 + rint(r, 0, 10))) });
  }
  // nhận xét của Leader (cột riêng của Leader trên bảng Q&A, on-job)
  for (const x of leaderRows) {
    if (!x.comment) continue;
    const cur = await L("datahub.row.get", { table_id: x.table, row_id: x.rowId });
    await L("datahub.row.update", { table_id: x.table, row_id: x.rowId, version: cur.version, data: { "Nhận xét của leader": x.comment, "Đánh giá": x.mark } });
    stamps.push({ rowId: x.rowId, at: "", upd: x.at });
  }
  // tick mọi việc
  const occ = (await e.db.execute(sql`SELECT o.id, o.on_date::text AS on_date, o.due_at, i.kind, i.name FROM onb_occurrences o JOIN onb_items i ON i.id = o.item_id WHERE /*scope:system*/ o.plan_id = ${planId}::uuid ORDER BY o.on_date`)).rows as { id: string; on_date: string; due_at: string | null; kind: string; name: string }[];
  const ticks: [string, string][] = [];
  for (const x of occ) {
    await U("onboarding.item.tick", { occurrence_id: x.id, done: true });
    const due = x.due_at ? new Date(x.due_at) : null;
    let t: string;
    if (due) { const vn = new Date(due.getTime() + 7 * 3600e3); const mins = vn.getUTCHours() * 60 + vn.getUTCMinutes() - rint(r, 5, 120); t = e.at(x.on_date, hhmm(Math.max(7 * 60 + 30, mins))); }
    else t = e.at(x.on_date, hhmm(16 * 60 + rint(r, 0, 150)));
    ticks.push([x.id, t]);
  }
  await applyStamps(e, stamps);
  await backdate(e, async () => { for (const [id, t] of ticks) await e.owner.query("UPDATE onb_occurrences SET done_at = $2 WHERE id = $1", [id, t]); });
  // xác nhận tay của Leader
  const prog0 = await L("onboarding.progress.get", { plan_id: planId });
  const manual: [string, string][] = [];
  for (const cp of prog0.checkpoints as Q[]) if (/xác nhận|Review thử việc xong/.test(cp.name)) { await L("onboarding.checkpoint.confirm", { checkpoint_id: cp.id, confirmed: true }); manual.push([cp.id, cp.week_no === 5 ? e.at(date(5, 6), "17:30") : e.at(date(9, 5), "16:10")]); }
  await backdate(e, async () => { for (const [id, t] of manual) await e.owner.query("UPDATE onb_checkpoints SET confirmed_at = $2 WHERE id = $1", [id, t]); });
  // đánh giá cuối
  const prog = await L("onboarding.progress.get", { plan_id: planId });
  const notPassed = (prog.checkpoints as Q[]).filter((c) => c.status !== "passed");
  if (notPassed.length) throw new Error("Checkpoint chưa đạt của " + p.name + ": " + notPassed.map((c) => c.name + " (" + c.status + ")").join("; "));
  await L("onboarding.plan.finish", { plan_id: planId, result: "passed", note: pack.comments.final[p.key] });
  const end = p.onboard!.end;
  await backdate(e, async () => {
    await e.owner.query("UPDATE onb_plans SET created_at = $2, updated_at = $3, ended_at = $3 WHERE id = $1", [planId, e.at(addDays(start, -4), "10:00"), e.at(end, "17:00")]);
  });
  log("Onboarding " + p.name + ": xong (" + occ.length + " việc, " + prog.checkpoints.length + " checkpoint đạt).");
}

/** Đặt created_at / updated_at / nhật ký dòng / bài nộp về đúng ngày lịch sử. */
async function applyStamps(e: Env, stamps: Stamp[]): Promise<void> {
  await backdate(e, async () => {
    for (const s of stamps) {
      if (s.respId) {
        if (s.at) { await e.owner.query("UPDATE form_responses SET created_at = $2 WHERE id = $1", [s.respId, s.at]); await e.owner.query("UPDATE form_scores SET created_at = $2, graded_at = CASE WHEN graded_at IS NULL THEN NULL ELSE $3::timestamptz END WHERE response_id = $1", [s.respId, s.at, s.upd ?? s.at]); }
      }
      if (s.rowId) {
        if (s.at) await e.owner.query("UPDATE dh_rows SET created_at = $2, updated_at = $2 WHERE id = $1", [s.rowId, s.at]);
        const last = s.upd ?? s.at;
        if (s.upd) await e.owner.query("UPDATE dh_rows SET updated_at = $2 WHERE id = $1", [s.rowId, s.upd]);
        if (s.at) await e.owner.query("UPDATE row_history SET at = CASE WHEN op = 'create' THEN $2::timestamptz ELSE $3::timestamptz END WHERE row_id = $1", [s.rowId, s.at, last]);
        else await e.owner.query("UPDATE row_history SET at = $2 WHERE row_id = $1 AND op <> 'create'", [s.rowId, last]);
      }
    }
  });
}
