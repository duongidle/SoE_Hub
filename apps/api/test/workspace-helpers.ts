import { randomUUID } from "node:crypto";
import { wsListMembers, wsListPermissions, wsLists, newId } from "@soe/db";
import { nameKey } from "../src/modules/workspace/lists";
import type { TestApp } from "./helpers";

/** A list inserted by fixture, bypassing the commands (for tests of the visibility function and of other modules). */
export async function makeList(
  t: TestApp,
  o: { ownerId: string; treeId: string; kind?: "team" | "personal"; status?: string; members?: { userId: string; role: "manager" | "member" | "follower" }[]; seeOthersOff?: ("manager" | "member" | "follower")[]; name?: string },
): Promise<string> {
  const id = newId();
  const db = t.c.db.db;
  const name = o.name ?? `List ${randomUUID().slice(0, 8)}`;
  await db.insert(wsLists).values({ id, name, nameKey: nameKey(name), kind: o.kind ?? "team", treeId: o.treeId, ownerId: o.ownerId, status: o.status ?? "active", createdBy: o.ownerId, updatedBy: o.ownerId });
  const members = o.members ?? [{ userId: o.ownerId, role: "manager" as const }];
  if (members.length) await db.insert(wsListMembers).values(members.map((m) => ({ listId: id, userId: m.userId, role: m.role })));
  for (const role of o.seeOthersOff ?? []) await db.insert(wsListPermissions).values({ listId: id, role, permission: "see_others", allowed: false });
  return id;
}
