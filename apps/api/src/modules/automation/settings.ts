import { z } from "zod";
import { AUTOMATION_MAX_PERSONAL_DEFAULT } from "@soe/shared";
import { registerSettings, type SettingDef } from "../system/settings-catalog";

/** Admin settings of Automation (read by the commands, the runner and the HTTP node). A file of its own so the runner can read them without importing the commands. */
export const AUTOMATION_SETTINGS = {
  maxPersonal: {
    key: "automation.max_personal",
    label: "Automation cá nhân tối đa mỗi người",
    description: "Số automation cá nhân (không tính đã xoá) một người được tạo.",
    schema: z.number().int().min(1).max(200),
    default: AUTOMATION_MAX_PERSONAL_DEFAULT,
  } satisfies SettingDef<number>,
  maxConcurrent: {
    key: "automation.max_concurrent",
    label: "Số lượt automation chạy cùng lúc",
    description: "Số lượt chạy automation tối đa chạy đồng thời trên toàn hệ thống; các lượt khác xếp hàng.",
    schema: z.number().int().min(1).max(16),
    default: 4,
  } satisfies SettingDef<number>,
  httpEnabled: {
    key: "automation.http_enabled",
    label: "Cho automation gọi HTTP ra ngoài",
    description: "Tắt thì mọi bước HTTP của automation báo lỗi, không gọi ra ngoài. Webhook vào không bị ảnh hưởng.",
    schema: z.boolean(),
    default: true,
  } satisfies SettingDef<boolean>,
};
registerSettings(AUTOMATION_SETTINGS.maxPersonal);
registerSettings(AUTOMATION_SETTINGS.maxConcurrent);
registerSettings(AUTOMATION_SETTINGS.httpEnabled);
