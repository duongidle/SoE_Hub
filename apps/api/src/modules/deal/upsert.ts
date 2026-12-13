import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { defineCommand } from "../../core/registry";
import { sourceOf } from "../datahub/column-source";
import { Id, ROW_EVENTS } from "../datahub/shared";
import { userAttrs } from "../datahub/user-values";
import type { Stored } from "../datahub/types";
import { loadDeals, roleCol, write } from "./payments";
import { peopleColumns } from "./participants";
import { COM_REQUEST_ROLE } from "./com-cap";

/**
 * `deal.upsert` (design module13 6.3, 11): an outside system (BPM, a form, a sheet) or an Automation adds or edits a deal by the code the deal has THERE
 * (`source` + `external_id`, kept as `source:external_id` in the column of role `ma_ngoai`, like the instalments). Calling it twice never makes a second deal.
 * The write is an ordinary write of the Manager to the Deals table (`applyRowOps` as the owner): the guards of the engine all apply, so the status Won is
 * refused (only the payment commands set it), Huỷ is the Manager's, a closed period refuses a deal that closed in it, and the cap of the % com stops a
 * split that is too high. Nothing here knows a column by name; the people are read through the role.
 */
const Pct = z.number().min(0).max(1);
export const ParticipantIn = z.object({
  email: z.string().trim().min(3).max(200).describe("Email của người tham gia (phải là thành viên của cây)."),
  role: z.string().trim().min(1).max(40).optional().describe("Vai trò trong deal (Leading, Associate, Advisor...). Bỏ trống thì theo mặc định của cột."),
  revenue_pct: Pct.optional().describe("% doanh thu, từ 0 đến 1."),
  com_pct: Pct.optional().describe("% com, từ 0 đến 1. Tổng % com của deal không vượt trần của deal."),
});

const externalKey = (source: string, id: string): string => `${source}:${id}`;

export const dealUpsertOperations = [
  defineCommand({
    name: "deal.upsert",
    summary: "Thêm hoặc sửa một deal theo mã của hệ thống ngoài (nguồn + mã ngoài); gán người tham gia theo email.",
    description:
      "Chỉ Manager của cây. Tìm deal có `Mã ngoài` = `nguồn:mã`: có thì sửa các cột trong `data`, chưa có thì tạo; gọi lại cùng mã không sinh deal trùng. " +
      "`data` gọi cột bằng mã hoặc tên, lựa chọn bằng tên. `participants` (khi có) thay toàn bộ danh sách người tham gia; khi bỏ trống thì giữ nguyên. " +
      "`request_com_pct` ghi cột `% com SoE theo Request`. Không đặt được trạng thái Won (chỉ xác nhận tiền về đặt Won); Huỷ như khi làm tay; deal đã đóng trong kỳ khoá thì bị chặn.",
    permission: "deal:payment:write",
    aiAllowed: true,
    emits: ROW_EVENTS,
    input: z.object({
      source: z.string().trim().min(1).max(40).describe("Hệ thống ngoài đặt mã (ví dụ `bpm`)."),
      external_id: z.string().trim().min(1).max(120).describe("Mã deal ở hệ thống ngoài."),
      data: z.record(z.string().min(1).max(100), z.unknown()).default({}),
      participants: z.array(ParticipantIn).max(30).optional(),
      request_com_pct: Pct.nullable().optional().describe("`% com SoE theo Request`: tổng % com của SoE mà BC chốt trong request (từ 0 đến 1). Lệch tổng % com đã chia thì cảnh báo ở deal và ở chốt kỳ, không chặn. `null` xoá. Bỏ trống thì giữ nguyên."),
    }),
    output: z.object({ deal_id: Id, created: z.boolean(), outcome: z.enum(["created", "updated", "unchanged"]) }),
    http: { method: "POST", path: "/deal/upsert", status: 200 },
    handler: async (ctx, i) => {
      const { deals } = await loadDeals(ctx);
      const ext = roleCol(deals, "ma_ngoai", false);
      if (!ext) throw new AppError("conflict", `Bảng "${deals.name}" chưa có cột giữ vai trò "ma_ngoai" (Mã ngoài của deal), nên chưa nhận \`external_id\`. Hệ thống tự thêm cột; hoặc thêm và gán vai trò ở trang Template.`, { reason: "external_id_unsupported" });
      const code = externalKey(i.source, i.external_id);
      const data: Record<string, unknown> = {};
      for (const [ref, v] of Object.entries(i.data)) {
        const col = deals.schema.tryResolve(ref);
        if (!col) throw new AppError("validation_error", `Bảng "${deals.name}" không có cột "${ref}".`, { reason: "column_not_found", column: ref });
        if (col.key === ext.key) throw new AppError("validation_error", "Mã ngoài do hệ thống ghi từ `source` và `external_id`, không đặt trong `data`.", { reason: "external_id_in_data" });
        if (col.role === "nguoi_tham_gia") throw new AppError("validation_error", `Cột "${col.name}" đặt bằng \`participants\` (theo email), không đặt trong \`data\`.`, { reason: "participants_in_data" });
        data[col.key] = v;
      }
      if (i.request_com_pct !== undefined) {
        const col = roleCol(deals, COM_REQUEST_ROLE, false);
        if (!col) throw new AppError("conflict", `Bảng "${deals.name}" chưa có cột giữ vai trò "${COM_REQUEST_ROLE}" (% com SoE theo Request). Hệ thống tự thêm cột; hoặc thêm và gán vai trò ở trang Template.`, { reason: "role_missing", role: COM_REQUEST_ROLE });
        data[col.key] = i.request_com_pct;
      }
      if (i.participants) {
        const col = peopleColumns(deals)[0];
        if (!col) throw new AppError("conflict", `Bảng "${deals.name}" chưa có cột giữ vai trò "nguoi_tham_gia".`, { reason: "role_missing", role: "nguoi_tham_gia" });
        const keys = new Set(userAttrs(col).map((a) => a.key));
        const emails = i.participants.map((p) => p.email.toLowerCase());
        if (new Set(emails).size !== emails.length) throw new AppError("validation_error", "Một người chỉ xuất hiện một lần trong danh sách người tham gia.", { reason: "duplicate_participant" });
        data[col.key] = i.participants.map((p) => {
          const attrs: Record<string, unknown> = {};
          if (p.role !== undefined && keys.has("vai_tro")) attrs.vai_tro = p.role;
          if (p.revenue_pct !== undefined && keys.has("ty_le_dt")) attrs.ty_le_dt = p.revenue_pct;
          if (p.com_pct !== undefined && keys.has("ty_le_com")) attrs.ty_le_com = p.com_pct;
          return { email: p.email, attrs };
        }) as unknown as Stored;
      }
      const expr = sourceOf(ext).cellExpr(ext, "data", "text");
      const found = (await ctx.db.execute(sql`SELECT id FROM dh_rows WHERE ${deals.acc.rows()} AND deleted_at IS NULL AND ${expr} = ${code} ORDER BY created_at LIMIT 2`)).rows as { id: string }[];
      if (found.length > 1) throw new AppError("conflict", "Có hai deal cùng mã ngoài này. Sửa một trong hai trước.", { reason: "external_id_duplicated" });
      const [r] = await write(ctx, deals, [found[0] ? { op: "update", id: found[0].id, data: data as never } : { op: "create", data: { ...data, [ext.key]: code } as never }]);
      return { deal_id: r!.id, created: r!.outcome === "created", outcome: r!.outcome === "created" ? "created" : r!.outcome === "unchanged" ? "unchanged" : "updated" };
    },
  }),
];
