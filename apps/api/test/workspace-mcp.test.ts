import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/** Stage 10F: the six Workhub MCP tools (design module10 10) and the mention suggestions. Invented data only. Tree A: MgrA > LeaderA > UserA1, MgrA > UserA2. Tree B: MgrB. */
let t: TestApp;
let org: Org;
type Menus = Record<string, "read" | "write" | "full">;
const WS_WRITE: Menus = { workspace: "write" };
const WS_READ: Menus = { workspace: "read" };

async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
  const r = await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: `Bearer ${token}` }, payload: { jsonrpc: "2.0", id: 1, method, params } });
  return r.json();
}
/** A connection of a person and a caller of its tools. */
async function connect(userId: string, menus: Menus = WS_WRITE) {
  const tk = await activeToken(t, userId, [], { menus, name: "claude-test" });
  const tool = async (name: string, args: Record<string, unknown> = {}) => (await rpc(tk.token, "tools/call", { name, arguments: args })).result as { isError?: boolean; structuredContent: any; content: { text: string }[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const list = async () => ((await rpc(tk.token, "tools/list")).result.tools as { name: string }[]).map((x) => x.name);
  return { tool, list, token: tk.token };
}
const WS_TOOLS = ["ws_find", "tasks_list", "task_get", "tasks_save", "task_action", "task_comment"];

let leader: Awaited<ReturnType<typeof connect>>;
let userA1: Awaited<ReturnType<typeof connect>>;
let listId = "";

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA, org.userB1, org.mgrB]) await unlimit(t, p.id);
  leader = await connect(org.leaderA.id);
  userA1 = await connect(org.userA1.id);
  listId = await makeList(t, { ownerId: org.leaderA.id, treeId: org.mgrA.id, name: "Dự án Hoa Mai", members: [{ userId: org.leaderA.id, role: "manager" }, { userId: org.userA1.id, role: "member" }] });
});
afterAll(async () => {
  await t.close();
});

describe("tools/list", () => {
  it("the six tools follow the workspace menu: read has three, write has six, no menu has none; the selective tools stay within 30 and the generic ones are all there", async () => {
    expect((await (await connect(org.userA1.id, WS_READ)).list()).filter((n) => WS_TOOLS.includes(n)).sort()).toEqual(["task_get", "tasks_list", "ws_find"]);
    expect((await userA1.list()).filter((n) => WS_TOOLS.includes(n)).sort()).toEqual([...WS_TOOLS].sort());
    expect((await (await connect(org.userA1.id, { datahub: "write" })).list()).filter((n) => WS_TOOLS.includes(n))).toEqual([]);
    const all = await (await connect(org.userA1.id, { deal: "write", datahub: "write", form: "write", knowledge: "write", aihub: "write", workspace: "write", notify: "write", feedback: "write" })).list();
    // Module 5 4.1: up to 30 selective tools, besides the generic soe_* ones.
    expect(all.filter((n) => !n.startsWith("soe_")).length).toBeLessThanOrEqual(30);
    expect(all).toEqual(expect.arrayContaining(["soe_whoami", "soe_operations", "soe_describe", "soe_call"]));
  });
});

describe("ws_find", () => {
  it("one match returns its id; several matches come back as candidates with an instruction to ask", async () => {
    const one = (await leader.tool("ws_find", { q: org.userA2.name, kinds: ["person"] })).structuredContent;
    expect(one.people).toEqual([{ id: org.userA2.id, name: org.userA2.name }]);
    expect(one.ambiguous).toBeUndefined();
    const many = (await leader.tool("ws_find", { q: "UserA", kinds: ["person"] })).structuredContent;
    expect(many.people.map((p: { id: string }) => p.id).sort()).toEqual([org.userA1.id, org.userA2.id].sort());
    expect(many.ambiguous).toEqual(["people"]);
    expect(many.note).toContain("Ask the user");
    const lists = (await leader.tool("ws_find", { q: "hoa mai", kinds: ["list"] })).structuredContent;
    expect(lists.lists.map((l: { id: string }) => l.id)).toEqual([listId]);
    const nobody = (await leader.tool("ws_find", { q: "Khong Ai Ten Vay", kinds: ["person"] })).structuredContent;
    expect(nobody.people).toEqual([]);
  });
});

describe("tasks_save and the readers", () => {
  it("turns minutes into several tasks for several people; each item is reported on its own; a retry with the same request_id makes no duplicates", async () => {
    const args = {
      request_id: `minutes-${Date.now()}`,
      tasks: [
        { name: "Gửi báo giá cho khách ABC", assignee_id: org.userA1.id, list_id: listId, due_date: "2099-03-01", due_time: "17:00", priority: "high", description: "## Việc\n\nGửi bản **báo giá v2**.", children: [{ name: "Soát số liệu", assignee_id: org.userA1.id }, { name: "Xin duyệt giá", assignee_id: org.userA1.id }] },
        { name: "Chuẩn bị tài liệu họp", assignee_id: org.userA2.id, due_date: "2099-03-02", priority: "medium" },
        { name: "Việc gửi cho người không có", assignee_id: "00000000-0000-7000-8000-00000000dead" },
        { text: `Gọi lại khách XYZ ngày mai !cao` },
        { priority: "low" },
      ],
    };
    const r = (await leader.tool("tasks_save", args)).structuredContent;
    expect(r.saved).toBe(3);
    expect(r.failed).toBe(2);
    const [a, b, bad, free, noName] = r.results;
    expect(a).toMatchObject({ ok: true, name: "Gửi báo giá cho khách ABC" });
    expect(a.children).toHaveLength(2);
    expect(a.children.every((c: { ok: boolean }) => c.ok)).toBe(true);
    expect(b.ok).toBe(true);
    expect(bad.ok).toBe(false);
    expect(bad.error.code).toBeTruthy();
    expect(free).toMatchObject({ ok: true });
    expect(noName.error.details.reason).toBe("name_required");
    // the quick-add recogniser filled the date and priority of the free sentence; the name has no date text
    const got = (await leader.tool("task_get", { id: free.id })).structuredContent;
    expect(got).toMatchObject({ priority: "high" });
    expect(got.due_date).toBe(new Date(Date.now() + 31 * 3600_000).toISOString().slice(0, 10));
    expect(got.name).toContain("Gọi lại khách XYZ");
    expect(free.inbox).toBe(true);

    // the same request again: nothing new
    const again = (await leader.tool("tasks_save", args)).structuredContent;
    expect(again.results[0].id).toBe(a.id);
    expect(again.results[1].id).toBe(b.id);
    const count = ((await t.c.db.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM ws_tasks WHERE name = 'Gửi báo giá cho khách ABC'`)).rows[0] as { n: number }).n;
    expect(count).toBe(1);

    // the receiver sees it with the markdown and the sub-tasks
    const mine = (await userA1.tool("task_get", { id: a.id })).structuredContent;
    expect(mine.description).toContain("**báo giá v2**");
    expect(mine.children).toHaveLength(2);
    expect(mine).toMatchObject({ assignee_id: org.userA1.id, assigner_id: org.leaderA.id, due_date: "2099-03-01", priority: "high" });

    // tasks_list: compact table, filtered
    const l = (await userA1.tool("tasks_list", { assignee_id: org.userA1.id })).structuredContent;
    expect(l.columns.slice(0, 3)).toEqual(["_id", "_version", "name"]);
    const names = l.rows.map((x: unknown[]) => x[2]);
    expect(names).toContain("Gửi báo giá cho khách ABC");
    expect(names).not.toContain("Chuẩn bị tài liệu họp");
    const a2 = (await as(t, org.userA2.id)("workspace.task.list", { assignee_id: org.userA2.id })) as { items: { name: string }[] };
    expect(a2.items.some((x) => x.name === "Chuẩn bị tài liệu họp")).toBe(true);
  });

  it("an update needs the version, saves only what the caller may change, and keeps the other items going", async () => {
    const made = (await leader.tool("tasks_save", { tasks: [{ name: "Việc để sửa", assignee_id: org.userA1.id, due_date: "2099-04-01", priority: "low" }] })).structuredContent.results[0];
    const r = (await leader.tool("tasks_save", { tasks: [{ id: made.id, priority: "high" }, { id: made.id, version: made.version, priority: "high" }, { id: made.id, version: made.version, name: "Việc đã sửa tên" }] })).structuredContent;
    expect(r.results[0].error.details.reason).toBe("version_required");
    expect(r.results[1].ok).toBe(true);
    expect(r.results[2].ok).toBe(false); // the version moved on after the second item
    expect(r.results[2].error.code).toBe("conflict");
    // the receiver cannot move the deadline: the operation refuses, the tool does not decide
    const fresh = (await userA1.tool("task_get", { id: made.id })).structuredContent;
    const refused = (await userA1.tool("tasks_save", { tasks: [{ id: made.id, version: fresh.version, due_date: "2099-05-01" }] })).structuredContent;
    expect(refused.results[0].ok).toBe(false);
    expect(refused.results[0].error.code).toBe("forbidden");
  });

  it("an ambiguous name in text is a failure that lists the candidates, never a guess", async () => {
    const r = (await leader.tool("tasks_save", { tasks: [{ text: "Soát hợp đồng @UserA hạn 2099-06-01" }] })).structuredContent;
    expect(r.results[0].ok).toBe(false);
    expect(r.results[0].error.details.reason).toBe("ambiguous");
    expect(r.results[0].error.details.candidates.people).toHaveLength(2);
  });

  it("a read-level connection cannot save", async () => {
    const ro = await connect(org.leaderA.id, WS_READ);
    const r = await rpc(ro.token, "tools/call", { name: "tasks_save", arguments: { tasks: [{ name: "Không được tạo" }] } });
    expect(r.result.structuredContent).toMatchObject({ saved: 0, failed: 1 });
    expect(r.result.structuredContent.results[0].error.details).toMatchObject({ reason: "connection_level", needed: "write" });
  });
});

describe("task_action", () => {
  it("the receiver starts and completes; the giver reopens; a deadline moves only by request and answer", async () => {
    const made = (await leader.tool("tasks_save", { tasks: [{ name: "Việc để làm", assignee_id: org.userA1.id, due_date: "2099-07-01", priority: "medium", approval: "none" }] })).structuredContent.results[0];
    expect((await userA1.tool("task_action", { id: made.id, action: "start" })).structuredContent.status).toBe("doing");
    const asked = (await userA1.tool("task_action", { id: made.id, action: "request_due", due_date: "2099-07-10", note: "Chờ khách phản hồi" })).structuredContent;
    expect(asked).toMatchObject({ new_due_date: "2099-07-10" });
    const decided = (await leader.tool("task_action", { id: made.id, action: "accept_due" })).structuredContent;
    expect(decided.task.due_date).toBe("2099-07-10");
    expect((await userA1.tool("task_action", { id: made.id, action: "complete" })).structuredContent.status).toBe("done");
    expect((await leader.tool("task_action", { id: made.id, action: "reopen" })).structuredContent.status).toBe("doing");
    const bad = await leader.tool("task_action", { id: made.id, action: "cancel" });
    expect(bad.isError).toBe(true); // a reason is required
  });

  it("a human-only task cannot be changed through the AI tool, but the person can", async () => {
    const made = (await leader.tool("tasks_save", { tasks: [{ name: "Chỉ người thật tick", assignee_id: org.userA1.id, due_date: "2099-08-01", priority: "medium", approval: "none" }] })).structuredContent.results[0];
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE ws_tasks SET human_only = true WHERE id = ${made.id}::uuid`);
    const r = await userA1.tool("task_action", { id: made.id, action: "complete" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.details?.reason ?? r.structuredContent.code).toMatch(/human_only|ai_not_allowed/);
    expect(((await as(t, org.userA1.id)("workspace.task.complete", { id: made.id })) as { status: string }).status).toBe("done");
  });
});

describe("task_comment and mention suggestions", () => {
  it("a comment names only people who see the task; the suggestions are the same people", async () => {
    const made = (await leader.tool("tasks_save", { tasks: [{ name: "Việc có bình luận", assignee_id: org.userA1.id, list_id: listId, due_date: "2099-09-01", priority: "medium" }] })).structuredContent.results[0];
    const on = { object_type: "task", object_id: made.id };
    // UserA2 is in tree A but not in the list and has no role on the task: the task is public (not private) yet only visible by its roles
    const sugg = (await as(t, org.leaderA.id)("workspace.comment.mentionable", { ...on, q: "UserA" })) as { items: { id: string }[] };
    const ids = sugg.items.map((x) => x.id);
    expect(ids).toContain(org.userA1.id);
    for (const id of ids) {
      const ok = await leader.tool("task_comment", { ...on, body: "Nhắc thử", mentions: [id] });
      expect(ok.isError).not.toBe(true);
    }
    const blocked = (await as(t, org.userA1.id)("workspace.comment.mentionable", { ...on, q: "MgrB" })) as { items: unknown[] };
    expect(blocked.items).toEqual([]);
    // a person outside the object: not_found, and nobody learns the task exists
    expect((await fails(as(t, org.userB1.id)("workspace.comment.mentionable", on))).code).toBe("not_found");
    const c = (await userA1.tool("task_comment", { ...on, body: "Em đã nhận", parent_id: undefined })).structuredContent;
    expect(c.body).toBe("Em đã nhận");
    await drainOutbox(t);
  });
});
