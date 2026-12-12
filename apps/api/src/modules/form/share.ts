import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, BUSINESS_TIMEZONE, toActorRef } from "@soe/shared";
import type { Executor } from "@soe/db";
import { defineCommand, defineQuery } from "../../core/registry";
import { notify, NOTIFICATION_TYPES, stableId } from "../notification";
import { audiencePeople } from "./fill";
import { FormOut, summary } from "./ops";
import { Id, loadOwnForm, responseCount, stateOf, tableAlive, type FormRow } from "./shared";

/** Sharing a form (V1-S2, design module12 "V1"): who has filled, the reminder to the people who have not, the public link on or off. Owner of the form only. */
const MANAGE = { permission: "form:form:create" as const, menu: "form" as const };
const NUDGE_EVERY_HOURS = 24;
/** People reminded by one call; the rest are counted in `skipped`. */
export const NUDGE_MAX = 300;

const FormId = z.object({ form_id: Id });
const vnTime = (d: Date): string => new Intl.DateTimeFormat("vi-VN", { timeZone: BUSINESS_TIMEZONE, hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }).format(d);

/** Who of the audience has handed in at least one response, with the last one. */
async function fillers(ctx: { db: Executor }, formId: string): Promise<Map<string, { responses: number; last_at: string }>> {
  const r = await ctx.db.execute(sql`/*scope:system*/ SELECT user_id, count(*)::int AS n, max(created_at) AS last_at FROM form_responses WHERE form_id = ${formId}::uuid AND user_id IS NOT NULL GROUP BY user_id`);
  return new Map((r.rows as { user_id: string; n: number; last_at: Date | string }[]).map((x) => [x.user_id, { responses: x.n, last_at: new Date(x.last_at).toISOString() }]));
}

export const formShareOperations = [
  defineQuery({
    name: "form.response.audience",
    summary: "Ai đã điền: danh sách người được giao (Ai điền được) kèm đã hay chưa điền, số đã điền, số chưa điền.",
    description:
      "Chỉ chủ form. Form chọn người (`access = selected`): `listed = true`, `people` gồm người chọn, Leader và team của Leader đã chọn, vai trò, Guest (cùng luật với việc ai mở được form), mỗi người có `filled`, `responses`, `last_at`, `leader_name`; chưa điền xếp trước. Tối đa 1000 người (`truncated`). `reminded_at`: lần nhắc gần nhất, `can_remind_at`: sớm nhất nhắc lại được (null: nhắc được ngay). " +
      "Form mở cho mọi tài khoản hoặc cho mọi người có link không có danh sách người được giao: `listed = false`, `people` rỗng, `filled` là số người đã đăng nhập điền.",
    ...MANAGE,
    aiAllowed: true,
    input: FormId,
    output: z.object({
      listed: z.boolean(),
      access: z.string(),
      total: z.number().int().nullable(),
      filled: z.number().int(),
      pending: z.number().int().nullable(),
      truncated: z.boolean(),
      reminded_at: z.string().nullable(),
      can_remind_at: z.string().nullable(),
      people: z.array(z.object({ user_id: Id, name: z.string(), leader_name: z.string().nullable(), filled: z.boolean(), responses: z.number().int(), last_at: z.string().nullable() })),
    }),
    http: { method: "GET", path: "/forms/:form_id/responses/audience" },
    handler: async (ctx, i) => {
      const f = await loadOwnForm(ctx.db, ctx.actor.userId, i.form_id);
      const did = await fillers(ctx, f.id);
      const next = f.lastNudgeAt ? new Date(new Date(f.lastNudgeAt).getTime() + NUDGE_EVERY_HOURS * 3_600_000) : null;
      const base = { access: f.access, reminded_at: f.lastNudgeAt, can_remind_at: next && next > new Date() ? next.toISOString() : null };
      if (f.access !== "selected") return { ...base, listed: false, total: null, filled: did.size, pending: null, truncated: false, people: [] };
      const all = await audiencePeople(ctx.db, f);
      const people = all.slice(0, 1000).map((p) => ({ user_id: p.id, name: p.name, leader_name: p.leader_name, filled: did.has(p.id), responses: did.get(p.id)?.responses ?? 0, last_at: did.get(p.id)?.last_at ?? null }));
      people.sort((a, b) => Number(a.filled) - Number(b.filled) || a.name.localeCompare(b.name, "vi"));
      const filled = people.filter((p) => p.filled).length;
      return { ...base, listed: true, total: all.length, filled, pending: all.length - filled, truncated: all.length > 1000, people };
    },
  }),

  defineCommand({
    name: "form.form.nudge",
    summary: "Nhắc người chưa điền: gửi thông báo SoE Hub cho người được giao (Ai điền được) mà chưa gửi phiếu nào.",
    description:
      `Chỉ chủ form. Chỉ form đang nhận phản hồi và mở cho người được chọn (\`access = selected\`); form mở cho mọi tài khoản hoặc mọi người có link không có danh sách người được giao nên bị từ chối (\`reason: no_audience_list\`). Mỗi form nhắc tối đa một lần mỗi ${NUDGE_EVERY_HOURS} giờ: nhắc sớm hơn trả \`rate_limited\` kèm \`last_nudge_at\` và \`next_at\`. Trả \`pending\` (số người chưa điền), \`sent\` (số thông báo đã gửi; người tắt loại thông báo này không nhận), \`skipped\` (người vượt ${NUDGE_MAX} mỗi lần). Không ai chưa điền thì không gửi và không tính một lần nhắc. Thông báo thuộc tab "Cần xử lý" của người nhận, tự Xong khi họ gửi phiếu.`,
    ...MANAGE,
    aiAllowed: false,
    input: FormId,
    output: z.object({ pending: z.number().int(), sent: z.number().int(), skipped: z.number().int(), last_nudge_at: z.string().nullable() }),
    http: { method: "POST", path: "/forms/:form_id/nudge" },
    handler: async (ctx, i) => {
      const f = await loadOwnForm(ctx.db, ctx.actor.userId, i.form_id);
      if (f.access !== "selected") throw new AppError("validation_error", "Form này mở cho mọi tài khoản hoặc mọi người có link nên không có danh sách người được giao để nhắc.", { reason: "no_audience_list" });
      const st = stateOf(f, { now: new Date(), responses: await responseCount(ctx.db, f.id), tableAlive: f.tableId ? await tableAlive(ctx.db, f.tableId) : true });
      if (st.state !== "open") throw new AppError("conflict", "Form chưa nhận phản hồi, chưa nhắc được.", { reason: "form_not_open", state: st.state });
      const did = await fillers(ctx, f.id);
      const pending = (await audiencePeople(ctx.db, f)).filter((p) => !did.has(p.id));
      if (pending.length === 0) return { pending: 0, sent: 0, skipped: 0, last_nudge_at: f.lastNudgeAt };
      // The 24-hour limit is taken by one conditional UPDATE, so two calls at once cannot both pass.
      const took = await ctx.db.execute(sql`/*scope:system*/ UPDATE forms SET last_nudge_at = now(), version = version + 1, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid
        WHERE id = ${f.id}::uuid AND (last_nudge_at IS NULL OR last_nudge_at <= now() - make_interval(hours => ${NUDGE_EVERY_HOURS}::int)) RETURNING last_nudge_at`);
      if (took.rows.length === 0) {
        const last = (await loadOwnForm(ctx.db, ctx.actor.userId, f.id)).lastNudgeAt;
        const next = last ? new Date(new Date(last).getTime() + NUDGE_EVERY_HOURS * 3_600_000) : null;
        throw new AppError("rate_limited", `Đã nhắc lúc ${last ? vnTime(new Date(last)) : "?"}. Mỗi form nhắc một lần mỗi ${NUDGE_EVERY_HOURS} giờ, nhắc lại được từ ${next ? vnTime(next) : "?"}.`, { reason: "nudge_too_soon", last_nudge_at: last, next_at: next?.toISOString() ?? null });
      }
      const at = new Date((took.rows[0] as { last_nudge_at: Date | string }).last_nudge_at);
      const [o] = (await ctx.db.execute(sql`SELECT full_name FROM users WHERE /*scope:system*/ id = ${f.ownerId}::uuid`)).rows as { full_name: string | null }[];
      const targets = pending.slice(0, NUDGE_MAX);
      let sent = 0;
      // One send per person: the object is "this person's fill of this form", so that her own submit settles only her own reminder.
      for (const p of targets) {
        sent += await notify.send(ctx.db as never, {
          type: NOTIFICATION_TYPES.formNudge,
          recipients: [p.id],
          actor: toActorRef(ctx.actor),
          object: { type: "form_fill", id: `${f.id}:${p.id}` },
          sourceEventId: stableId("form.nudge", f.id, p.id, at.toISOString()),
          render: () => ({ title: "Nhắc điền form", body: `${o?.full_name ?? "Chủ form"} nhắc bạn điền form "${f.name}".`, link: `/f/${f.code}`, data: { form_id: f.id } }),
        });
      }
      ctx.audit({ type: "form", id: f.id, details: { name: f.name, nudge: true, pending: pending.length, sent } });
      return { pending: pending.length, sent, skipped: pending.length - targets.length, last_nudge_at: at.toISOString() };
    },
  }),

  defineCommand({
    name: "form.form.set_link",
    summary: "Tắt hoặc bật lại link công khai của form (form mở cho mọi người có link). Link tắt: trang link báo \"Form không nhận phản hồi qua link\", gửi bài và tải file bị từ chối; mã link giữ nguyên.",
    description: "Chỉ chủ form. Khác `form.form.rotate_link` (đổi mã, link cũ chết hẳn) và `form.form.set_status` (đóng cả form, kể cả người đăng nhập). Chỉ ảnh hưởng đường công khai (`/public/forms/:code`); form nội bộ mở bằng tài khoản không bị đổi.",
    ...MANAGE,
    aiAllowed: false,
    input: z.object({ form_id: Id, enabled: z.boolean() }),
    output: FormOut,
    http: { method: "POST", path: "/forms/:form_id/link" },
    handler: async (ctx, i) => {
      const f = await loadOwnForm(ctx.db, ctx.actor.userId, i.form_id);
      await ctx.db.execute(sql`/*scope:system*/ UPDATE forms SET link_enabled = ${i.enabled}, version = version + 1, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid WHERE id = ${f.id}::uuid`);
      ctx.audit({ type: "form", id: f.id, details: { name: f.name, link_enabled: i.enabled } });
      return summary(ctx.db, (await loadOwnForm(ctx.db, ctx.actor.userId, f.id)) as FormRow);
    },
  }),
];
