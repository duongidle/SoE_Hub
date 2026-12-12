import { z } from "zod";
import type { EventDef } from "../../core/events";

/** Events of Quản lý Deal that only automations listen to (design module13 5, 11). No SSE signal: they carry ids, the screens reload through the row events. */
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
];
