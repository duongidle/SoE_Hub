import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { unlimit } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { makeList } from "./workspace-helpers";

/**
 * Stage 10G: a client like Claude Code turns a meeting minutes (made up here, not a real file) into tasks through the MCP endpoint only: ws_find to name
 * people and the list, tasks_save with a request_id, a resend, task_action on a human-only task. The "agent" is a few lines of code reading the minutes:
 * what is checked is the server side of the conversation (right tasks, no duplicates on a resend, ambiguity reported, human-only refused).
 */
let t: TestApp;
let org: Org;
let listId = "";
let rpcId = 0;

async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
  const r = await t.app.inject({ method: "POST", url: "/mcp", headers: { authorization: "Bearer " + token }, payload: { jsonrpc: "2.0", id: ++rpcId, method, params } });
  return r.json();
}
async function connect(userId: string) {
  const tk = await activeToken(t, userId, [], { menus: { workspace: "write" }, name: "claude-code-test" });
  return async (name: string, args: Record<string, unknown> = {}) => (await rpc(tk.token, "tools/call", { name, arguments: args })).result as { isError?: boolean; structuredContent: any; content: { text: string }[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
let leader: Awaited<ReturnType<typeof connect>>;
let staff1: Awaited<ReturnType<typeof connect>>;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2, org.leaderA, org.mgrA]) await unlimit(t, p.id);
  leader = await connect(org.leaderA.id);
  staff1 = await connect(org.userA1.id);
  listId = await makeList(t, { ownerId: org.leaderA.id, treeId: org.mgrA.id, name: "Dự án Cầu Vồng", members: [{ userId: org.leaderA.id, role: "manager" }, { userId: org.userA1.id, role: "member" }, { userId: org.userA2.id, role: "member" }] });
});
afterAll(async () => {
  await t.close();
});

/** The made-up minutes. Each action line: "- <person> | <task> | <date dd/mm/yyyy> | <priority>". */
const minutes = () => [
  "Biên bản họp khởi động dự án Cầu Vồng (dữ liệu giả)",
  "Quyết định: gửi báo giá v2 trước hạn, chuẩn bị demo cho khách.",
  "- " + org.userA1.name + " | Gửi báo giá v2 cho khách Hoa Sen | 20/03/2099 | cao",
  "- " + org.userA2.name + " | Chuẩn bị bản demo | 22/03/2099 | trung bình",
  "- " + org.userA1.name + " | Cập nhật hợp đồng theo góp ý | 25/03/2099 | thấp",
  "- UserA | Họp lại với khách | 26/03/2099 | cao",
].join("\n");

const PRIORITY: Record<string, string> = { cao: "high", "trung bình": "medium", thấp: "low" };

describe("a client works from the minutes through MCP", () => {
  it("names people with ws_find, saves with a request_id, reports the ambiguous line, and a resend makes no duplicate", async () => {
    const lines = minutes().split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2).split(" | "));
    const found = (await leader("ws_find", { q: "Cầu Vồng", kinds: ["list"] })).structuredContent;
    expect(found.lists.map((l: { id: string }) => l.id)).toEqual([listId]);

    // the agent resolves each name; an ambiguous one is left for the user to answer
    const tasks: Record<string, unknown>[] = [];
    const ask: string[] = [];
    for (const [who, name, date, prio] of lines) {
      const r = (await leader("ws_find", { q: who!, kinds: ["person"] })).structuredContent;
      if (r.people.length !== 1) { ask.push(who!); continue; }
      const [d, m, y] = date!.split("/");
      tasks.push({ name, assignee_id: r.people[0].id, list_id: listId, due_date: y + "-" + m + "-" + d, priority: PRIORITY[prio!] });
    }
    expect(ask).toEqual(["UserA"]); // two people match: the agent must ask, not guess
    expect(tasks).toHaveLength(3);

    const args = { request_id: "minutes-cau-vong-1", tasks };
    const first = (await leader("tasks_save", args)).structuredContent;
    expect(first).toMatchObject({ saved: 3, failed: 0 });
    const count = async () => ((await t.c.db.db.execute(sql`/*scope:system*/ SELECT count(*)::int AS n FROM ws_tasks WHERE list_id = ${listId}::uuid`)).rows[0] as { n: number }).n;
    expect(await count()).toBe(3);

    // the person sees what was written, with the giver, the deadline and the priority from the minutes
    const mine = (await staff1("tasks_list", { assignee_id: org.userA1.id })).structuredContent;
    const names = mine.rows.map((x: unknown[]) => x[2]);
    expect(names).toEqual(expect.arrayContaining(["Gửi báo giá v2 cho khách Hoa Sen", "Cập nhật hợp đồng theo góp ý"]));
    const got = (await staff1("task_get", { id: first.results[0].id })).structuredContent;
    expect(got).toMatchObject({ assigner_id: org.leaderA.id, assignee_id: org.userA1.id, due_date: "2099-03-20", priority: "high" });

    // the client retries the same call (lost answer): same ids, no new task
    const again = (await leader("tasks_save", args)).structuredContent;
    expect(again.results.map((r: { id: string }) => r.id)).toEqual(first.results.map((r: { id: string }) => r.id));
    expect(await count()).toBe(3);

    // the user answers the question: the agent saves the rest with a new request_id
    const rest = (await leader("tasks_save", { request_id: "minutes-cau-vong-2", tasks: [{ name: "Họp lại với khách", assignee_id: org.userA2.id, list_id: listId, due_date: "2099-03-26", priority: "high" }] })).structuredContent;
    expect(rest.saved).toBe(1);
    expect(await count()).toBe(4);
  });

  it("task_action: a human-only task is refused for the AI; the receiver asks for a later deadline instead of changing it", async () => {
    const made = (await leader("tasks_save", { request_id: "minutes-human", tasks: [{ name: "Việc chỉ người thật tick", assignee_id: org.userA1.id, list_id: listId, due_date: "2099-04-01", priority: "medium", approval: "none" }] })).structuredContent.results[0];
    await t.c.db.db.execute(sql`/*scope:system*/ UPDATE ws_tasks SET human_only = true WHERE id = ${made.id}::uuid`);
    const blocked = await staff1("task_action", { id: made.id, action: "complete" });
    expect(blocked.isError).toBe(true);
    expect(JSON.stringify(blocked.structuredContent)).toMatch(/human_only|ai_not_allowed/);
    const rows = (await t.c.db.db.execute(sql`/*scope:system*/ SELECT status FROM ws_tasks WHERE id = ${made.id}::uuid`)).rows as { status: string }[];
    expect(rows[0]!.status).not.toBe("done");
    const ord = (await leader("tasks_save", { request_id: "minutes-ord", tasks: [{ name: "Việc thường", assignee_id: org.userA1.id, list_id: listId, due_date: "2099-04-02", priority: "medium", approval: "none" }] })).structuredContent.results[0];
    const asked = await staff1("task_action", { id: ord.id, action: "request_due", due_date: "2099-04-09", note: "Chờ khách phản hồi" });
    expect(asked.isError).toBeFalsy();
    expect((await staff1("task_get", { id: ord.id })).structuredContent.due_date).toBe("2099-04-02");
    expect((await staff1("task_action", { id: ord.id, action: "complete" })).structuredContent.status).toBe("done");
  });

  it("a second call with another request_id and the same text makes new tasks (the guard is the request_id, by design)", async () => {
    const one = { name: "Việc gửi hai lần", assignee_id: org.userA2.id, list_id: listId, due_date: "2099-05-01", priority: "low" };
    const a = (await leader("tasks_save", { request_id: "dup-a", tasks: [one] })).structuredContent.results[0];
    const b = (await leader("tasks_save", { request_id: "dup-b", tasks: [one] })).structuredContent.results[0];
    expect(a.id).not.toBe(b.id);
  });
});
