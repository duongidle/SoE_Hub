import { randomUUID } from "node:crypto";
import { quizConfig } from "../demo-onboarding";
import { addDays, backdate, hhmm, log, pick, readJson, rint, shuffle, wdayOf, type Env } from "./common";
import { dashboard, type ChartSpec } from "./charts";

/**
 * Dynamic Form và Datahub vận hành hằng ngày của team SoE (design/du-lieu-he-thong-test.md mục 6):
 *   Vận hành SoE: form Báo cáo ngày (cả team điền đều đặn tới hôm nay), form Khảo sát công cụ và quy trình, bài kiểm tra kiến thức (có bài chờ chấm)
 *   Theo dõi lead, Khách hàng trọng điểm, Kế hoạch SoE: datahub có dữ liệu và dashboard.
 * Mọi dòng đi qua lệnh datahub/form; chỉ ngày tạo dòng và ngày nộp bài được đặt lại về đúng mốc.
 */
interface Team {
  survey: { title: string; questions: { t: string; q: string; o?: string[] }[]; comments: string[] };
  leads: { sources: string[]; industries: string[]; next_steps: string[]; notes: string[] };
  plan_week: { task: string; kpi: string }[];
  okr: { objective: string; kr: string[] }[];
}
interface Daily { team: { done: string[]; block: string[]; plan: string[]; note: string[] } }
type Q = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const q = (id: string, input: string, label: string, extra: Q = {}): Q => ({ id, type: "question", input, label, ...extra });
const filler = (): Q => q("nguoi", "user", "Người điền", { hidden: true, fill_self: true });
const cfg = (title: string, blocks: Q[], quiz?: Q): Q => ({ schema: "soe-form/1", title, description: "", appearance: {}, blocks, ...(quiz ? { quiz } : {}) });

const WORK_DAYS = (from: string, to: string): string[] => { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) if (wdayOf(d) <= 5) out.push(d); return out; };
const lastWorkday = (today: string): string => { let d = addDays(today, -1); while (wdayOf(d) > 5) d = addDays(d, -1); return d; };
const mon = (iso: string): string => addDays(iso, 1 - wdayOf(iso));

export async function seedOps(e: Env): Promise<void> {
  const team = readJson<Team>("onboarding/team.json");
  const daily = readJson<Daily>("onboarding/daily.json");
  const M = e.call("mgr");
  const keys = e.people.map((p) => p.key);
  const others = keys.filter((k) => k !== "mgr");
  const r = e.rng(500);
  const mkHub = async (name: string, icon: string): Promise<string> => (await M("datahub.datahub.create", { name, icon })).id as string;
  const hubOps = await mkHub("Vận hành SoE", "clipboard");
  const hubLead = await mkHub("Theo dõi lead", "target");
  const hubAcc = await mkHub("Khách hàng trọng điểm", "star");
  const hubPlan = await mkHub("Kế hoạch SoE", "calendar");
  const share = async (hub: string, perm: "view" | "edit_data") => { for (const k of others) await M("datahub.share.set", { datahub_id: hub, grantee_id: e.ids[k], permission: perm }); };
  await share(hubOps, "view"); await share(hubLead, "edit_data"); await share(hubAcc, "view"); await share(hubPlan, "edit_data");
  /** Bảng phản hồi riêng tư: mỗi người chỉ thấy dòng của mình (khoá phân chia theo cột Người điền). */
  const privateTable = async (tableId: string): Promise<void> => {
    const key = ((await e.sql<{ key: string }>("SELECT key FROM dh_columns WHERE table_id = $1 AND name = 'Người điền' AND deleted_at IS NULL", [tableId]))[0]!).key;
    await M("datahub.table.share_options.set", { table_id: tableId, key_split: true, key_columns: [key] });
  };
  // ---------------------------------------------------------------- công ty thật của deal (để lead, khách trọng điểm, báo cáo ngày nhắc đúng tên)
  const tpl = ((await e.sql<{ id: string }>("SELECT master_table_id AS id FROM dh_templates WHERE scope = 'tree' AND deleted_at IS NULL AND name = 'Deals'"))[0]!).id;
  const col = async (n: string): Promise<string> => ((await e.sql<{ key: string }>("SELECT key FROM dh_columns WHERE table_id = $1 AND name = $2 AND deleted_at IS NULL", [tpl, n]))[0]!).key;
  const K = { name: await col("Tên công ty"), status: await col("Status"), start: await col("Start date"), sale: await col("Sale"), parts: await col("Người tham gia"), value: await col("Giá trị hợp đồng") };
  const deals = await e.sql<{ id: string; d: Record<string, any> }>("SELECT id, data AS d FROM dh_rows WHERE table_id = $1 AND deleted_at IS NULL", [tpl]); // eslint-disable-line @typescript-eslint/no-explicit-any
  const optName = async (key: string): Promise<(id: string) => string> => { const c = (await e.sql<{ config: { options?: { id: string; name: string }[] } }>("SELECT config FROM dh_columns WHERE table_id = $1 AND key = $2", [tpl, key]))[0]!.config; const m = new Map((c.options ?? []).map((o) => [o.id, o.name])); return (id) => m.get(id) ?? id; };
  const statusName = await optName(K.status);
  const ownerOf = (d: Record<string, any>): string | null => { const p = d[K.parts] as { id: string }[] | undefined; return p?.[0]?.id ?? null; }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const byOwner = new Map<string, string[]>();
  for (const x of deals) { const o = ownerOf(x.d); if (!o || statusName(x.d[K.status]) === "Disqualified") continue; (byOwner.get(o) ?? byOwner.set(o, []).get(o)!).push(String(x.d[K.name])); }
  const companyOf = (key: string, rr: () => number): string => { const l = byOwner.get(e.ids[key]!); return l?.length ? pick(rr, l) : "khách hàng"; };

  // ================================================================ 1. Báo cáo ngày của team
  const mkForm = async (hub: string, name: string, config: Q, audience: string[]): Promise<{ id: string; code: string; table_id: string }> => {
    const f = await M("form.form.create", { name, datahub_id: hub });
    await M("form.form.save_draft", { form_id: f.id, config });
    await M("form.question.create_columns", { form_id: f.id });
    await M("form.form.publish", { form_id: f.id });
    await M("form.form.update", { form_id: f.id, access: "selected", audience: { user_ids: audience.map((k) => e.ids[k]) } });
    const row = ((await e.sql<{ code: string; table_id: string }>("SELECT code, table_id FROM forms WHERE id = $1", [f.id]))[0]!);
    return { id: f.id as string, code: row.code, table_id: row.table_id };
  };
  const stamps: { row?: string | null; resp?: string | null; at: string }[] = [];
  const dailyForm = await mkForm(hubOps, "Báo cáo ngày SoE", cfg("Báo cáo ngày SoE", [filler(), q("ngay", "date", "Ngày", { required: true }), q("da_lam", "long_text", "Việc đã làm hôm nay", { required: true }), q("deal", "text", "Deal đang follow"), q("vuong", "long_text", "Vướng mắc"), q("ke_hoach", "long_text", "Kế hoạch ngày mai")]), others);
  const first = addDays(lastWorkday(e.today), -62);
  let n = 0;
  for (const day of WORK_DAYS(first, lastWorkday(e.today))) for (const k of others) {
    const joined = e.people.find((p) => p.key === k)!.from;
    if (joined > day || r() < 0.07) continue;
    const kh = companyOf(k, r), kh2 = companyOf(k, r);
    const fill = (s: string): string => s.replace(/\{kh\}/g, r() < 0.5 ? kh : kh2);
    const U = e.call(k);
    const res = await U("form.response.submit", { code: dailyForm.code, attempt_id: randomUUID(), answers: {
      ngay: day, da_lam: fill(pick(r, daily.team.done)) + (r() < 0.45 ? " " + fill(pick(r, daily.team.done)) : ""), deal: kh,
      ...(r() < 0.3 ? { vuong: fill(pick(r, daily.team.block)) } : {}), ke_hoach: fill(pick(r, daily.team.plan)),
    } });
    stamps.push({ row: res.row_id, resp: res.id, at: e.at(day, hhmm(17 * 60 + 20 + rint(r, 0, 100))) });
    n++;
  }
  log("Báo cáo ngày: " + n + " phản hồi.");

  // ================================================================ 2. Khảo sát nội bộ
  const sv = team.survey;
  const svBlocks: Q[] = [filler()];
  sv.questions.forEach((x, i) => {
    if (x.t === "scale") svBlocks.push(q("s" + (i + 1), "scale", x.q, { scale: { min: 1, max: 5, min_label: "Rất kém", max_label: "Rất tốt" }, required: true }));
    else if (x.t === "s") svBlocks.push(q("s" + (i + 1), "single_select", x.q, { options: (x.o ?? []).map((label) => ({ label })) }));
    else svBlocks.push(q("s" + (i + 1), "long_text", x.q));
  });
  const survey = await mkForm(hubOps, sv.title, cfg(sv.title, svBlocks), others);
  await privateTable(survey.table_id);
  let si = 0;
  for (const k of shuffle(r, others)) {
    const U = e.call(k);
    const answers: Record<string, unknown> = {};
    sv.questions.forEach((x, i) => {
      if (x.t === "scale") answers["s" + (i + 1)] = pick(r, [3, 4, 4, 4, 5, 5, 2]);
      else if (x.t === "s") answers["s" + (i + 1)] = pick(r, x.o!);
      else if (r() < 0.8) answers["s" + (i + 1)] = pick(r, sv.comments);
    });
    const res = await U("form.response.submit", { code: survey.code, attempt_id: randomUUID(), answers });
    stamps.push({ row: res.row_id, resp: res.id, at: e.at(addDays(e.today, -(5 + si++ * 1)), hhmm(9 * 60 + rint(r, 0, 500))) });
  }
  log("Khảo sát: " + si + " phản hồi.");

  // ================================================================ 3. Bài kiểm tra kiến thức (Hà Tăng chấm)
  const tests = readJson<{ test3: { title: string; sections: { name: string; questions: { t: "s" | "m" | "e"; q: string; o?: string[]; k?: number[] }[] }[] } }>("onboarding/tests.json");
  const quizFile = { ...tests.test3, title: "Kiểm tra kiến thức Request và Workflow quý 4" };
  const built = quizConfig(quizFile);
  const quiz = await mkForm(hubOps, quizFile.title, built.config, others);
  await privateTable(quiz.table_id);
  const quizRows: { key: string; ago: number; miss: number; grade: boolean }[] = [
    { key: "us4", ago: 9, miss: 1, grade: true }, { key: "us5", ago: 8, miss: 2, grade: true }, { key: "ld3", ago: 7, miss: 0, grade: true },
    { key: "us6", ago: 3, miss: 2, grade: false }, { key: "us2", ago: 2, miss: 1, grade: false }, { key: "us3", ago: 1, miss: 1, grade: false }, { key: "us1", ago: 1, miss: 0, grade: false },
  ];
  const graded: { resp: string; ago: number }[] = [];
  for (const x of quizRows) {
    const ans: Record<string, unknown> = {};
    const qs: Q[] = [];
    for (const g of built.config.blocks as Q[]) for (const b of (g.blocks ?? []) as Q[]) if (b.type === "question") qs.push(b);
    const choice = qs.filter((b) => b.options?.length);
    const wrong = new Set(shuffle(r, choice.map((b) => b.id as string)).slice(0, x.miss));
    for (const b of qs) {
      if (b.rubric?.length) { ans[b.id] = "Với khách có ba chi nhánh, tôi tách luồng duyệt theo chi nhánh, đặt người duyệt thay thế khi vắng, và dùng điều kiện số tiền để rẽ nhánh. Cách này giảm thời gian duyệt trung bình còn khoảng một ngày làm việc."; continue; }
      if (!b.options?.length) continue;
      const labels = (b.options as { label: string }[]).map((o) => o.label);
      const right = b.input === "single_select" ? [b.answer as string] : (b.answer as string[]);
      if (!wrong.has(b.id)) ans[b.id] = b.input === "single_select" ? right[0] : right;
      else { const other = labels.filter((l) => !right.includes(l)); ans[b.id] = b.input === "single_select" ? pick(r, other) : right.length > 1 ? right.slice(1) : [...right, pick(r, other)]; }
    }
    const res = await e.call(x.key)("form.response.submit", { code: quiz.code, attempt_id: randomUUID(), answers: ans });
    stamps.push({ row: res.row_id, resp: res.id, at: e.at(addDays(e.today, -x.ago), hhmm(10 * 60 + rint(r, 0, 300))) });
    if (x.grade) graded.push({ resp: res.id, ago: x.ago });
  }
  for (const g of graded) {
    const det = await M("form.grade.get", { response_id: g.resp });
    const items = (det.items as Q[]).filter((i) => i.manual && !i.graded).map((i) => ({ question_id: i.question_id as string, criteria: Object.fromEntries(((i.rubric as Q[]) ?? []).map((c) => [c.id as string, pick(r, [3, 4, 5, 4])])), comment: "Phương án hợp lý, nên nêu thêm cách xử lý khi người duyệt vắng quá một ngày." }));
    if (items.length) await M("form.grade.submit", { response_id: g.resp, items, comment: "Đã chấm phần tự luận." });
  }
  log("Bài kiểm tra kiến thức: " + quizRows.length + " bài nộp, " + graded.length + " đã chấm, " + (quizRows.length - graded.length) + " chờ chấm.");

  // ================================================================ 4. Theo dõi lead
  await M("datahub.table.create", { datahub_id: hubLead, name: "Lead" }).then(async (t) => {
    const add = async (name: string, type: string, config?: Q) => M("datahub.column.create", { table_id: t.id, name, type, ...(config ? { config } : {}) });
    await add("Công ty", "text"); await add("Ngành", "single_select", { options: team.leads.industries.map((name) => ({ name })) });
    await add("Nguồn lead", "single_select", { options: team.leads.sources.map((name) => ({ name })) });
    await add("Người phụ trách", "user"); await add("Trạng thái", "single_select", { options: ["Mới", "Đã liên hệ", "Hẹn gặp", "Đã chuyển deal", "Không phù hợp"].map((name) => ({ name })) });
    await add("Quy mô nhân sự", "number"); await add("Ngày nhận", "date"); await add("Bước tiếp theo", "text"); await add("Hạn bước tiếp theo", "date"); await add("Ghi chú", "long_text");
    const sellers = e.people.filter((p) => p.role !== "manager");
    const ops: Q[] = [];
    const used = new Set<string>();
    for (let i = 0; i < 260; i++) {
      const p = pick(r, sellers);
      const day = addDays(e.today, -Math.floor(Math.pow(r(), 1.35) * 205));
      if (day < p.from) { i--; continue; }
      let company = companyOf(p.key, r); if (used.has(company) || company === "khách hàng") company = pick(r, ["Hoàng Phát", "Thiên Lộc", "Bảo Thịnh", "Gia Vượng", "An Khang", "Minh Long", "Tân Phước", "Việt Tiến", "Đại Dương", "Phú Hưng"]) + " " + pick(r, ["Logistics", "Retail", "Food", "Pharma", "Steel", "Edu", "Group", "Holdings"]) + " " + i;
      used.add(company);
      const age = (Date.parse(e.today) - Date.parse(day)) / 86400000;
      const status = age > 60 ? pick(r, ["Đã chuyển deal", "Đã chuyển deal", "Không phù hợp", "Đã liên hệ", "Hẹn gặp"]) : age > 20 ? pick(r, ["Đã liên hệ", "Hẹn gặp", "Đã chuyển deal", "Không phù hợp", "Mới"]) : pick(r, ["Mới", "Mới", "Đã liên hệ", "Đã liên hệ", "Hẹn gặp"]);
      const open = status === "Mới" || status === "Đã liên hệ" || status === "Hẹn gặp";
      ops.push({ op: "create", data: { "Công ty": company, Ngành: pick(r, team.leads.industries), "Nguồn lead": pick(r, team.leads.sources), "Người phụ trách": e.ids[p.key], "Trạng thái": status, "Quy mô nhân sự": pick(r, [25, 40, 60, 80, 120, 150, 200, 300, 450, 800, 1200]), "Ngày nhận": day, ...(open ? { "Bước tiếp theo": pick(r, team.leads.next_steps), "Hạn bước tiếp theo": addDays(e.today, rint(r, -3, 12)) } : {}), "Ghi chú": pick(r, team.leads.notes) } });
    }
    for (let i = 0; i < ops.length; i += 200) await M("datahub.row.batch", { table_id: t.id, ops: ops.slice(i, i + 200) });
    log("Lead: " + ops.length + " dòng.");
    leadTable = t.id as string;
  });
  // ================================================================ 5. Khách hàng trọng điểm
  const wonTop = deals.filter((x) => statusName(x.d[K.status]) === "Won").map((x) => ({ x, v: Number(x.d[K.value] ?? 0) })).filter((z) => z.v > 0).sort((a, b) => b.v - a.v).slice(0, 36);
  await M("datahub.table.create", { datahub_id: hubAcc, name: "Khách hàng" }).then(async (t) => {
    const add = async (name: string, type: string, config?: Q) => M("datahub.column.create", { table_id: t.id, name, type, ...(config ? { config } : {}) });
    const prods = ["Wework", "Request", "Workflow", "Checkin", "Hiring", "E-Sign", "Dataset", "Platform"];
    await add("Công ty", "text"); await add("Ngành", "single_select", { options: team.leads.industries.map((name) => ({ name })) }); await add("Phân hệ đang dùng", "multi_select", { options: prods.map((name) => ({ name })) });
    await add("Giá trị hợp đồng", "currency"); await add("Ngày bắt đầu", "date"); await add("Ngày gia hạn", "date"); await add("Người phụ trách", "user");
    await add("Mức hài lòng", "rating"); await add("Tình trạng", "single_select", { options: ["Đang triển khai", "Ổn định", "Cần chăm sóc", "Sắp gia hạn"].map((name) => ({ name })) }); await add("Ghi chú", "long_text");
    const ops = wonTop.map(({ x, v }, i) => {
      const owner = ownerOf(x.d) ?? e.ids.ld1!;
      const start = String(x.d[K.start]).slice(0, 10);
      const renew = addDays(start, 365 * (start < "2025-06-01" ? 2 : 1));
      const sat = pick(r, [3, 4, 4, 4, 5, 5]);
      const status = renew <= addDays(e.today, 75) && renew >= addDays(e.today, -10) ? "Sắp gia hạn" : sat <= 3 ? "Cần chăm sóc" : i % 5 === 0 ? "Đang triển khai" : "Ổn định";
      return { op: "create", data: { "Công ty": String(x.d[K.name]), Ngành: pick(r, team.leads.industries), "Phân hệ đang dùng": shuffle(r, prods).slice(0, rint(r, 2, 5)), "Giá trị hợp đồng": v, "Ngày bắt đầu": start, "Ngày gia hạn": renew, "Người phụ trách": owner, "Mức hài lòng": sat, "Tình trạng": status, "Ghi chú": pick(r, team.leads.notes) } };
    });
    await M("datahub.row.batch", { table_id: t.id, ops });
    log("Khách hàng trọng điểm: " + ops.length + " dòng.");
  });
  // ================================================================ 6. Kế hoạch SoE
  await M("datahub.table.create", { datahub_id: hubPlan, name: "Kế hoạch tuần" }).then(async (t) => {
    const add = async (name: string, type: string, config?: Q) => M("datahub.column.create", { table_id: t.id, name, type, ...(config ? { config } : {}) });
    await add("Đầu việc", "text"); await add("Người thực hiện", "user"); await add("Tuần bắt đầu", "date"); await add("Chỉ tiêu", "text");
    await add("Trạng thái", "single_select", { options: ["Chưa bắt đầu", "Đang làm", "Hoàn thành", "Trễ hạn"].map((name) => ({ name })) });
    await add("Ưu tiên", "single_select", { options: ["Cao", "Trung bình", "Thấp"].map((name) => ({ name })) }); await add("Tiến độ", "percent");
    const ops: Q[] = [];
    const thisMon = mon(e.today);
    for (let w = 11; w >= 0; w--) for (const p of e.people.filter((x) => x.role !== "manager")) {
      const wk = addDays(thisMon, -7 * w);
      if (wk < p.from) continue;
      for (let i = 0; i < 3; i++) {
        const it = pick(r, team.plan_week);
        const past = w > 0;
        const status = past ? pick(r, ["Hoàn thành", "Hoàn thành", "Hoàn thành", "Hoàn thành", "Trễ hạn"]) : pick(r, ["Đang làm", "Đang làm", "Hoàn thành", "Chưa bắt đầu"]);
        ops.push({ op: "create", data: { "Đầu việc": it.task, "Người thực hiện": e.ids[p.key], "Tuần bắt đầu": wk, "Chỉ tiêu": it.kpi, "Trạng thái": status, "Ưu tiên": pick(r, ["Cao", "Trung bình", "Trung bình", "Thấp"]), "Tiến độ": status === "Hoàn thành" ? 1 : status === "Chưa bắt đầu" ? 0 : status === "Trễ hạn" ? pick(r, [0.5, 0.7, 0.8]) : pick(r, [0.2, 0.4, 0.6]) } });
      }
    }
    for (let i = 0; i < ops.length; i += 200) await M("datahub.row.batch", { table_id: t.id, ops: ops.slice(i, i + 200) });
    log("Kế hoạch tuần: " + ops.length + " dòng.");
  });
  await M("datahub.table.create", { datahub_id: hubPlan, name: "OKR quý 4" }).then(async (t) => {
    const add = async (name: string, type: string, config?: Q) => M("datahub.column.create", { table_id: t.id, name, type, ...(config ? { config } : {}) });
    await add("Mục tiêu", "text"); await add("Kết quả then chốt", "text"); await add("Chủ sở hữu", "user"); await add("Chỉ tiêu", "number"); await add("Thực tế", "number"); await add("Tiến độ", "percent");
    const ops: Q[] = [];
    team.okr.forEach((o, oi) => o.kr.forEach((kr, ki) => { const target = pick(r, [10, 20, 30, 50, 100]); const actual = Math.round(target * pick(r, [0.35, 0.5, 0.62, 0.75, 0.9, 1]) ); ops.push({ op: "create", data: { "Mục tiêu": o.objective, "Kết quả then chốt": kr, "Chủ sở hữu": e.ids[["mgr", "ld1", "ld2", "ld3"][(oi + ki) % 4]!], "Chỉ tiêu": target, "Thực tế": actual, "Tiến độ": Math.round((actual / target) * 100) / 100 } }); }));
    await M("datahub.row.batch", { table_id: t.id, ops });
    log("OKR: " + ops.length + " dòng.");
  });
  await e.drain();

  // ================================================================ 7. Dashboard
  await dashboards(e, { hubOps, hubLead, hubAcc, hubPlan, dailyTable: dailyForm.table_id, surveyTable: survey.table_id, quizTable: quiz.table_id, survey: sv.questions });
  // ================================================================ 8. mốc thời gian của các phản hồi
  await backdate(e, async () => {
    for (const s of stamps) {
      if (s.resp) { await e.owner.query("UPDATE form_responses SET created_at = $2 WHERE id = $1", [s.resp, s.at]); await e.owner.query("UPDATE form_scores SET created_at = $2 WHERE response_id = $1", [s.resp, s.at]); }
      if (s.row) { await e.owner.query("UPDATE dh_rows SET created_at = $2, updated_at = $2 WHERE id = $1", [s.row, s.at]); await e.owner.query("UPDATE row_history SET at = $2 WHERE row_id = $1", [s.row, s.at]); }
    }
    // lead và kế hoạch: ngày tạo dòng theo ngày nhận / tuần bắt đầu
    await e.owner.query("UPDATE dh_rows r SET created_at = (r.data->>c.key)::date + time '09:30' + (abs(hashtext(r.id::text)) % 480) * interval '1 minute', updated_at = (r.data->>c.key)::date + time '09:30' + (abs(hashtext(r.id::text)) % 480) * interval '1 minute' FROM dh_columns c WHERE c.table_id = r.table_id AND c.name = 'Ngày nhận' AND r.table_id = $1", [leadTable]);
  });
  void Number; void wonTop;
}
let leadTable = "";

async function dashboards(e: Env, t: { hubOps: string; hubLead: string; hubAcc: string; hubPlan: string; dailyTable: string; surveyTable: string; quizTable: string; survey: { t: string; q: string }[] }): Promise<void> {
  const M = e.call("mgr");
  const cols = await e.sql<{ id: string; name: string }>("SELECT id, name FROM dh_tables WHERE datahub_id = ANY($1::uuid[]) AND deleted_at IS NULL", [[t.hubOps, t.hubLead, t.hubAcc, t.hubPlan]]);
  const tableName = (id: string): string => cols.find((c) => c.id === id)!.name;
  const daily = tableName(t.dailyTable), survey = tableName(t.surveyTable);
  const scaleCols = t.survey.map((x, i) => ({ x, i })).filter((z) => z.x.t === "scale");
  const specs: [string, string, ChartSpec[]][] = [
    [t.hubOps, "Báo cáo ngày", [
      { type: "kpi", title: "Báo cáo trong tuần này", x: 0, y: 0, w: 3, h: 3, metric: { source: daily, agg: "count", time: { field: "Ngày", range: { kind: "preset", preset: "this_week" } } }, fmt: "number" },
      { type: "kpi", title: "Báo cáo trong tháng này", x: 3, y: 0, w: 3, h: 3, metric: { source: daily, agg: "count", time: { field: "Ngày", range: { kind: "preset", preset: "this_month" } } }, fmt: "number" },
      { type: "kpi", title: "Người nộp báo cáo (30 ngày)", x: 6, y: 0, w: 3, h: 3, metric: { source: daily, agg: "count_distinct", field: "Người điền", time: { field: "Ngày", range: { kind: "preset", preset: "last_n_days", n: 30 } } }, fmt: "number" },
      { type: "kpi", title: "Báo cáo có vướng mắc (30 ngày)", x: 9, y: 0, w: 3, h: 3, metric: { source: daily, agg: "count", time: { field: "Ngày", range: { kind: "preset", preset: "last_n_days", n: 30 } } }, filter: { op: "is_not_empty", field: "Vướng mắc" }, fmt: "number" },
      { type: "column", title: "Số báo cáo theo ngày", x: 0, y: 3, w: 8, h: 5, metric: { source: daily, agg: "count", time: { field: "Ngày", bucket: "day", range: { kind: "preset", preset: "last_n_days", n: 30 } } }, fmt: "number" },
      { type: "bar", title: "Báo cáo theo người (30 ngày)", x: 8, y: 3, w: 4, h: 5, metric: { source: daily, agg: "count", time: { field: "Ngày", range: { kind: "preset", preset: "last_n_days", n: 30 } } }, group: [{ field: "Người điền" }] },
      { type: "ranking", title: "Người báo cáo đều nhất (90 ngày)", x: 0, y: 8, w: 6, h: 5, metric: { source: daily, agg: "count", time: { field: "Ngày", range: { kind: "preset", preset: "last_n_days", n: 90 } } }, group: [{ field: "Người điền" }] },
      { type: "heatmap", title: "Báo cáo theo người và tuần", x: 6, y: 8, w: 6, h: 5, metric: { source: daily, agg: "count", time: { field: "Ngày", range: { kind: "preset", preset: "last_n_days", n: 60 } } }, group: [{ field: "Người điền" }, { field: "Ngày", bucket: "week" }] },
    ]],
    [t.hubOps, "Khảo sát và kiểm tra", [
      ...scaleCols.slice(0, 4).map((z, k): ChartSpec => ({ type: "gauge", title: z.x.q.length > 46 ? z.x.q.slice(0, 44) + "…" : z.x.q, x: k * 3, y: 0, w: 3, h: 4, metric: { source: survey, agg: "avg", field: z.x.q }, fmt: "number", gauge: [1, 5] })),
      { type: "bar", title: "Điểm trung bình từng câu thang 1-5", x: 0, y: 4, w: 7, h: 6, multi: scaleCols.map((z) => ({ source: survey, agg: "avg", field: z.x.q, label: z.x.q.length > 26 ? z.x.q.slice(0, 24) + "…" : z.x.q })), fmt: "number" },
      { type: "pie", title: "Bài kiểm tra kiến thức theo kết quả", x: 7, y: 4, w: 5, h: 6, metric: { source: tableName(t.quizTable), agg: "count" }, group: [{ field: "Kết quả" }] },
      { type: "histogram", title: "Phân bố điểm bài kiểm tra", x: 0, y: 10, w: 6, h: 5, metric: { source: tableName(t.quizTable), agg: "avg", field: "Điểm" }, bins: 8, fmt: "number" },
      { type: "bar", title: "Điểm trung bình theo kết quả", x: 6, y: 10, w: 6, h: 5, metric: { source: tableName(t.quizTable), agg: "avg", field: "Điểm" }, group: [{ field: "Kết quả" }], fmt: "number" },
    ]],
    [t.hubLead, "Lead", [
      { type: "kpi", title: "Lead mới tháng này", x: 0, y: 0, w: 3, h: 3, metric: { source: "Lead", agg: "count", time: { field: "Ngày nhận", range: { kind: "preset", preset: "this_month" } } }, fmt: "number", spark: "week" },
      { type: "kpi", title: "Đang xử lý", x: 3, y: 0, w: 3, h: 3, metric: { source: "Lead", agg: "count" }, filter: { op: "in", field: "Trạng thái", value: ["Mới", "Đã liên hệ", "Hẹn gặp"] }, fmt: "number" },
      { type: "kpi", title: "Đã chuyển deal (quý này)", x: 6, y: 0, w: 3, h: 3, metric: { source: "Lead", agg: "count", time: { field: "Ngày nhận", range: { kind: "preset", preset: "this_quarter" } } }, filter: { op: "eq", field: "Trạng thái", value: "Đã chuyển deal" }, fmt: "number" },
      { type: "kpi", title: "Quy mô nhân sự trung vị", x: 9, y: 0, w: 3, h: 3, metric: { source: "Lead", agg: "median", field: "Quy mô nhân sự" }, fmt: "number" },
      { type: "area", title: "Lead mới theo tuần", x: 0, y: 3, w: 7, h: 5, metric: { source: "Lead", agg: "count", time: { field: "Ngày nhận", bucket: "week", range: { kind: "last_n_months", n: 6 } } }, fmt: "number" },
      { type: "donut", title: "Lead theo nguồn", x: 7, y: 3, w: 5, h: 5, metric: { source: "Lead", agg: "count" }, group: [{ field: "Nguồn lead" }] },
      { type: "funnel", title: "Phễu trạng thái lead", x: 0, y: 8, w: 5, h: 5, metric: { source: "Lead", agg: "count" }, group: [{ field: "Trạng thái" }] },
      { type: "bar", title: "Lead theo ngành", x: 5, y: 8, w: 7, h: 5, metric: { source: "Lead", agg: "count" }, group: [{ field: "Ngành" }], limit: 10, order: "value_desc" },
      { type: "ranking", title: "Lead theo người phụ trách", x: 0, y: 13, w: 6, h: 5, metric: { source: "Lead", agg: "count" }, group: [{ field: "Người phụ trách" }] },
      { type: "pivot", title: "Nguồn lead theo trạng thái", x: 6, y: 13, w: 6, h: 5, metric: { source: "Lead", agg: "count" }, group: [{ field: "Nguồn lead" }, { field: "Trạng thái" }], heat: true },
    ]],
    [t.hubAcc, "Khách hàng trọng điểm", [
      { type: "kpi", title: "Tổng giá trị hợp đồng", x: 0, y: 0, w: 3, h: 3, metric: { source: "Khách hàng", agg: "sum", field: "Giá trị hợp đồng" }, fmt: "compact" },
      { type: "kpi", title: "Số khách trọng điểm", x: 3, y: 0, w: 3, h: 3, metric: { source: "Khách hàng", agg: "count" }, fmt: "number" },
      { type: "kpi", title: "Mức hài lòng trung bình", x: 6, y: 0, w: 3, h: 3, metric: { source: "Khách hàng", agg: "avg", field: "Mức hài lòng" }, fmt: "number" },
      { type: "kpi", title: "Cần chăm sóc", x: 9, y: 0, w: 3, h: 3, metric: { source: "Khách hàng", agg: "count" }, filter: { op: "eq", field: "Tình trạng", value: "Cần chăm sóc" }, fmt: "number" },
      { type: "column", title: "Giá trị gia hạn theo quý", x: 0, y: 3, w: 7, h: 5, metric: { source: "Khách hàng", agg: "sum", field: "Giá trị hợp đồng", time: { field: "Ngày gia hạn", bucket: "quarter" } }, fmt: "compact" },
      { type: "pie", title: "Giá trị theo ngành", x: 7, y: 3, w: 5, h: 5, metric: { source: "Khách hàng", agg: "sum", field: "Giá trị hợp đồng" }, group: [{ field: "Ngành" }] },
      { type: "ranking", title: "Khách có giá trị lớn nhất", x: 0, y: 8, w: 6, h: 5, metric: { source: "Khách hàng", agg: "sum", field: "Giá trị hợp đồng" }, group: [{ field: "Công ty" }], fmt: "compact" },
      { type: "boxplot", title: "Phân bố giá trị hợp đồng theo ngành", x: 6, y: 8, w: 6, h: 5, metric: { source: "Khách hàng", agg: "sum", field: "Giá trị hợp đồng" }, group: [{ field: "Ngành" }], fmt: "compact" },
    ]],
    [t.hubPlan, "Kế hoạch và OKR", [
      { type: "kpi", title: "Đầu việc tuần này", x: 0, y: 0, w: 3, h: 3, metric: { source: "Kế hoạch tuần", agg: "count", time: { field: "Tuần bắt đầu", range: { kind: "preset", preset: "this_week" } } }, fmt: "number" },
      { type: "kpi", title: "Đã hoàn thành (tuần này)", x: 3, y: 0, w: 3, h: 3, metric: { source: "Kế hoạch tuần", agg: "count", time: { field: "Tuần bắt đầu", range: { kind: "preset", preset: "this_week" } } }, filter: { op: "eq", field: "Trạng thái", value: "Hoàn thành" }, fmt: "number" },
      { type: "gauge", title: "Tiến độ OKR trung bình", x: 6, y: 0, w: 3, h: 3, metric: { source: "OKR quý 4", agg: "avg", field: "Tiến độ" }, fmt: "percent", gauge: [0, 1] },
      { type: "kpi", title: "Đầu việc trễ hạn (4 tuần)", x: 9, y: 0, w: 3, h: 3, metric: { source: "Kế hoạch tuần", agg: "count", time: { field: "Tuần bắt đầu", range: { kind: "preset", preset: "last_n_days", n: 28 } } }, filter: { op: "eq", field: "Trạng thái", value: "Trễ hạn" }, fmt: "number" },
      { type: "column", title: "Đầu việc theo tuần và trạng thái", x: 0, y: 3, w: 8, h: 5, metric: { source: "Kế hoạch tuần", agg: "count", time: { field: "Tuần bắt đầu", bucket: "week", range: { kind: "last_n_months", n: 3 } } }, group: [{ field: "Trạng thái" }], stack: "stack", fmt: "number" },
      { type: "donut", title: "Trạng thái đầu việc", x: 8, y: 3, w: 4, h: 5, metric: { source: "Kế hoạch tuần", agg: "count" }, group: [{ field: "Trạng thái" }] },
      { type: "bar", title: "Đầu việc theo người", x: 0, y: 8, w: 6, h: 5, metric: { source: "Kế hoạch tuần", agg: "count" }, group: [{ field: "Người thực hiện" }], fmt: "number" },
      { type: "bullet", title: "OKR: thực tế so với chỉ tiêu", x: 6, y: 8, w: 6, h: 5, metric: { source: "OKR quý 4", agg: "sum", field: "Thực tế" }, group: [{ field: "Mục tiêu" }], target: { table: "OKR quý 4", value_field: "Chỉ tiêu", by: { "Mục tiêu": "Mục tiêu" } } },
    ]],
    // Nguồn chỉ số "Việc" của Workhub (Module 10 mục 5.5): số trên đây là số của Manager, tính theo quyền xem việc của Manager.
    [t.hubPlan, "Việc và họp (Workhub)", [
      { type: "kpi", title: "Việc đang mở", x: 0, y: 0, w: 3, h: 3, metric: { source: "workhub:tasks", agg: "count" }, filter: { op: "in", field: "Trạng thái", value: ["Cần làm", "Đang làm", "Chờ duyệt"] }, fmt: "number" },
      { type: "kpi", title: "Việc quá hạn", x: 3, y: 0, w: 3, h: 3, metric: { source: "workhub:tasks", agg: "count" }, filter: { op: "eq", field: "Quá hạn", value: true }, fmt: "number" },
      { type: "kpi", title: "Giờ họp khách (30 ngày)", x: 6, y: 0, w: 3, h: 3, metric: { source: "workhub:tasks", agg: "sum", field: "Giờ họp", time: { field: "Giờ bắt đầu", range: { kind: "preset", preset: "last_n_days", n: 30 } } }, filter: { op: "is_not_empty", field: "Khách họp" }, fmt: "number" },
      { type: "kpi", title: "Giờ Focus đã ghi", x: 9, y: 0, w: 3, h: 3, metric: { source: "workhub:tasks", agg: "sum", field: "Giờ Focus" }, fmt: "number" },
      { type: "bar", title: "Việc quá hạn theo người", x: 0, y: 3, w: 6, h: 5, metric: { source: "workhub:tasks", agg: "count" }, filter: { op: "eq", field: "Quá hạn", value: true }, group: [{ field: "Người nhận" }], order: "value_desc", fmt: "number" },
      { type: "column", title: "Họp khách theo ngày", x: 6, y: 3, w: 6, h: 5, metric: { source: "workhub:tasks", agg: "count", time: { field: "Giờ bắt đầu", bucket: "day", range: { kind: "preset", preset: "last_n_days", n: 30 } } }, filter: { op: "is_not_empty", field: "Khách họp" }, fmt: "number" },
    ]],
  ];
  for (const [hub, name, charts] of specs) {
    const id = await dashboard(M, hub, name, charts);
    for (const k of e.people.filter((p) => p.role !== "manager").map((p) => p.key)) await M("metrics.dashboard.share.set", { dashboard_id: id, grantee_id: e.ids[k] });
    dashIds.push(id);
  }
  log("Dashboard: " + specs.length + " (" + specs.reduce((n, s) => n + s[2].length, 0) + " biểu đồ).");
}
export const dashIds: string[] = [];
