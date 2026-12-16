import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { wsTasks, type Executor } from "@soe/db";
import { systemScope } from "../../auth/access";
import { registerTransferHandler, type TransferHandler, type TransferItem } from "../transfer";
import { emitList, emitTaskUpdated } from "./events";
import { logHistory, type Change } from "./tasks";
import { recomputePrivacy } from "./visibility";

/**
 * Data transfer of Workhub (design module10 11, module1 8). The person who leaves hands over:
 * - open PUBLIC tasks: receiver, giver, current approver, an approver still to come of a configured chain (`pending_approver_ids`), follower (a task they created
 *   with no receiver gets the new person as creator, so it shows in the new Inbox);
 * - their role in the lists that are running (Đang chạy or Tạm dừng), and the ownership of those team lists;
 * - their place as default approver of a team list or of a section of one, and as next approver of a team list's configured chain (design 3.9, 11).
 * Closed tasks (Xong, Huỷ, Không làm), comments and history keep the old person. NOT handed over: private tasks, personal lists, the person's own folders,
 * pins, saved views (design 4.0, 11). A chain where the new person already stands keeps them once (the old place is dropped).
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
        sql`(${wsTasks.assigneeId} = ${from}::uuid OR ${wsTasks.assignerId} = ${from}::uuid OR ${wsTasks.currentApproverId} = ${from}::uuid OR ${from}::uuid = ANY(${wsTasks.pendingApproverIds}) OR (${wsTasks.assigneeId} IS NULL AND ${wsTasks.createdBy} = ${from}::uuid) OR ${watched})`,
      ),
    );
}

/** A chain of approvers with `from` replaced by `to`; `to` already in it (or equal to `first`, the approver before the chain) keeps its own place only. */
function swapIn(ids: string[], from: string, to: string, first: string | null = null): string[] {
  const swapped = ids.includes(to) ? ids.filter((x) => x !== from) : ids.map((x) => (x === from ? to : x));
  return swapped.filter((x) => x !== first);
}

/** Team lists (not deleted) where `from` is the default approver or a next approver, and sections of team lists where `from` is the default approver. */
async function approverPlaces(ex: Executor, from: string) {
  const lists = (await ex.execute(sql`SELECT id, name, tree_id, owner_id, kind, default_approver_id, next_approver_ids FROM ws_lists
    WHERE /*scope:system*/ kind = 'team' AND deleted_at IS NULL AND (default_approver_id = ${from}::uuid OR ${from}::uuid = ANY(next_approver_ids)) ORDER BY created_at`)).rows as {
    id: string; name: string; tree_id: string | null; owner_id: string; kind: string; default_approver_id: string | null; next_approver_ids: string[];
  }[];
  const sections = (await ex.execute(sql`SELECT s.id, s.name, s.list_id, l.name AS list_name, l.tree_id, l.owner_id, l.kind FROM ws_sections s JOIN ws_lists l ON l.id = s.list_id
    WHERE /*scope:system*/ s.default_approver_id = ${from}::uuid AND s.deleted_at IS NULL AND l.kind = 'team' AND l.deleted_at IS NULL ORDER BY s.created_at`)).rows as {
    id: string; name: string; list_id: string; list_name: string; tree_id: string | null; owner_id: string; kind: string;
  }[];
  return { lists, sections };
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
    const places = await approverPlaces(ex, from);
    for (const l of places.lists) items.push({ type: "ws_list_approver", id: l.id, label: l.name, action: "move" });
    for (const x of places.sections) items.push({ type: "ws_section_approver", id: x.id, label: `${x.list_name} / ${x.name}`, action: "move" });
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
        const pending = t.pendingApproverIds ?? [];
        if (pending.includes(from)) note(t.id, { field: "pending_approver_ids", old: pending, new: swapIn(pending, from, to) });
      }
      await ex
        .update(wsTasks)
        .set({
          assigneeId: sql`CASE WHEN ${wsTasks.assigneeId} = ${from}::uuid THEN ${to}::uuid ELSE ${wsTasks.assigneeId} END`,
          assignerId: sql`CASE WHEN ${wsTasks.assignerId} = ${from}::uuid THEN ${to}::uuid ELSE ${wsTasks.assignerId} END`,
          currentApproverId: sql`CASE WHEN ${wsTasks.currentApproverId} = ${from}::uuid THEN ${to}::uuid ELSE ${wsTasks.currentApproverId} END`,
          // `to` already waiting further in the chain keeps that one place; else it takes the place of `from`.
          pendingApproverIds: sql`CASE WHEN ${to}::uuid = ANY(${wsTasks.pendingApproverIds}) THEN array_remove(${wsTasks.pendingApproverIds}, ${from}::uuid) ELSE array_replace(${wsTasks.pendingApproverIds}, ${from}::uuid, ${to}::uuid) END`,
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
    // Default approver and configured chain of team lists, default approver of their sections (design 11). Applies to the next "Báo xong"; tasks already in
    // review were handled above (current approver, pending approvers).
    const places = await approverPlaces(ex, from);
    for (const l of places.lists) {
      const first = l.default_approver_id === from ? to : l.default_approver_id;
      const next = swapIn(l.next_approver_ids ?? [], from, to, first);
      await ex.execute(sql`UPDATE ws_lists SET default_approver_id = ${first}::uuid, next_approver_ids = ${`{${next.join(",")}}`}::uuid[], version = version + 1, updated_at = now(), updated_by = ${actor.userId}::uuid
        WHERE /*scope:system*/ id = ${l.id}::uuid`);
      await emitList(ctx, { id: l.id, treeId: l.tree_id, ownerId: l.owner_id, kind: l.kind, name: l.name }, "updated");
      items.push({ type: "ws_list_approver", id: l.id, label: l.name, action: "move" });
    }
    const touched = new Map<string, (typeof places.sections)[number]>();
    for (const x of places.sections) {
      await ex.execute(sql`UPDATE ws_sections SET default_approver_id = ${to}::uuid, version = version + 1, updated_at = now(), updated_by = ${actor.userId}::uuid WHERE /*scope:system*/ id = ${x.id}::uuid`);
      touched.set(x.list_id, x);
      items.push({ type: "ws_section_approver", id: x.id, label: `${x.list_name} / ${x.name}`, action: "move" });
    }
    for (const [listId, x] of touched) await emitList(ctx, { id: listId, treeId: x.tree_id, ownerId: x.owner_id, kind: x.kind, name: x.list_name }, "sections_changed");
    return items;
  },
};

registerTransferHandler(workspaceTransferHandler);
