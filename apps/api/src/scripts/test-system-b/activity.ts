import { runDueRules, runMorningDigest } from "../../modules/deal/due";
import { notify, NOTIFICATION_TYPES, stableId } from "../../modules/notification";
import { notificationDef } from "../../modules/notification/notify";
import { addDays, backdate, hhmm, log, pick, readJson, rint, wdayOf, type Env } from "./common";
import { dashIds } from "./ops";
import { dashboard, type ChartSpec } from "./charts";
import { MOCKUP_CRITERIA } from "../../modules/onboarding/sample";

/**
 * Hoạt động gần đây của hệ thống (design/du-lieu-he-thong-test.md mục 6): thông báo 14 ngày gần nhất cho từng người, thông báo chung của Manager,
 * nhắc hẹn sắp tới, dashboard ghim ở Tổng quan, "mở gần đây".
 * Bản tin buổi sáng và nhắc hạn deal/đợt thanh toán do chính job của hệ thống chạy cho từng ngày (tham số `now`); tiền về dựng lại từ sự kiện xác nhận tiền về
 * của đợt seed deal, dùng đúng mẫu chữ của loại thông báo. Chỉ ngày giờ tạo/đọc thông báo được đặt lại bằng SQL.
 */
export async function seedActivity(e: Env): Promise<void> {
  const M = e.call("mgr");
  const days = (n: number): string[] => Array.from({ length: n }, (_, i) => addDays(e.today, -(n - i))); // n ngày trước hôm nay, cũ -> mới
  const stage = (await e.sql<{ t: string }>("SELECT clock_timestamp() AS t"))[0]!.t;
  // 1. dọn thông báo sinh lúc seed: giữ bài chờ chấm / đã chấm / bài duyệt gần đây, dựng lại phần còn lại từ đầu
  const cut = addDays(e.today, -14);
  await backdate(e, async () => {
    await e.owner.query("DELETE FROM notifications WHERE type NOT IN ('form.grade.pending','form.graded','post.pending','post.approved','post.returned')");
    await e.owner.query(`DELETE FROM notifications n USING form_responses r WHERE n.type IN ('form.grade.pending','form.graded') AND r.id = (n.data->>'response_id')::uuid AND r.created_at < $1::date`, [cut]);
    await e.owner.query(`UPDATE notifications n SET created_at = r.created_at + interval '2 minutes' FROM form_responses r WHERE n.type = 'form.grade.pending' AND r.id = (n.data->>'response_id')::uuid`);
    await e.owner.query(`UPDATE notifications n SET created_at = coalesce(s.graded_at, r.created_at) + interval '1 minute' FROM form_responses r JOIN form_scores s ON s.response_id = r.id WHERE n.type = 'form.graded' AND r.id = (n.data->>'response_id')::uuid`);
    await e.owner.query(`DELETE FROM notifications n USING post_versions v WHERE n.type IN ('post.approved','post.returned') AND v.post_id = (n.data->>'post_id')::uuid AND v.version = (n.data->>'version')::int AND coalesce(v.decided_at, v.submitted_at) < $1::date`, [cut]);
    await e.owner.query(`UPDATE notifications n SET created_at = coalesce(v.decided_at, v.submitted_at) + interval '3 minutes' FROM post_versions v WHERE n.type IN ('post.approved','post.returned') AND v.post_id = (n.data->>'post_id')::uuid AND v.version = (n.data->>'version')::int`);
    await e.owner.query(`UPDATE notifications n SET created_at = v.submitted_at + interval '1 minute' FROM post_versions v WHERE n.type = 'post.pending' AND v.post_id = (n.data->>'post_id')::uuid AND v.version = (n.data->>'version')::int AND v.status = 'pending'`);
    await e.owner.query(`DELETE FROM notifications n WHERE n.type = 'post.pending' AND NOT EXISTS (SELECT 1 FROM post_versions v WHERE v.post_id = (n.data->>'post_id')::uuid AND v.version = (n.data->>'version')::int AND v.status = 'pending')`);
  });
  // 2. bản tin buổi sáng và nhắc hạn: job thật của hệ thống chạy cho từng ngày làm việc
  const stampSince = async (since: string, day: string, h: number): Promise<void> => {
    await e.owner.query("UPDATE notifications SET created_at = $2::date + make_interval(mins => $3 + (abs(hashtext(id::text)) % 20)) - interval '7 hours' WHERE created_at >= $1::timestamptz", [since, day, h * 60]);
  };
  let nd = 0, nm = 0;
  for (const day of days(14)) {
    if (wdayOf(day) > 5) continue;
    const now = new Date(Date.parse(day + "T01:00:00Z")); // 08:00 giờ Việt Nam
    const t = (await e.sql<{ t: string }>("SELECT clock_timestamp() AS t"))[0]!.t;
    await e.owner.query("UPDATE system_settings SET value = to_jsonb($1::text) WHERE key LIKE 'deal.due_rules.last_run:%'", [addDays(day, -1)]); // job thật chạy lại cho ngày đã qua: lùi mốc "lần chạy cuối"
    nd += await runDueRules(e.db, now);
    nm += await runMorningDigest(e.db, now);
    await stampSince(t, day, 8);
  }
  await e.owner.query("UPDATE system_settings SET value = to_jsonb($1::text) WHERE key LIKE 'deal.due_rules.last_run:%'", [e.today]);
  log("Thông báo: bản tin buổi sáng " + nm + ", nhắc hạn " + nd + ".");
  // 3. tiền về (dựng từ sự kiện xác nhận tiền về của deal gần nhất)
  const evs = await e.sql<{ payload: { deals: { deal_id: string; deal: string; payments: number; user_ids: string[] }[]; table_id: string }; id: string }>("SELECT id, payload FROM outbox WHERE event = 'deal.payment.confirmed' ORDER BY created_at DESC, id DESC LIMIT 36");
  const def = notificationDef(NOTIFICATION_TYPES.dealPaymentConfirmed)!;
  const deps = { db: e.db, secret: e.c.config.AUTH_SECRET } as never;
  let np = 0;
  const wk = days(13).filter((d) => wdayOf(d) <= 5);
  for (const [i, ev] of evs.reverse().entries()) {
    const day = wk[Math.min(wk.length - 1, Math.floor((i * wk.length) / evs.length))]!;
    const t = (await e.sql<{ t: string }>("SELECT clock_timestamp() AS t"))[0]!.t;
    np += await notify.send(e.db, {
      type: NOTIFICATION_TYPES.dealPaymentConfirmed, recipients: ev.payload.deals.flatMap((d) => d.user_ids.map((u) => ({ userId: u, key: d.deal_id, ctx: d }))),
      sourceEventId: stableId("seed.payment", ev.id),
      render: (u, by, ctx) => def.render({ payload: ev.payload } as never, u, by, ctx, deps) as never,
    });
    await e.owner.query("UPDATE notifications SET created_at = $2::date + make_interval(mins => $3 + (abs(hashtext(id::text)) % 240)) - interval '7 hours' WHERE created_at >= $1::timestamptz", [t, day, 10 * 60]);
  }
  log("Thông báo: " + np + " tiền về.");
  // 4. thông báo chung
  const ann: { who: string; ago: number; title: string; body: string; important: boolean; scope: Record<string, unknown> }[] = [
    { who: "mgr", ago: 12, title: "Lịch review pipeline cuối năm", body: "Từ tuần sau review pipeline vào sáng thứ Hai, 9:30, thay cho chiều thứ Sáu. Mỗi người chuẩn bị danh sách deal mở, deal quá hạn chốt và việc cần hỗ trợ từ Leader.", important: false, scope: { trees: [e.ids.mgr] } },
    { who: "mgr", ago: 9, title: "Chốt kỳ com tháng 11 vào ngày 1/12", body: "Mọi người rà cột Cần chấm lại và xác nhận tiền về còn treo trước 17:00 ngày 30/11. Deal có tiền về chưa ghép vào đợt thanh toán thì báo Leader để ghép trước khi chốt.", important: true, scope: { trees: [e.ids.mgr] } },
    { who: "ld1", ago: 6, title: "Buổi chia sẻ bài học deal thứ Năm", body: "Thứ Năm 15:00, team Khuê chia sẻ hai deal thắng quý này và một deal thua vì tích hợp kế toán. Ai rảnh vào nghe, có ghi lại để đưa vào Knowledge.", important: false, scope: { teams: [e.ids.ld1] } },
    { who: "mgr", ago: 3, title: "Khảo sát công cụ làm việc quý 4", body: "Khảo sát mất khoảng 5 phút, kết quả dùng để quyết định ưu tiên cải thiện trong quý 1. Vào mục Dynamic Form để điền trước thứ Tư.", important: false, scope: { trees: [e.ids.mgr] } },
    { who: "mgr", ago: 1, title: "Cập nhật chính sách com áp dụng từ tháng 12", body: "Bảng tỉ lệ com theo nguồn lead, level và performance không đổi. Cách tính Associate và Advisor vẫn như tháng trước. Có thắc mắc hỏi Hà trước ngày chốt kỳ.", important: true, scope: { trees: [e.ids.mgr] } },
  ];
  for (const a of ann) {
    const t = (await e.sql<{ t: string }>("SELECT clock_timestamp() AS t"))[0]!.t;
    const res = await e.call(a.who)("announcement.send", { title: a.title, body: a.body, important: a.important, scope: a.scope });
    const day = addDays(e.today, -a.ago);
    await e.owner.query("UPDATE notifications SET created_at = $2::date + interval '9 hours 5 minutes' - interval '7 hours' + (abs(hashtext(id::text)) % 90) * interval '1 minute' WHERE created_at >= $1::timestamptz", [t, day]);
    await e.owner.query("UPDATE announcements SET created_at = $2::date + interval '9 hours 5 minutes' - interval '7 hours' WHERE id = $1", [res.id, day]);
  }
  log("Thông báo chung: " + ann.length + ".");
  // 5. nhắc hẹn sắp tới
  const tplId = (await e.sql<{ id: string }>("SELECT master_table_id AS id FROM dh_templates WHERE scope = 'tree' AND deleted_at IS NULL AND name = 'Deals'"))[0]!.id;
  const keyOf = async (n: string): Promise<string> => (await e.sql<{ key: string }>("SELECT key FROM dh_columns WHERE table_id = $1 AND name = $2 AND deleted_at IS NULL", [tplId, n]))[0]!.key;
  const KC = { name: await keyOf("Tên công ty"), parts: await keyOf("Người tham gia"), status: await keyOf("Status"), start: await keyOf("Start date") };
  const stOpts = new Map(((await e.sql<{ config: { options: { id: string; name: string }[] } }>("SELECT config FROM dh_columns WHERE table_id = $1 AND key = $2", [tplId, KC.status]))[0]!.config.options).map((o) => [o.id, o.name]));
  const recent = await e.sql<{ id: string; d: Record<string, any> }>("SELECT id, data AS d FROM dh_rows WHERE table_id = $1 AND deleted_at IS NULL AND data->>$2 >= $3", [tplId, KC.start, addDays(e.today, -120)]); // eslint-disable-line @typescript-eslint/no-explicit-any
  const open = recent.filter((x) => ["Open", "Pending", undefined].includes(stOpts.get(x.d[KC.status]))).map((x) => ({ id: x.id, owner: (x.d[KC.parts] as { id: string }[] | undefined)?.[0]?.id ?? "", name: String(x.d[KC.name]) }));
  let nr = 0;
  const reminderTexts = ["Gọi lại {kh} xác nhận lịch buổi trình bày giải pháp", "Gửi báo giá đợt 2 cho {kh} trước 16:00", "Hỏi {kh} về người ký hợp đồng và mã số thuế", "Chuẩn bị kịch bản buổi gặp {kh}", "Nhắc {kh} thanh toán đợt tiếp theo", "Rà lại BANT của {kh} sau cuộc họp"];
  const GENERIC = ["Duyệt bài đang chờ ở Knowledge và AI Hub", "Rà cột Cần chấm lại trước khi chốt kỳ", "Họp một-một hằng tuần với Leader", "Cập nhật BANT cho các deal mở trong tuần", "Chuẩn bị nội dung buổi review pipeline", "Xem lại tiền về chưa ghép đợt thanh toán"];
  const r = e.rng(700);
  for (const p of e.people) {
    const mine = open.filter((x) => x.owner === e.ids[p.key]);
    const n = p.role === "user" ? rint(r, 2, 4) : 3;
    for (let k = 0; k < n; k++) {
      const d = mine.length ? pick(r, mine) : null;
      const due = addDays(e.today, 1 + k * 2 + rint(r, 0, 1));
      const content = d ? pick(r, reminderTexts).replace("{kh}", d.name) : GENERIC[(k + p.key.length) % GENERIC.length]!;
      await e.call(p.key)("reminder.create", { content, due_at: due + "T" + hhmm(rint(r, 8, 16) * 60 + pick(r, [0, 30])), repeat: "none", ...(d && k === 0 ? { object: { type: "deal", id: d.id } } : {}) });
      nr++;
    }
    if (p.role !== "manager") { await e.call(p.key)("reminder.create", { content: "Họp review pipeline với Leader", due_at: addDays(e.today, 1) + "T09:30", repeat: "weekly", weekdays: [1] }); nr++; }
  }
  await e.owner.query("UPDATE reminders SET created_at = $1::date + interval '2 hours' - (abs(hashtext(id::text)) % 6) * interval '1 day'", [e.today]);
  log("Nhắc hẹn: " + nr + ".");
  // 6. trạng thái đã đọc: thông báo cũ phần lớn đã đọc, thông báo mới còn chưa đọc
  await e.owner.query(`UPDATE notifications SET read_at = created_at + (5 + abs(hashtext(id::text)) % 700) * interval '1 minute'
    WHERE read_at IS NULL AND created_at < now() - interval '2 days' AND (abs(hashtext(id::text || 'r')) % 100) < 78`);
  await e.owner.query(`UPDATE notifications SET read_at = created_at + (5 + abs(hashtext(id::text)) % 400) * interval '1 minute'
    WHERE read_at IS NULL AND created_at >= now() - interval '2 days' AND created_at < now() - interval '1 day' AND (abs(hashtext(id::text || 'r')) % 100) < 45`);
  void stage; void M;
  // 7. dashboard của từng người, ghim ở Tổng quan theo vai trò (chỉ ghim được dashboard của chính mình)
  const hubOf = async (key: string, name: string): Promise<string | undefined> => (await e.sql<{ id: string }>("SELECT id FROM dh_datahubs WHERE owner_id = $1 AND name = $2 AND deleted_at IS NULL", [e.ids[key], name]))[0]?.id;
  const teamCfg = readJson<{ plan_week: { task: string; kpi: string }[] }>("onboarding/team.json");
  const GROUPS = ["Gặp khách", "Soạn đề xuất", "Chăm sóc khách", "Báo cáo", "Học sản phẩm", "Họp nội bộ"];
  /** Datahub riêng của từng người: danh sách việc cần làm của chính họ (dashboard chỉ đọc bảng cùng datahub, và chỉ ghim được dashboard của mình). */
  const myTasks = async (p: Env["people"][number]): Promise<string> => {
    const U = e.call(p.key);
    const hub = (await U("datahub.datahub.create", { name: "Việc của tôi", icon: "clipboard" })).id as string;
    const t = await U("datahub.table.create", { datahub_id: hub, name: "Việc cần làm" });
    const add = async (name: string, type: string, config?: Record<string, unknown>) => U("datahub.column.create", { table_id: t.id, name, type, ...(config ? { config } : {}) });
    await add("Việc", "text"); await add("Khách hàng", "text"); await add("Nhóm việc", "single_select", { options: GROUPS.map((name) => ({ name })) }); await add("Hạn", "date");
    await add("Trạng thái", "single_select", { options: ["Chưa làm", "Đang làm", "Xong"].map((name) => ({ name })) }); await add("Ưu tiên", "single_select", { options: ["Cao", "Trung bình", "Thấp"].map((name) => ({ name })) });
    const mineNames = recent.filter((x) => (x.d[KC.parts] as { id: string }[] | undefined)?.[0]?.id === e.ids[p.key]).map((x) => String(x.d[KC.name]));
    const rr = e.rng(900 + p.key.charCodeAt(2) + p.key.length * 31);
    const ops = Array.from({ length: 30 }, () => {
      const due = addDays(e.today, rint(rr, -16, 14));
      const done = due < e.today ? rr() < 0.8 : rr() < 0.1;
      const task = pick(rr, teamCfg.plan_week).task;
      return { op: "create", data: { Việc: task, "Khách hàng": mineNames.length ? pick(rr, mineNames) : "Nội bộ", "Nhóm việc": pick(rr, GROUPS), Hạn: due, "Trạng thái": done ? "Xong" : due <= addDays(e.today, 2) ? "Đang làm" : pick(rr, ["Chưa làm", "Chưa làm", "Đang làm"]), "Ưu tiên": pick(rr, ["Cao", "Trung bình", "Trung bình", "Thấp"]) } };
    });
    await U("datahub.row.batch", { table_id: t.id, ops });
    return dashboard(U, hub, "Việc của tôi", [
      { type: "kpi", title: "Việc đang mở", x: 0, y: 0, w: 3, h: 3, metric: { source: "Việc cần làm", agg: "count" }, filter: { op: "neq", field: "Trạng thái", value: "Xong" }, fmt: "number" },
      { type: "kpi", title: "Việc đến hạn trong 7 ngày", x: 3, y: 0, w: 3, h: 3, metric: { source: "Việc cần làm", agg: "count", time: { field: "Hạn", range: { kind: "between", from: e.today, to: addDays(e.today, 7) } } }, filter: { op: "neq", field: "Trạng thái", value: "Xong" }, fmt: "number" },
      { type: "kpi", title: "Đã xong 14 ngày qua", x: 6, y: 0, w: 3, h: 3, metric: { source: "Việc cần làm", agg: "count", time: { field: "Hạn", range: { kind: "between", from: addDays(e.today, -14), to: e.today } } }, filter: { op: "eq", field: "Trạng thái", value: "Xong" }, fmt: "number", spark: "day" },
      { type: "kpi", title: "Việc ưu tiên cao còn mở", x: 9, y: 0, w: 3, h: 3, metric: { source: "Việc cần làm", agg: "count" }, filter: { and: [{ op: "eq", field: "Ưu tiên", value: "Cao" }, { op: "neq", field: "Trạng thái", value: "Xong" }] }, fmt: "number" },
      { type: "column", title: "Việc theo tuần (hạn)", x: 0, y: 3, w: 7, h: 5, metric: { source: "Việc cần làm", agg: "count", time: { field: "Hạn", bucket: "week" } }, group: [{ field: "Trạng thái" }], stack: "stack", fmt: "number" },
      { type: "donut", title: "Việc theo trạng thái", x: 7, y: 3, w: 5, h: 5, metric: { source: "Việc cần làm", agg: "count" }, group: [{ field: "Trạng thái" }] },
      { type: "bar", title: "Việc theo nhóm", x: 0, y: 8, w: 6, h: 5, metric: { source: "Việc cần làm", agg: "count" }, group: [{ field: "Nhóm việc" }], order: "value_desc", fmt: "number" },
      { type: "table", title: "Việc theo khách hàng", x: 6, y: 8, w: 6, h: 5, metric: { source: "Việc cần làm", agg: "count" }, group: [{ field: "Khách hàng" }], order: "value_desc", limit: 8 },
    ]);
  };
  const onboardingCharts = (tests: string[]): ChartSpec[] => [
    { type: "kpi", title: "Câu Q&A đã gửi", x: 0, y: 0, w: 3, h: 3, metric: { source: "Q&A", agg: "count" }, fmt: "number" },
    { type: "kpi", title: "Bài thu hoạch on-job", x: 3, y: 0, w: 3, h: 3, metric: { source: "Bài thu hoạch on-job", agg: "count" }, fmt: "number" },
    { type: "kpi", title: "Phiếu chấm mockup", x: 6, y: 0, w: 3, h: 3, metric: { source: "Phiếu chấm mockup", agg: "count" }, fmt: "number" },
    { type: "gauge", title: "Điểm kiểm tra sản phẩm cơ bản", x: 9, y: 0, w: 3, h: 3, metric: { source: tests[0]!, agg: "avg", field: "Điểm" }, fmt: "number", gauge: [0, 100] },
    { type: "column", title: "Câu Q&A theo tháng", x: 0, y: 3, w: 7, h: 5, metric: { source: "Q&A", agg: "count", time: { field: "Ngày", bucket: "month" } }, fmt: "number" },
    { type: "donut", title: "Đánh giá của Leader trên Q&A", x: 7, y: 3, w: 5, h: 5, metric: { source: "Q&A", agg: "count" }, group: [{ field: "Đánh giá" }] },
    { type: "bar", title: "Điểm phiếu chấm mockup theo tiêu chí", x: 0, y: 8, w: 7, h: 5, multi: MOCKUP_CRITERIA.slice(0, 6).map(([label]) => ({ source: "Phiếu chấm mockup", agg: "avg", field: label, label })), fmt: "number" },
    { type: "ranking", title: "Câu Q&A theo người", x: 7, y: 8, w: 5, h: 5, metric: { source: "Q&A", agg: "count" }, group: [{ field: "Người điền" }] },
  ];
  const mine: Record<string, string[]> = {};
  for (const p of e.people) {
    if (p.role === "manager") continue;
    (mine[p.key] ??= []).push(await myTasks(p));
    if (p.role === "leader" && e.people.some((x) => x.onboard && x.leader === p.key)) {
      const ob = await hubOf(p.key, "Onboarding");
      if (ob) {
        const tn = (await e.sql<{ name: string }>("SELECT t.name FROM dh_tables t JOIN forms f ON f.table_id = t.id WHERE t.datahub_id = $1 AND f.name = ANY($2) AND t.deleted_at IS NULL", [ob, ["Test sản phẩm cơ bản"]])).map((x) => x.name);
        if (tn.length) (mine[p.key] ??= []).push(await dashboard(e.call(p.key), ob, "Onboarding của team", onboardingCharts(tn)));
      }
    }
  }
  const dealDash = (await e.sql<{ id: string }>("SELECT id FROM mt_dashboards WHERE name = 'Deals' AND deleted_at IS NULL"))[0]?.id;
  const dash = Object.fromEntries((await e.sql<{ id: string; name: string }>("SELECT id, name FROM mt_dashboards WHERE name = ANY($1) AND deleted_at IS NULL", [["Báo cáo ngày", "Khảo sát và kiểm tra", "Lead", "Khách hàng trọng điểm", "Kế hoạch và OKR"]])).map((x) => [x.name, x.id]));
  const pinMgr = [dealDash, dash["Lead"], dash["Kế hoạch và OKR"], dash["Khách hàng trọng điểm"], dash["Báo cáo ngày"]].filter((x): x is string => !!x);
  const pinsOf = (key: string): string[] => (key === "mgr" ? pinMgr : mine[key] ?? []);
  for (const p of e.people) {
    const U = e.call(p.key);
    if (pinsOf(p.key).length) await U("home.prefs.set", { key: "home.dashboard_tabs", value: pinsOf(p.key) });
    const hubs = ((await U("datahub.datahub.list", {})) as { items?: { id: string; name: string }[] } | { id: string; name: string }[]);
    const list = Array.isArray(hubs) ? hubs : hubs.items ?? [];
    const keep = list.filter((h) => ["Quản lý Deal", "Theo dõi lead", "Kế hoạch SoE", "Vận hành SoE", "Khách hàng trọng điểm"].includes(h.name)).map((h) => h.id).slice(0, 8);
    if (keep.length) await U("home.prefs.set", { key: "datahub.pins", value: keep });
  }
  // mở gần đây: mỗi người mở vài dashboard, datahub, bài, skill theo thứ tự
  const posts = await e.sql<{ id: string; kind: string }>("SELECT id, kind FROM posts WHERE status = 'published' AND archived_at IS NULL ORDER BY view_count DESC LIMIT 40");
  for (const p of e.people) {
    const U = e.call(p.key);
    const seq: [string, Record<string, unknown>][] = [];
    for (const id of pinsOf(p.key).slice(0, 3).reverse()) seq.push(["metrics.dashboard.view", { dashboard_id: id }]);
    const art = posts.filter((x) => x.kind === "article")[rint(r, 0, 15)];
    const skl = posts.filter((x) => x.kind === "skill")[rint(r, 0, 8)];
    if (art) seq.push(["knowledge.article.get", { id: art.id }]);
    if (skl) seq.push(["skill.package.get", { id: skl.id }]);
    for (const [name, input] of seq) await U(name, input).catch(() => undefined);
  }
  log("Tổng quan: dashboard đã ghim cho " + e.people.length + " người; mở gần đây đã nạp.");
  void dashIds;
}
