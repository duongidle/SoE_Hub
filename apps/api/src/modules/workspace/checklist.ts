import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@soe/shared";
import { logHistory, isOpen, loadTask, rightsOf, type Ctx } from "./tasks";
import { emitTaskUpdated } from "./events";
import { recordVersion } from "./content-versions";
import { viewerOf } from "./visibility";

/**
 * The checklist of a task (design module10 3.2, 4.1): the "task item" blocks of the Description (editor JSON: `{ type: "taskItem", attrs: { checked } }`), numbered in document
 * order from 0. Reading and ticking live here once: the task panel and the Sticky note both use them. The receiver (and whoever edits every field) ticks; nobody else does.
 */
interface Node {
  type?: string;
  attrs?: Record<string, unknown>;
  text?: string;
  content?: Node[];
}
export interface ChecklistItem {
  index: number;
  text: string;
  checked: boolean;
}

const plain = (n: Node): string => (typeof n.text === "string" ? n.text : (n.content ?? []).map(plain).join(""));

/** The items of a document, in order. A nested list counts its items in the same order the editor shows them. */
export function checklistOf(doc: unknown): ChecklistItem[] {
  const out: ChecklistItem[] = [];
  const walk = (n: Node | undefined): void => {
    if (!n || typeof n !== "object") return;
    if (n.type === "taskItem") {
      // The text of the item itself, without the text of a nested list inside it.
      const own = (n.content ?? []).filter((c) => c.type !== "taskList").map(plain).join(" ").trim();
      out.push({ index: out.length, text: own, checked: n.attrs?.checked === true });
    }
    for (const c of n.content ?? []) walk(c);
  };
  walk(doc as Node);
  return out;
}

/** The same document with item `index` set to `checked` (a copy). `null` when there is no such item. */
function withChecked(doc: unknown, index: number, checked: boolean): unknown | null {
  const copy = structuredClone(doc) as Node;
  let n = -1;
  let done = false;
  const walk = (x: Node | undefined): void => {
    if (!x || typeof x !== "object" || done) return;
    if (x.type === "taskItem") {
      n += 1;
      if (n === index) {
        x.attrs = { ...(x.attrs ?? {}), checked };
        done = true;
        return;
      }
    }
    for (const c of x.content ?? []) walk(c);
  };
  walk(copy);
  return done ? copy : null;
}

export const TickInput = z.object({
  id: z.uuid(),
  index: z.number().int().min(0).max(1000),
  checked: z.boolean(),
  /** The text of the item as the caller saw it: the tick is refused when the list changed under them. */
  text: z.string().max(2000).optional(),
});
export const TickOut = z.object({ id: z.uuid(), items: z.array(z.object({ index: z.number().int(), text: z.string(), checked: z.boolean() })), version: z.number().int() });

/**
 * Ticks or unticks one item of the Description of a task. Rights: the receiver, or whoever edits every field (design 4.1: the receiver does not edit the Description
 * except for the checklist). The task must be open. The Description's version goes up by one and a version of its history is recorded, like any save.
 */
export async function tickChecklist(ctx: Ctx, i: z.output<typeof TickInput>): Promise<z.output<typeof TickOut>> {
  const v = await viewerOf(ctx);
  const t = await loadTask(ctx, v, i.id);
  const r = await rightsOf(ctx, v, t);
  if (!(r.isAssignee || r.full || r.self)) throw new AppError("forbidden", "Bạn không tick được checklist của việc này.", { reason: "field_forbidden", field: "description" });
  if (!isOpen(t.status)) throw new AppError("validation_error", "Việc đã đóng.", { reason: "task_closed" });
  const [cur] = (await ctx.db.execute(sql`SELECT content, text, version FROM ws_task_contents WHERE /*scope:system*/ task_id = ${t.id}::uuid AND region = 'description' FOR UPDATE`)).rows as { content: unknown; text: string; version: number }[];
  const items = cur ? checklistOf(cur.content) : [];
  const item = items[i.index];
  if (!cur || !item) throw new AppError("not_found", "Không có dòng checklist này.", { reason: "checklist_item_missing" });
  if (i.text !== undefined && i.text.trim() !== item.text) throw new AppError("conflict", "Checklist đã đổi: tải lại rồi tick.", { reason: "checklist_changed" });
  if (item.checked !== i.checked) {
    const next = withChecked(cur.content, i.index, i.checked);
    const version = cur.version + 1;
    await ctx.db.execute(sql`UPDATE ws_task_contents SET content = ${JSON.stringify(next)}::jsonb, version = ${version}, updated_at = now(), updated_by = ${ctx.actor.userId}::uuid WHERE /*scope:system*/ task_id = ${t.id}::uuid AND region = 'description'`);
    await recordVersion(ctx.db, { objectType: "task", objectId: t.id, region: "description", content: next, text: cur.text, version, userId: ctx.actor.userId });
    await logHistory(ctx, t.id, [{ field: "content:description", old: { version: cur.version }, new: { version } }]);
    await emitTaskUpdated(ctx, t, [{ field: "content:description", old: { version: cur.version }, new: { version } }]);
    ctx.audit({ type: "ws_task", id: t.id, details: { action: "checklist_tick", region: "description", version } });
    return { id: t.id, items: checklistOf(next), version };
  }
  return { id: t.id, items, version: cur.version };
}
