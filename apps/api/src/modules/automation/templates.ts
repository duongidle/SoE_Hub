import type { Flow } from "@soe/shared";

/**
 * The template library for personal automations (design module13 9): four starting points. A template is a draft with the blanks left to the person (a table, a column, a list);
 * "Dùng mẫu" makes a new Nháp of the person and opens it, `publish_check` tells what is still empty.
 */
export const TEMPLATE_KEYS = ["row_created_notify", "form_to_task", "date_reminder", "apps_script_row"] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export interface AutomationTemplate {
  key: TemplateKey;
  name: string;
  description: string;
  /** What the person fills in after using it. */
  to_fill: string[];
  build(userId: string): Flow;
}

type Node = Flow["nodes"][number];
const node = (id: string, type: string, config: Record<string, unknown>, label?: string): Node => ({ id, type, label: label ?? "", config }) as Node;
const edge = (source: string, target: string) => ({ source, target, handle: null });

export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  {
    key: "row_created_notify",
    name: "Dòng mới ở bảng: báo cho tôi",
    description: "Mỗi khi bảng có dòng mới, tôi nhận một thông báo.",
    to_fill: ["Bảng theo dõi"],
    build: (userId) => ({
      nodes: [node("t1", "trigger.row.created", { table_id: "" }, "Có dòng mới"), node("n1", "notify.send", { recipients: [{ kind: "user", user_id: userId }], title: "Có dòng mới", body: "Bảng vừa có một dòng mới." })],
      edges: [edge("t1", "n1")],
    }) as Flow,
  },
  {
    key: "form_to_task",
    name: "Form được nộp: tạo việc",
    description: "Mỗi khi có người nộp form, tạo một việc trong list đã chọn.",
    to_fill: ["Form", "List nhận việc"],
    build: () => ({
      nodes: [node("t1", "trigger.form.submitted", { form_id: "" }, "Form được nộp"), node("k1", "task.create", { list_id: "", title: "Xử lý phiếu {t1.response_id}" }, "Tạo việc")],
      edges: [edge("t1", "k1")],
    }) as Flow,
  },
  {
    key: "date_reminder",
    name: "Nhắc tôi trước hoặc sau ngày đã chọn",
    description: "Trước ngày ở một cột của dòng 1 ngày, tôi nhận lời nhắc (08:00).",
    to_fill: ["Bảng", "Cột ngày"],
    build: (userId) => ({
      nodes: [
        node("t1", "trigger.date_offset", { table_id: "", column: "", direction: "before", amount: 1, unit: "day", at_time: "08:00", more: [] }, "Trước hoặc sau ngày đã chọn"),
        node("n1", "notify.send", { recipients: [{ kind: "user", user_id: userId }], title: "Sắp tới hạn", body: "Một dòng sắp tới ngày {t1.due_at}." }),
      ],
      edges: [edge("t1", "n1")],
    }) as Flow,
  },
  {
    key: "apps_script_row",
    name: "Apps Script gọi vào: thêm dòng",
    description: "Google Apps Script gửi dữ liệu tới địa chỉ webhook; mỗi lần gọi thêm một dòng vào bảng.",
    to_fill: ["Bảng nhận dòng", "Cột và giá trị từ nội dung gửi tới"],
    build: () => ({
      nodes: [node("t1", "trigger.webhook", { sync: false, sample: { name: "Ví dụ", amount: 100 } }, "Webhook vào"), node("c1", "data.row.create", { table_id: "", values: {} }, "Thêm dòng")],
      edges: [edge("t1", "c1")],
    }) as Flow,
  },
];
