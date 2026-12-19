import { sql } from "drizzle-orm";
import type { Flow } from "@soe/shared";
import type { Executor } from "@soe/db";
import type { FlowIssue } from "./publish-check";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The trigger "Form được nộp" of a form with no place to save never fires: the form takes no answer (design module7 7S-5). Said when the flow is checked
 * (so before it is switched on), not left to silence. A form that is gone or someone else's is not this check's business.
 */
export async function formIssues(db: Executor, flow: Flow): Promise<FlowIssue[]> {
  const out: FlowIssue[] = [];
  for (const n of flow.nodes) {
    const id = n.type === "trigger.form.submitted" ? (n.config as { form_id?: unknown }).form_id : null;
    if (typeof id !== "string" || !UUID.test(id)) continue;
    const r = await db.execute(sql`/*scope:system*/ SELECT name, table_id FROM forms WHERE id = ${id}::uuid AND deleted_at IS NULL`);
    const f = r.rows[0] as { name: string; table_id: string | null } | undefined;
    if (f && !f.table_id) out.push({ node_id: n.id, path: "form_id", code: "form_no_table", message: `Form "${f.name}" chưa có nơi lưu phản hồi nên không có phiếu nào được nộp. Chọn nơi lưu cho form trước.` });
  }
  return out;
}
