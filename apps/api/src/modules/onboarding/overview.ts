import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, BUSINESS_TIMEZONE, businessDate, toActorRef } from "@soe/shared";
import { defineCommand, defineQuery } from "../../core/registry";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { GROUPS, evaluatePlan, groupOf } from "./checkpoints";
import { Id, guardAi, loadPerson, planFrom } from "./shared";
import { DONE_AT, TASK_JOIN } from "./workhub";

type State = "passed" | "failed" | "running" | "not_yet";
/** Colour of a column of the follow-up table: all met = passed; one failed = failed; else running (some started) or not yet. */
const stateOf = (c: { passed: number; failed: number; running: number; total: number }): State | null =>
  c.total === 0 ? null : c.passed === c.total ? "passed" : c.failed > 0 ? "failed" : c.running > 0 || c.passed > 0 ? "running" : "not_yet";

const NUDGE_EVERY_HOURS = 24;
const vnDate = (d: Date): string => new Intl.DateTimeFormat("vi-VN", { timeZone: BUSINESS_TIMEZONE, day: "2-digit", month: "2-digit" }).format(d);

/**
 * The follow-up page (design module9 7): one row per person on a plan. Manager: the whole tree; Leader: the team and the plans they follow.
 * Numbers come from `evaluatePlan`, the same function as `progress.get` (one place computes a checkpoint).
 */
export const overviewOperations = [
  defineQuery({
    name: "onboarding.overview",
    summary: "Trang Theo dõi onboarding: mỗi dòng một nhân sự (lộ trình, tuần hiện tại/tổng, tiến độ, checkpoint đạt/tổng, cột theo nhóm, việc trễ, kết quả cuối). Manager xem cả cây, Leader xem team và lộ trình đang theo dõi.",
    description: "Mỗi dòng có `mentor_id`, `mentor_name` (Leader trực tiếp, không có thì Manager của cây) và `last_mentor_nudge_at` (lần nhắc mentor gần nhất, `onboarding.plan.nudge_mentor`). Lọc theo team (`leader_id`), lộ trình gốc (`source_plan_id`: các lộ trình nhân bản/gắn từ nó), tên (`q`), trạng thái (mặc định `active`). `groups` có các nhóm `test, mockup, on_job, qna, daily, other`, mỗi nhóm `{passed, total, state}`; `state`: `passed`, `failed`, `running`, `not_yet` (màu của ô).",
    permission: "onboarding:path:read",
    aiAllowed: true,
    input: z.object({ leader_id: Id.optional(), source_plan_id: Id.optional(), q: z.string().trim().max(200).optional(), status: z.enum(["active", "completed", "stopped", "all"]).default("active") }),
    output: z.array(z.record(z.string(), z.unknown())),
    http: { method: "GET", path: "/onboarding/overview" },
    handler: async (ctx, i) => {
      await guardAi(ctx);
      const me = await loadPerson(ctx.db, ctx.actor.userId);
      if (!me) return [];
      const a = ctx.actor.userId;
      const plans = (await ctx.db.execute(sql`/*scope:system*/ SELECT p.*, u.full_name AS staff_name, m.leader_id, l.full_name AS leader_name, m.manager_id, mg.full_name AS manager_name
        FROM onb_plans p JOIN users u ON u.id = p.staff_id LEFT JOIN org_memberships m ON m.user_id = p.staff_id AND m.valid_to IS NULL LEFT JOIN users l ON l.id = m.leader_id LEFT JOIN users mg ON mg.id = m.manager_id
        WHERE p.staff_id IS NOT NULL AND p.start_date IS NOT NULL AND (m.leader_id = ${a}::uuid OR (${me.roles.includes("manager")} AND p.tree_id = ${a}::uuid) OR ${a}::uuid = ANY(p.followers))
          ${i.status === "all" ? sql`` : sql`AND p.status = ${i.status}`} ${i.leader_id ? sql`AND m.leader_id = ${i.leader_id}::uuid` : sql``}
          ${i.source_plan_id ? sql`AND p.source_plan_id = ${i.source_plan_id}::uuid` : sql``} ${i.q ? sql`AND (p.name ILIKE ${`%${i.q}%`} OR u.full_name ILIKE ${`%${i.q}%`})` : sql``}
        ORDER BY u.full_name LIMIT 300`)).rows as Record<string, unknown>[];
      if (plans.length === 0) return [];
      const ids = `{${plans.map((p) => p.id as string).join(",")}}`;
      const occ = new Map(((await ctx.db.execute(sql`/*scope:system*/ SELECT o.plan_id, count(*)::int AS total, count(${DONE_AT})::int AS done,
          count(*) FILTER (WHERE ${DONE_AT} IS NULL AND o.due_at IS NOT NULL AND o.due_at < now())::int AS overdue FROM onb_occurrences o ${TASK_JOIN} WHERE o.plan_id = ANY(${ids}::uuid[]) GROUP BY o.plan_id`)).rows as { plan_id: string; total: number; done: number; overdue: number }[]).map((r) => [r.plan_id, r]));
      const weeks = new Map(((await ctx.db.execute(sql`/*scope:system*/ SELECT plan_id, count(*)::int AS n FROM onb_weeks WHERE plan_id = ANY(${ids}::uuid[]) GROUP BY plan_id`)).rows as { plan_id: string; n: number }[]).map((r) => [r.plan_id, r.n]));
      const today = new Date(`${businessDate(new Date())}T00:00:00Z`).getTime();
      const out: Record<string, unknown>[] = [];
      const BATCH = 5;
      for (let s = 0; s < plans.length; s += BATCH) {
        out.push(...(await Promise.all(plans.slice(s, s + BATCH).map(async (r) => {
          const plan = planFrom(r);
          const cps = await evaluatePlan(ctx, plan);
          const groups: Record<string, { passed: number; failed: number; running: number; total: number }> = {};
          for (const g of GROUPS) groups[g] = { passed: 0, failed: 0, running: 0, total: 0 };
          for (const { cp, status } of cps) {
            const g = groups[groupOf(cp)]!;
            g.total++;
            if (status === "passed" || status === "passed_late") g.passed++;
            else if (status === "failed") g.failed++;
            else if (status === "running") g.running++;
          }
          const o = occ.get(plan.id);
          const total = weeks.get(plan.id) ?? 0;
          const week = Math.floor((today - new Date(`${plan.startDate}T00:00:00Z`).getTime()) / 604800000) + 1;
          return {
            plan_id: plan.id, plan_name: plan.name, source_plan_id: plan.sourcePlanId, status: plan.status, staff_id: plan.staffId, staff_name: r.staff_name, leader_id: r.leader_id ?? null, leader_name: r.leader_name ?? null,
            mentor_id: r.leader_id ?? r.manager_id ?? null, mentor_name: r.leader_id ? (r.leader_name ?? null) : (r.manager_name ?? null),
            last_mentor_nudge_at: r.mentor_nudged_at ? new Date(r.mentor_nudged_at as string | Date).toISOString() : null,
            start_date: plan.startDate, current_week: Math.max(1, Math.min(week, total || week)), total_weeks: total,
            progress_pct: o && o.total > 0 ? Math.round((o.done / o.total) * 100) : 0, items_done: o?.done ?? 0, items_total: o?.total ?? 0, overdue: o?.overdue ?? 0,
            checkpoints_passed: cps.filter((c) => c.status === "passed" || c.status === "passed_late").length, checkpoints_total: cps.length,
            groups: Object.fromEntries(Object.entries(groups).filter(([, g]) => g.total > 0).map(([k, g]) => [k, { passed: g.passed, total: g.total, state: stateOf(g) }])),
            final_result: plan.finalResult,
          };
        }))));
      }
      return out;
    },
  }),

  defineCommand({
    name: "onboarding.plan.nudge_mentor",
    summary: "Nhắc mentor của một người mới đang trễ: gửi thông báo SoE Hub cho mentor kèm các việc đang trễ (tên và hạn).",
    description:
      "Mentor = Leader trực tiếp của người mới, không có thì Manager của cây. Người gọi cần thấy lộ trình ở trang Theo dõi (Leader của team, Manager của cây, người theo dõi); mentor tự nhắc mình thì bị từ chối (`you_are_mentor`). Chỉ lộ trình đang chạy và đang có việc trễ (`not_late`). Mỗi người mới tối đa một lần mỗi " + NUDGE_EVERY_HOURS + " giờ (nhắc sớm hơn: `rate_limited` kèm `last_nudge_at`, `next_at`). Người mới không có mentor: `no_mentor`. " +
      "Trả mentor, danh sách việc trễ (tối đa 20), `sent` (0 nếu mentor tắt loại thông báo này). Thông báo thuộc tab Cần xử lý của mentor (chỉ Xong tay).",
    permission: "onboarding:path:read",
    aiAllowed: false,
    input: z.object({ plan_id: Id }),
    output: z.object({
      plan_id: Id,
      mentor_id: Id,
      mentor_name: z.string().nullable(),
      late_total: z.number().int(),
      late_items: z.array(z.object({ name: z.string(), due_at: z.string() })),
      sent: z.number().int(),
      last_nudge_at: z.string(),
    }),
    http: { method: "POST", path: "/onboarding/plans/:plan_id/nudge-mentor" },
    handler: async (ctx, i) => {
      await guardAi(ctx);
      const me = await loadPerson(ctx.db, ctx.actor.userId);
      if (!me) throw new AppError("not_found", "Không tìm thấy lộ trình.");
      const a = ctx.actor.userId;
      // Same visibility as the follow-up page (`onboarding.overview`): a person who is not meant to see this plan there does not find it here.
      const [p] = (await ctx.db.execute(sql`/*scope:system*/ SELECT p.id, p.name, p.status, p.staff_id, u.full_name AS staff_name, m.leader_id, m.manager_id, mg.full_name AS manager_name, l.full_name AS leader_name
        FROM onb_plans p JOIN users u ON u.id = p.staff_id LEFT JOIN org_memberships m ON m.user_id = p.staff_id AND m.valid_to IS NULL LEFT JOIN users l ON l.id = m.leader_id LEFT JOIN users mg ON mg.id = m.manager_id
        WHERE p.id = ${i.plan_id}::uuid AND p.staff_id IS NOT NULL AND p.start_date IS NOT NULL AND (m.leader_id = ${a}::uuid OR (${me.roles.includes("manager")} AND p.tree_id = ${a}::uuid) OR ${a}::uuid = ANY(p.followers))`)).rows as Record<string, unknown>[];
      if (!p) throw new AppError("not_found", "Không tìm thấy lộ trình.");
      if (p.status !== "active") throw new AppError("conflict", "Lộ trình này không còn chạy.", { reason: "plan_not_active" });
      const mentorId = (p.leader_id ?? p.manager_id ?? null) as string | null;
      if (!mentorId) throw new AppError("validation_error", "Người này chưa có mentor (Leader hay Manager) để nhắc.", { reason: "no_mentor" });
      if (mentorId === a) throw new AppError("validation_error", "Bạn chính là mentor của người này.", { reason: "you_are_mentor" });
      const mentorName = (p.leader_id ? p.leader_name : p.manager_name) as string | null;
      // The late items are the ones the follow-up page counts as `overdue` (an occurrence with a deadline in the past and no finished task).
      const late = (await ctx.db.execute(sql`/*scope:system*/ SELECT i.name, o.due_at FROM onb_occurrences o JOIN onb_items i ON i.id = o.item_id ${TASK_JOIN}
        WHERE o.plan_id = ${i.plan_id}::uuid AND ${DONE_AT} IS NULL AND o.due_at IS NOT NULL AND o.due_at < now() ORDER BY o.due_at LIMIT 20`)).rows as { name: string; due_at: Date | string }[];
      const lateTotal = ((await ctx.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM onb_occurrences o ${TASK_JOIN} WHERE o.plan_id = ${i.plan_id}::uuid AND ${DONE_AT} IS NULL AND o.due_at IS NOT NULL AND o.due_at < now()`)).rows as { n: number }[])[0]?.n ?? 0;
      if (lateTotal === 0) throw new AppError("conflict", "Người này chưa có việc trễ.", { reason: "not_late" });
      // One reminder per newcomer per 24 hours, taken by one conditional UPDATE so that two calls at once cannot both pass.
      const took = await ctx.db.execute(sql`/*scope:system*/ UPDATE onb_plans SET mentor_nudged_at = now() WHERE id = ${i.plan_id}::uuid AND (mentor_nudged_at IS NULL OR mentor_nudged_at <= now() - make_interval(hours => ${NUDGE_EVERY_HOURS}::int)) RETURNING mentor_nudged_at`);
      if (took.rows.length === 0) {
        const [r] = (await ctx.db.execute(sql`/*scope:system*/ SELECT mentor_nudged_at FROM onb_plans WHERE id = ${i.plan_id}::uuid`)).rows as { mentor_nudged_at: Date | string }[];
        const last = new Date(r!.mentor_nudged_at);
        const next = new Date(last.getTime() + NUDGE_EVERY_HOURS * 3_600_000);
        throw new AppError("rate_limited", `Đã nhắc mentor của ${p.staff_name as string} lúc ${vnDate(last)}. Mỗi người mới nhắc một lần mỗi ${NUDGE_EVERY_HOURS} giờ.`, { reason: "nudge_too_soon", last_nudge_at: last.toISOString(), next_at: next.toISOString() });
      }
      const at = new Date((took.rows[0] as { mentor_nudged_at: Date | string }).mentor_nudged_at);
      const items = late.map((x) => ({ name: x.name, due_at: new Date(x.due_at).toISOString() }));
      const list = items.slice(0, 5).map((x) => `"${x.name}" (hạn ${vnDate(new Date(x.due_at))})`).join(", ");
      const more = lateTotal > 5 ? ` và ${lateTotal - 5} việc khác` : "";
      const sent = await notify.send(ctx.db as never, {
        type: NOTIFICATION_TYPES.onboardingMentorNudge,
        recipients: [mentorId],
        actor: toActorRef(ctx.actor),
        object: { type: "onboarding_plan", id: i.plan_id },
        sourceEventId: stableId("onb.mentor_nudge", i.plan_id, at.toISOString()),
        render: () => ({ title: `${p.staff_name as string} đang trễ ${lateTotal} việc`, body: `${list}${more}.`, link: `/onboarding/nhan-su/${i.plan_id}`, data: { plan_id: i.plan_id, late: lateTotal } }),
      });
      ctx.audit({ type: "onboarding_plan", id: i.plan_id, details: { action: "nudge_mentor", mentor_id: mentorId, late: lateTotal, sent } });
      return { plan_id: i.plan_id, mentor_id: mentorId, mentor_name: mentorName, late_total: lateTotal, late_items: items, sent, last_nudge_at: at.toISOString() };
    },
  }),
];
