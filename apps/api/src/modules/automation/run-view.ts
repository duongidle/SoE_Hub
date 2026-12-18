import { sql } from "drizzle-orm";
import type { Executor } from "@soe/db";
import type { RunTrigger } from "./run-model";

/**
 * What the screens show about a run beyond its row (13F-C, design module13-giao-dien 2): the sentence that says what started it ("Dòng ACME được thêm"), and how many
 * steps ran. Computed here once, so the web only prints it (a number or a sentence has one place that makes it).
 */
export interface RunExtras {
  event_text: string;
  /** The name inside `event_text` the web may set in bold (a row, a deal); null when the sentence has none. */
  event_subject: string | null;
  /** Steps of the flow that ran and succeeded (a step in a loop counts once). */
  steps_done: number;
  /** Steps in the flow of the version the run used (0 when the version is gone). */
  steps_total: number;
}

const vnParts = (d: Date): { hm: string; dm: string } => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d).map((x) => [x.type, x.value]));
  return { hm: `${p.hour === "24" ? "00" : p.hour}:${p.minute}`, dm: `${p.day}/${p.month}` };
};

/** The sentence for a run. `subject` is the name of the row, deal or task the trigger read (null when it could not read one). */
export function eventSentence(t: Partial<RunTrigger> | null, subject: string | null, createdAt: Date): { text: string; subject: string | null } {
  const s = subject;
  const w = (a: string, b: string): { text: string; subject: string | null } => (s ? { text: `${a} ${s} ${b}`.trim(), subject: s } : { text: "", subject: null });
  switch (t?.kind) {
    case "row.created": return s ? w("Dòng", "được thêm") : { text: "Có dòng mới", subject: null };
    case "row.updated": return s ? w("Dòng", "được sửa") : { text: "Có dòng được sửa", subject: null };
    case "row.changed": return s ? w("Dòng", "thay đổi") : { text: "Có dòng thay đổi", subject: null };
    case "row.deleted": return s ? w("Dòng", "bị xoá") : { text: "Có dòng bị xoá", subject: null };
    case "manual": return s ? w("Chạy tay trên dòng", "") : { text: "Chạy tay", subject: null };
    case "schedule": {
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(t.scheduled_at ?? "");
      return { text: m ? `Theo lịch lúc ${m[4]} ngày ${m[3]}/${m[2]}` : "Chạy theo lịch", subject: null };
    }
    case "webhook": {
      const { hm, dm } = vnParts(createdAt);
      return { text: `Webhook lúc ${hm} ngày ${dm}`, subject: null };
    }
    case "date_offset": return s ? w("Đến ngày đã chọn của", "") : { text: "Đến ngày đã chọn", subject: null };
    case "deal.status_changed": return s ? { text: `Deal ${s} đổi trạng thái`, subject: s } : { text: "Có deal đổi trạng thái", subject: null };
    case "deal.payment_confirmed": return s ? { text: `Tiền về của deal ${s}`, subject: s } : { text: "Có tiền về một đợt", subject: null };
    case "deal.participants_changed": return s ? { text: `Người tham gia deal ${s} đổi`, subject: s } : { text: "Người tham gia deal đổi", subject: null };
    case "form.submitted": return { text: "Form được nộp", subject: null };
    case "sheet.row_added": {
      const n = (t.data as { row_number?: unknown } | undefined)?.row_number;
      return { text: typeof n === "number" ? `Dòng ${n} mới ở Google Sheet` : "Có dòng mới ở Google Sheet", subject: null };
    }
    case "task.created": return s ? { text: `Việc ${s} được tạo`, subject: s } : { text: "Có việc mới", subject: null };
    case "task.status_changed": return s ? { text: `Việc ${s} đổi trạng thái`, subject: s } : { text: "Việc đổi trạng thái", subject: null };
    case "task.decided": return s ? { text: `Việc ${s} được duyệt`, subject: s } : { text: "Việc được duyệt", subject: null };
    default: return { text: "Lượt chạy tự động", subject: null };
  }
}

interface RunLike {
  id: string;
  trigger: unknown;
  createdAt: Date;
}

/** Extras of many runs in one query (no query per run). */
export async function runExtras(db: Executor, runs: RunLike[]): Promise<Map<string, RunExtras>> {
  const out = new Map<string, RunExtras>();
  if (!runs.length) return out;
  const r = await db.execute(sql`SELECT r.id,
      (SELECT count(DISTINCT s.node_id)::int FROM automation_run_steps s WHERE s.run_id = r.id AND s.status = 'succeeded') AS done,
      coalesce(jsonb_array_length(v.flow -> 'nodes'), 0)::int AS total,
      (SELECT coalesce(nullif(s.output ->> 'row_title', ''), nullif(s.output ->> 'deal_name', ''), nullif(s.output ->> 'title', '')) FROM automation_run_steps s WHERE s.run_id = r.id AND s.node_id = r.trigger ->> 'node_id' ORDER BY s.started_at LIMIT 1) AS subject
    FROM automation_runs r LEFT JOIN automation_versions v ON v.id = r.version_id
    WHERE /*scope:system*/ r.id = ANY(${`{${runs.map((x) => x.id).join(",")}}`}::uuid[])`);
  const by = new Map((r.rows as { id: string; done: number; total: number; subject: string | null }[]).map((x) => [x.id, x]));
  for (const run of runs) {
    const x = by.get(run.id);
    const e = eventSentence(run.trigger as Partial<RunTrigger> | null, x?.subject ?? null, run.createdAt);
    out.set(run.id, { event_text: e.text, event_subject: e.subject, steps_done: x?.done ?? 0, steps_total: x?.total ?? 0 });
  }
  return out;
}
