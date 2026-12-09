import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { wsTasks, type Executor } from "@soe/db";
import { systemScope } from "../../auth/access";
import { registerTransferHandler, type TransferHandler, type TransferItem } from "../transfer";
import { emitList, emitTaskUpdated } from "./events";
import { logHistory, type Change } from "./tasks";
import { recomputePrivacy } from "./visibility";

/**
 * Data transfer of Workhub (design module10 11, module1 8). The person who leaves hands over:
 * - open PUBLIC tasks: receiver, giver, current approver, follower (a task they created with no receiver gets the new person as creator, so it shows in the new Inbox);
 * - their role in the lists that are running (Đang chạy or Tạm dừng), and the ownership of those team lists.
 * Closed tasks (Xong, Huỷ, Không làm), comments and history keep the old person. NOT handed over: private tasks, personal lists, the person's own folders,
 * pins, saved views (design 4.0, 11). The default approver of a list or section is not built yet (10B).
 */
const OPEN = sql`${wsTasks.status} IN ('todo', 'doing', 'review')`;
const RANK: Record<string, number> = { manager: 3, member: 2, follower: 1 };

async function openPublicTasks(ex: Executor, from: string) {
  const watched = sql`${wsTasks.id} IN (SELECT w.task_id FROM ws_task_watchers w WHERE w.user_id = ${from}::uuid)`;
  return ex
    .select()
    .from(wsTasks)
    .where(
      and(
        systemScope(),
        isNull(wsTasks.deletedAt),
        OPEN,
        eq(wsTasks.isPrivate, false),
        sql`(${wsTasks.assigneeId} = ${from}::uuid OR ${wsTasks.assignerId} = ${from}::uuid OR ${wsTasks.currentApproverId} = ${from}::uuid OR (${wsTasks.assigneeId} IS NULL AND ${wsTasks.createdBy} = ${from}::uuid) OR ${watched})`,
      ),
    );
}

async function runningLists(ex: Executor, from: string) {
  const r = await ex.execute(sql`SELECT l.id, l.name, l.tree_id, l.owner_id, l.kind, m.role FROM ws_list_members m JOIN ws_lists l ON l.id = m.list_id
    WHERE /*scope:system*/ m.user_id = ${from}::uuid AND l.kind = 'team' AND l.deleted_at IS NULL AND l.status IN ('active', 'paused') ORDER BY l.created_at`);
  return r.rows as { id: string; name: string; tree_id: string | null; owner_id: string; kind: string; role: string }[];
}

export const workspaceTransferHandler: TransferHandler = {
  key: "workspace",
  label: "Workhub (việc mở, vai trò trong list)",
  async preview(ex, from) {
    const items: TransferItem[] = (await openPublicTasks(ex, from)).map((t) => ({ type: "ws_task", id: t.id, label: t.name, action: "move" as const }));
    for (const l of await runningLists(ex, from)) items.push({ type: "ws_list_role", id: l.id, label: l.name, action: "move" });
    return items;
  },
  async execute(ex, from, to, _opts, actor) {
    const ctx = { db: ex, actor, requestId: null };
    const items: TransferItem[] = [];
    const before = await openPublicTasks(ex, from);
    const changes = new Map<string, Change[]>();
    const note = (id: string, c: Change) => changes.set(id, [...(changes.get(id) ?? []), c]);
    if (before.length > 0) {
      const ids = before.map((t) => t.id);
      for (const t of before) {
        if (t.assigneeId === from) note(t.id, { field: "assignee_id", old: from, new: to });
        if (t.assignerId === from) note(t.id, { field: "assigner_id", old: from, new: to });
        if (t.currentApproverId === from) note(t.id, { field: "current_approver_id", old: from, new: to });
      }
      await ex
        .update(wsTasks)
        .set({
          assigneeId: sql`CASE WHEN ${wsTasks.assigneeId} = ${from}::uuid THEN ${to}::uuid ELSE ${wsTasks.assigneeId} END`,
          assignerId: sql`CASE WHEN ${wsTasks.assignerId} = ${from}::uuid THEN ${to}::uuid ELSE ${wsTasks.assignerId} END`,
          currentApproverId: sql`CASE WHEN ${wsTasks.currentApproverId} = ${from}::uuid THEN ${to}::uuid ELSE ${wsTasks.currentApproverId} END`,
          createdBy: sql`CASE WHEN ${wsTasks.assigneeId} IS NULL AND ${wsTasks.createdBy} = ${from}::uuid THEN ${to}::uuid ELSE ${wsTasks.createdBy} END`,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${wsTasks.version} + 1`,
        })
        .where(and(systemScope(), inArray(wsTasks.id, ids)));
      const w = await ex.execute(sql`DELETE FROM ws_task_watchers WHERE /*scope:system*/ user_id = ${from}::uuid AND task_id = ANY(${`{${ids.join(",")}}`}::uuid[]) RETURNING task_id`);
      for (const r of w.rows as { task_id: string }[]) {
        await ex.execute(sql`INSERT INTO ws_task_watchers (task_id, user_id) VALUES (${r.task_id}::uuid, ${to}::uuid) /*scope:system*/ ON CONFLICT DO NOTHING`);
        note(r.task_id, { field: "watchers", old: from, new: to });
      }
      // Giver and receiver may now be the same person: the privacy of each task is computed again (design 4.0).
      for (const f of await recomputePrivacy(ex, { ids })) note(f.id, { field: "is_private", old: !f.isPrivate, new: f.isPrivate });
      const after = await ex.select().from(wsTasks).where(and(systemScope(), inArray(wsTasks.id, ids)));
      for (const t of after) {
        const ch = changes.get(t.id) ?? [{ field: "created_by", old: from, new: to }];
        await logHistory(ctx, t.id, ch);
        await emitTaskUpdated(ctx, t, ch);
        items.push({ type: "ws_task", id: t.id, label: t.name, action: "move" });
      }
    }
    for (const l of await runningLists(ex, from)) {
      const has = (await ex.execute(sql`SELECT role FROM ws_list_members WHERE /*scope:system*/ list_id = ${l.id}::uuid AND user_id = ${to}::uuid`)).rows[0] as { role: string } | undefined;
      if (has) {
        // The new person already belongs to the list: they keep the higher of the two roles.
        if ((RANK[l.role] ?? 0) > (RANK[has.role] ?? 0)) await ex.execute(sql`UPDATE ws_list_members SET role = ${l.role} WHERE /*scope:system*/ list_id = ${l.id}::uuid AND user_id = ${to}::uuid`);
        await ex.execute(sql`DELETE FROM ws_list_members WHERE /*scope:system*/ list_id = ${l.id}::uuid AND user_id = ${from}::uuid`);
      } else await ex.execute(sql`UPDATE ws_list_members SET user_id = ${to}::uuid WHERE /*scope:system*/ list_id = ${l.id}::uuid AND user_id = ${from}::uuid`);
      if (l.owner_id === from) await ex.execute(sql`UPDATE ws_lists SET owner_id = ${to}::uuid, version = version + 1, updated_at = now(), updated_by = ${actor.userId}::uuid WHERE /*scope:system*/ id = ${l.id}::uuid`);
      await emitList(ctx, { id: l.id, treeId: l.tree_id, ownerId: l.owner_id === from ? to : l.owner_id, kind: l.kind }, "members_changed");
      items.push({ type: "ws_list_role", id: l.id, label: l.name, action: "move" });
    }
    return items;
  },
};

registerTransferHandler(workspaceTransferHandler);
