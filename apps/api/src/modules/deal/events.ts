import { z } from "zod";
import type { EventDef } from "../../core/events";

export const PERIOD_CHANGED_EVENT = "deal.period.changed";

/** Events of Quản lý Deal for automations and notifications (design module13 5, 11; module6 3.2). No SSE signal: they carry ids, the screens reload through the row events. */
export const dealEvents: EventDef[] = [
  {
    name: "deal.status.changed",
    version: 1,
    description: "Cột Status (vai trò trang_thai) của một dòng đổi, bởi bất kỳ đường ghi nào (tay, import, API, automation, hệ thống đặt Won). Nói theo nghĩa của lựa chọn (open, won, lost, disqualified, converted, cancelled), không theo tên. Dòng mới tạo có Status thì from là null.",
    schema: z.object({
      table_id: z.uuid(),
      row_id: z.uuid(),
      from_meaning: z.string().nullable(),
      to_meaning: z.string().nullable(),
      from_option: z.string().nullable(),
      to_option: z.string().nullable(),
    }),
    audience: () => null,
  },
  {
    name: PERIOD_CHANGED_EVENT,
    version: 1,
    description: "Manager chốt kỳ (`op: closed`) hoặc mở lại kỳ (`op: reopened`) một tháng của cây (`month` dạng YYYY-MM). Không chứa lý do mở lại hay số liệu. Dùng để báo người tham gia các deal có tiền về hoặc đóng trong tháng đó.",
    schema: z.object({ manager_id: z.uuid(), month: z.string().regex(/^\d{4}-\d{2}$/), op: z.enum(["closed", "reopened"]) }),
    audience: () => null,
  },
];
