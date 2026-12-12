import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { AUTOMATION_FORMAT, AUTOMATION_MAX_NODES, NODE_TYPES } from "@soe/shared";
import { isOperationAllowedForAutomation } from "../src/modules/automation/policy";
import { actorOf, as, drainOutbox, fails } from "./dh-helpers";
import { activeToken, seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13A-1: the model of an automation: who may touch it, draft, publish check, versions, export (design module13 3, 8.6, 10). Invented data only. */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userB1: Who, admin: Who, admin2: Who, mgrA: Who, mgrB: Who, leaderA: Who, userA1: Who, userA2: Who, guest: Who;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  admin = as(t, org.admin.id);
  admin2 = as(t, org.admin2.id);
  mgrA = as(t, org.mgrA.id);
  mgrB = as(t, org.mgrB.id);
  leaderA = as(t, org.leaderA.id);
  userA1 = as(t, org.userA1.id);
  userA2 = as(t, org.userA2.id);
  userB1 = as(t, org.userB1.id);
  guest = as(t, org.guestSale.id);
  await setMaxPersonal(200);
});
afterAll(async () => {
  await t.close();
});

async function setMaxPersonal(n: number) {
  const cur = ((await admin("system.setting.list", { limit: 200 })).items as { key: string; version: number }[]).find((x) => x.key === "automation.max_personal");
  await admin("system.setting.set", { key: "automation.max_personal", value: n, ...(cur ? { version: cur.version } : {}) });
}
const TABLE = randomUUID();
const node = (id: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, type, label: id, config, ...extra });
const edge = (source: string, target: string, handle: string | null = null) => ({ source, target, handle });
/** A flow that passes the check: row created -> find one -> condition -> notify / stop. */
const goodFlow = () => ({
  nodes: [
    node("t1", "trigger.row.created", { table_id: TABLE }),
    node("n1", "data.row.find_one", { table_id: TABLE, limit: 1 }),
    node("n2", "logic.condition", { condition: { mode: "rules", match: "all", rules: [{ left: "{n1.found}", op: "eq", right: "true" }] } }),
    node("n3", "notify.send", { recipients: [{ kind: "manager" }], title: "Có dòng {t1.row_id}", body: "Dòng {n1.row_id}" }),
    node("n4", "logic.stop", {}),
  ],
  edges: [edge("t1", "n1"), edge("n1", "n2"), edge("n2", "n3", "true"), edge("n2", "n4", "false")],
});
type Detail = { id: string; version: number; draft_etag: string; status: string; kind: string; draft: { nodes: unknown[] }; published_version: number | null };
const mk = (who: Who, o: Record<string, unknown> = {}) => who("automation.automation.create", { kind: "personal", name: "Nhắc dòng mới", ...o }) as Promise<Detail>;
const ids = (r: unknown) => (r as { items: { id: string }[] }).items.map((x) => x.id);
const codes = async (who: Who, id: string) => ((await who("automation.automation.publish_check", { id })) as { issues: { node_id: string | null; code: string; path: string }[] }).issues;
async function withFlow(who: Who, flow: unknown, o: Record<string, unknown> = {}) {
  const a = await mk(who, o);
  const s = (await who("automation.draft.save", { id: a.id, etag: a.draft_etag, flow })) as { etag: string };
  return { id: a.id, etag: s.etag };
}
const notes = async (who: Who, automationId: string) =>
  ((await who("notification.list", { limit: 100 })).items as { type: string; data: { automation_id?: string } | null }[]).filter((n) => n.type === "automation.changed_by_admin" && n.data?.automation_id === automationId).length;

describe("who may see and edit", () => {
  it("a personal automation belongs to its owner alone, Admin included", async () => {
    const a = await mk(userA1);
    expect(ids(await userA1("automation.automation.list", {}))).toContain(a.id);
    for (const who of [userA2, mgrA, admin, leaderA]) {
      expect(ids(await who("automation.automation.list", {}))).not.toContain(a.id);
      expect((await fails(who("automation.automation.get", { id: a.id }))).code).toBe("not_found");
      expect((await fails(who("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: { nodes: [], edges: [] } }))).code).toBe("not_found");
    }
    expect((await fails(guest("automation.automation.list", {}))).code).toBe("forbidden");
  });

  it("a tree automation: the owner of the tree and Admin; not another tree, not the team", async () => {
    const a = await mk(mgrA, { kind: "tree", name: "Nhắc hạn cây A" });
    expect(a.kind).toBe("tree");
    for (const who of [mgrA, admin, admin2]) expect(ids(await who("automation.automation.list", { scope: "tree" }))).toContain(a.id);
    for (const who of [mgrB, leaderA, userA1]) {
      expect(ids(await who("automation.automation.list", {}))).not.toContain(a.id);
      expect((await fails(who("automation.automation.get", { id: a.id }))).code).toBe("not_found");
    }
    expect(ids(await mgrA("automation.automation.list", { scope: "mine" }))).not.toContain(a.id);
  });

  it("creating a tree automation: Admin names the tree owner; others need to be the owner", async () => {
    const byAdmin = await mk(admin, { kind: "tree", tree_manager_id: org.mgrA.id });
    expect(ids(await mgrA("automation.automation.list", {}))).toContain(byAdmin.id);
    expect((await fails(mk(admin, { kind: "tree" }))).details.reason).toBe("tree_manager_required");
    expect((await fails(mk(admin, { kind: "tree", tree_manager_id: org.userA1.id }))).details.reason).toBe("tree_manager_invalid");
    expect((await fails(mk(admin, { kind: "tree", tree_manager_id: org.leaderA.id }))).details.reason).toBe("tree_manager_invalid");
    expect((await fails(mk(userA1, { kind: "tree" }))).code).toBe("forbidden");
    expect((await fails(mk(leaderA, { kind: "tree", tree_manager_id: org.mgrA.id }))).code).toBe("forbidden");
    expect((await fails(mk(mgrA, { kind: "tree", tree_manager_id: org.mgrB.id }))).code).toBe("forbidden");
    expect((await fails(mk(userA1, { kind: "personal", tree_manager_id: org.mgrA.id }))).details.reason).toBe("tree_manager_not_allowed");
  });

  it("Admin editing a tree automation is audited and the owner of the tree is told; the owner editing is not told", async () => {
    const a = await mk(mgrA, { kind: "tree" });
    expect(await notes(mgrA, a.id)).toBe(0);
    const s1 = (await mgrA("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: goodFlow() })) as { etag: string };
    expect(await notes(mgrA, a.id)).toBe(0);
    const s2 = (await admin("automation.draft.save", { id: a.id, etag: s1.etag, flow: goodFlow() })) as { etag: string };
    await drainOutbox(t);
    expect(await notes(mgrA, a.id)).toBe(1);
    // many saves in the same hour are one notice, not one per save
    await admin("automation.draft.save", { id: a.id, etag: s2.etag, flow: goodFlow() });
    await drainOutbox(t);
    expect(await notes(mgrA, a.id)).toBe(1);
    // another Admin is a different editor: told again; publishing is its own notice
    const c = (await admin("automation.automation.get", { id: a.id })) as Detail;
    await admin2("automation.automation.publish", { id: a.id, etag: c.draft_etag });
    await admin("automation.automation.update", { id: a.id, version: ((await admin("automation.automation.get", { id: a.id })) as Detail).version, name: "Đổi tên" });
    await drainOutbox(t);
    expect(await notes(mgrA, a.id)).toBeGreaterThanOrEqual(3);
    const audit = await t.c.db.db.execute(sql`SELECT command, actor_user_id, details FROM audit_log WHERE target_id = ${a.id} ORDER BY at`);
    const rows = audit.rows as { command: string; actor_user_id: string; details: { nodes?: number } | null }[];
    expect(rows.some((r) => r.command === "automation.draft.save" && r.actor_user_id === org.admin.id)).toBe(true);
    expect(rows.some((r) => r.command === "automation.automation.publish" && r.actor_user_id === org.admin2.id)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain("Có dòng"); // the flow itself is not copied into the audit log
    // an Admin touching a personal automation of someone is not possible, so no notice either
    const p = await mk(userA1);
    expect((await fails(admin("automation.automation.update", { id: p.id, version: p.version, name: "x" }))).code).toBe("not_found");
  });
});

describe("limits", () => {
  it("at most N personal automations per person (a setting the Admin changes); deleting frees one", async () => {
    await setMaxPersonal(2);
    try {
      const a = await mk(userB1);
      await mk(userB1);
      const err = await fails(mk(userB1));
      expect(err.code).toBe("quota_exceeded");
      expect(err.details.limit).toBe(2);
      await userB1("automation.automation.delete", { id: a.id, version: a.version });
      await mk(userB1);
    } finally {
      await setMaxPersonal(200);
    }
    // tree automations are not counted against a person
    await mk(mgrA, { kind: "tree" });
    expect((await fails(admin("system.setting.set", { key: "automation.max_personal", value: 0, version: ((await admin("system.setting.get", { key: "automation.max_personal" })) as { version: number }).version }))).code).toBe("validation_error");
  });

  it("a flow has at most 60 steps", async () => {
    const a = await mk(userA1);
    const nodes = Array.from({ length: AUTOMATION_MAX_NODES + 1 }, (_, k) => node(`s${k}`, "logic.stop"));
    expect((await fails(userA1("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: { nodes, edges: [] } }))).code).toBe("validation_error");
    const ok = await userA1("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: { nodes: nodes.slice(0, AUTOMATION_MAX_NODES), edges: [] } });
    expect(ok.node_count).toBe(AUTOMATION_MAX_NODES);
  });
});

describe("draft and etag", () => {
  it("saving with a stale etag is a conflict and keeps the other person's draft", async () => {
    const a = await mk(mgrA, { kind: "tree" });
    const first = (await mgrA("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: goodFlow() })) as { etag: string };
    const stale = await fails(admin("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: { nodes: [], edges: [] } }));
    expect(stale.code).toBe("conflict");
    expect(stale.details.current_etag).toBe(first.etag);
    expect(((await mgrA("automation.automation.get", { id: a.id })) as Detail).draft.nodes).toHaveLength(5);
  });

  it("an unknown step type, a duplicated id or a bad id cannot be saved; half-configured steps can", async () => {
    const a = await mk(userA1);
    const save = (flow: unknown) => userA1("automation.draft.save", { id: a.id, etag: a.draft_etag, flow });
    expect((await fails(save({ nodes: [node("x", "magic.wand")], edges: [] }))).code).toBe("validation_error");
    expect((await fails(save({ nodes: [node("x", "logic.stop"), node("x", "logic.stop")], edges: [] }))).details.issues[0].code).toBe("duplicate_id");
    expect((await fails(save({ nodes: [node("1x", "logic.stop")], edges: [] }))).code).toBe("validation_error");
    await save({ nodes: [node("t1", "trigger.row.created", {})], edges: [] });
  });

  it("the draft of a deleted automation cannot be saved; delete needs the current version", async () => {
    const a = await mk(userA1);
    expect((await fails(userA1("automation.automation.delete", { id: a.id, version: a.version + 5 }))).code).toBe("conflict");
    await userA1("automation.automation.delete", { id: a.id, version: a.version });
    expect((await fails(userA1("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: { nodes: [], edges: [] } }))).code).toBe("not_found");
    expect(ids(await userA1("automation.automation.list", {}))).not.toContain(a.id);
  });
});

describe("publish check", () => {
  const check = async (flow: unknown) => codes(userA1, (await withFlow(userA1, flow)).id);
  const has = (issues: { node_id: string | null; code: string }[], code: string, nodeId?: string) => issues.some((i) => i.code === code && (nodeId === undefined || i.node_id === nodeId));

  it("a good flow passes", async () => {
    expect(await check(goodFlow())).toEqual([]);
  });

  it("empty flow, no trigger, two triggers", async () => {
    expect(has(await check({ nodes: [], edges: [] }), "empty")).toBe(true);
    expect(has(await check({ nodes: [node("n1", "logic.stop")], edges: [] }), "trigger_count")).toBe(true);
    const two = await check({ nodes: [node("t1", "trigger.manual"), node("t2", "trigger.manual")], edges: [] });
    expect(has(two, "trigger_count")).toBe(true);
  });

  it("orphan steps, merges, cycles and bad branches", async () => {
    const f = goodFlow();
    expect(has(await check({ ...f, nodes: [...f.nodes, node("n9", "logic.stop")] }), "orphan", "n9")).toBe(true);
    expect(has(await check({ ...f, edges: [...f.edges, edge("n1", "n4")] }), "edge_duplicate", "n1")).toBe(true);
    const merge = await check({ ...f, edges: [...f.edges.filter((e) => !(e.source === "n2" && e.target === "n4")), edge("n3", "n4"), edge("n2", "n4", "false")] });
    expect(has(merge, "merge_not_allowed", "n4")).toBe(true);
    const loop = await check({ nodes: [node("t1", "trigger.manual"), node("a", "logic.stop"), node("b", "logic.stop")], edges: [edge("t1", "a"), edge("a", "b"), edge("b", "a")] });
    expect(has(loop, "merge_not_allowed", "a") || has(loop, "cycle")).toBe(true);
    expect(has(await check({ ...f, edges: f.edges.map((e) => (e.source === "n2" && e.handle === "true" ? { ...e, handle: "body" } : e)) }), "edge_handle", "n2")).toBe(true);
    expect(has(await check({ ...f, edges: f.edges.map((e) => (e.source === "n1" ? { ...e, handle: "true" } : e)) }), "edge_handle", "n1")).toBe(true);
    expect(has(await check({ nodes: [node("t1", "trigger.manual"), node("a", "logic.stop")], edges: [edge("a", "t1")] }), "trigger_has_input", "t1")).toBe(true);
    expect(has(await check({ nodes: [node("t1", "trigger.manual")], edges: [edge("t1", "zz")] }), "edge_unknown_node")).toBe(true);
  });

  it("required cells of every step are checked from the catalog", async () => {
    const bad = await check({ nodes: [node("t1", "trigger.row.created", {}), node("n1", "notify.send", { recipients: [], title: "", body: "x" }), node("n2", "logic.delay", { mode: "duration" })], edges: [edge("t1", "n1"), edge("n1", "n2")] });
    expect(bad.filter((i) => i.code === "config_invalid").map((i) => i.node_id).sort()).toEqual(["n1", "n1", "n2", "t1"].sort());
    const paths = bad.filter((i) => i.node_id === "n1").map((i) => i.path);
    expect(paths).toContain("recipients");
    expect(paths).toContain("title");
  });

  it("variables and formulas must point at a step above the node", async () => {
    const f = goodFlow();
    const edit = (id: string, config: Record<string, unknown>) => ({ ...f, nodes: f.nodes.map((n) => (n.id === id ? { ...n, config: { ...n.config, ...config } } : n)) });
    expect(has(await check(edit("n3", { title: "Từ {n9.x}" })), "variable_unknown_node", "n3")).toBe(true);
    expect(has(await check(edit("n3", { title: "Từ {n4.x}" })), "variable_not_above", "n3")).toBe(true); // n4 is the other branch
    expect(has(await check(edit("n1", { filter: { mode: "rules", match: "all", rules: [{ left: "{n1.row_id}", op: "empty" }] } })), "variable_not_above", "n1")).toBe(true); // itself
    expect(has(await check(edit("t1", { condition: { mode: "rules", match: "all", rules: [{ left: "{n1.row_id}", op: "empty" }] } })), "variable_not_above", "t1")).toBe(true);
    const fx = (formula: string) => edit("n2", { condition: { mode: "formula", formula } });
    expect(await check(fx("=[n1.found] = TRUE"))).toEqual([]);
    expect(has(await check(fx("=[n3.x] = 1")), "variable_not_above", "n2")).toBe(true);
    expect(has(await check(fx("=[Doanh thu] > 1")), "formula_invalid", "n2")).toBe(true);
    expect(has(await check(fx("=[n1.found] +")), "formula_invalid", "n2")).toBe(true);
    // text that only looks like a variable inside code is not a reference
    const js = { nodes: [node("t1", "trigger.manual"), node("c1", "code.js", { code: "return {a.b}" })], edges: [edge("t1", "c1")] };
    expect(await check(js)).toEqual([]);
  });

  it("calling an operation: unknown, closed to AI, big operations, the module itself are refused", async () => {
    const call = (operation: string) => check({ nodes: [node("t1", "trigger.manual"), node("c1", "operation.call", { operation, input: {} })], edges: [edge("t1", "c1")] });
    expect(has(await call("khong.co.that"), "operation_unknown", "c1")).toBe(true);
    expect(has(await call("automation.automation.publish"), "operation_forbidden", "c1")).toBe(true);
    expect(has(await call("automation.automation.create"), "operation_forbidden", "c1")).toBe(true);
    expect(has(await call("auth.token.create"), "operation_forbidden", "c1")).toBe(true);
    expect(has(await call("system.setting.set"), "operation_forbidden", "c1")).toBe(true);
    expect(has(await call("org.member.lock"), "operation_forbidden", "c1")).toBe(true);
    const closed = t.c.registry.list().filter((o) => o.name.startsWith("deal.period.") && !o.aiAllowed);
    for (const o of closed) expect(has(await call(o.name), "operation_forbidden", "c1"), o.name).toBe(true);
    expect(await call("workspace.task.get")).toEqual([]);
  });

  it("retry is only for reading steps, HTTP and JS; webhook reply needs a webhook trigger; a trigger has no error mode", async () => {
    const f = goodFlow();
    const withErr = (id: string, on_error: unknown) => ({ ...f, nodes: f.nodes.map((n) => (n.id === id ? { ...n, on_error } : n)) });
    expect(has(await check(withErr("n3", { mode: "retry", retries: 2 })), "retry_not_allowed", "n3")).toBe(true);
    expect(await check(withErr("n1", { mode: "retry", retries: 2 }))).toEqual([]);
    expect(await check(withErr("n3", { mode: "skip" }))).toEqual([]);
    expect(has(await check(withErr("t1", { mode: "skip" })), "on_error_not_allowed", "t1")).toBe(true);
    const resp = { nodes: [node("t1", "trigger.manual"), node("r1", "webhook.respond", { status: 200 })], edges: [edge("t1", "r1")] };
    expect(has(await check(resp), "respond_without_webhook", "r1")).toBe(true);
    const ok = { nodes: [node("t1", "trigger.webhook", { sync: true }), node("r1", "webhook.respond", { status: 200, body: "{t1.body}" })], edges: [edge("t1", "r1")] };
    expect(await check(ok)).toEqual([]);
  });

  it("every trigger and step type has a valid minimal flow in the catalog", async () => {
    const cat = (await userA1("automation.node_catalog.list", {})) as { nodes: { type: string; config_schema: unknown; handles: string[] }[]; groups: unknown[] };
    expect(cat.nodes.map((n) => n.type)).toEqual([...NODE_TYPES]);
    for (const n of cat.nodes) expect(n.config_schema, n.type).toBeTruthy();
    expect(cat.nodes.find((n) => n.type === "logic.condition")!.handles).toEqual(["true", "false"]);
    expect(cat.nodes.find((n) => n.type === "logic.loop")!.handles).toEqual(["body", "done"]);
  });
});

describe("publish, status, versions", () => {
  it("publishing needs a clean check and the etag of the draft; the first publish turns it on", async () => {
    const a = await mk(userA1);
    expect((await fails(userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag }))).details.reason).toBe("publish_check");
    const s = (await userA1("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: goodFlow() })) as { etag: string };
    expect((await fails(userA1("automation.automation.publish", { id: a.id, etag: a.draft_etag }))).details.reason).toBe("draft_etag");
    const p = await userA1("automation.automation.publish", { id: a.id, etag: s.etag });
    expect(p).toMatchObject({ version: 1, status: "active" });
    const g = (await userA1("automation.automation.get", { id: a.id })) as Detail;
    expect(g).toMatchObject({ status: "active", published_version: 1 });
  });

  it("each publish is a new version that keeps its own flow; editing the draft later does not change the running version", async () => {
    const { id, etag } = await withFlow(userA1, goodFlow());
    await userA1("automation.automation.publish", { id, etag });
    const edited = { ...goodFlow(), nodes: [...goodFlow().nodes, node("n5", "logic.stop")], edges: [...goodFlow().edges, edge("n3", "n5")] };
    const s = (await userA1("automation.draft.save", { id, etag, flow: edited })) as { etag: string };
    const p2 = await userA1("automation.automation.publish", { id, etag: s.etag });
    expect(p2.version).toBe(2);
    const list = (await userA1("automation.version.list", { automation_id: id })) as { items: { id: string; version: number; is_current: boolean }[] };
    expect(list.items.map((v) => [v.version, v.is_current])).toEqual([[2, true], [1, false]]);
    const v1 = (await userA1("automation.version.get", { id: list.items[1]!.id })) as { flow: { nodes: unknown[] } };
    const v2 = (await userA1("automation.version.get", { id: list.items[0]!.id })) as { flow: { nodes: unknown[] } };
    expect(v1.flow.nodes).toHaveLength(5);
    expect(v2.flow.nodes).toHaveLength(6);
    expect((await fails(userA2("automation.version.get", { id: list.items[0]!.id }))).code).toBe("not_found");
    expect((await fails(userA2("automation.version.list", { automation_id: id }))).code).toBe("not_found");
  });

  it("pause and turn on; a never published automation cannot be turned on; publishing a paused one keeps it paused", async () => {
    const draft = await mk(userA1);
    expect((await fails(userA1("automation.automation.set_status", { id: draft.id, status: "active" }))).details.reason).toBe("not_published");
    const { id, etag } = await withFlow(userA1, goodFlow());
    await userA1("automation.automation.publish", { id, etag });
    expect(await userA1("automation.automation.set_status", { id, status: "paused", reason: "Đang sửa" })).toMatchObject({ status: "paused" });
    expect(((await userA1("automation.automation.get", { id })) as { paused_reason: string }).paused_reason).toBe("Đang sửa");
    const g = (await userA1("automation.automation.get", { id })) as Detail;
    expect((await userA1("automation.automation.publish", { id, etag: g.draft_etag })).status).toBe("paused");
    expect(await userA1("automation.automation.set_status", { id, status: "active" })).toMatchObject({ status: "active" });
    expect(((await userA1("automation.automation.get", { id })) as { paused_reason: string | null }).paused_reason).toBeNull();
  });

  it("publish and status events are written for the matcher", async () => {
    const { id, etag } = await withFlow(mgrA, goodFlow(), { kind: "tree" });
    await mgrA("automation.automation.publish", { id, etag });
    await mgrA("automation.automation.set_status", { id, status: "paused" });
    const r = await t.c.db.db.execute(sql`SELECT event FROM outbox WHERE aggregate_type = 'automation' AND aggregate_id = ${id} ORDER BY created_at`);
    expect((r.rows as { event: string }[]).map((x) => x.event)).toEqual(["automation.automation.published", "automation.automation.status_changed"]);
  });
});

describe("duplicate, export, import", () => {
  it("duplicate copies the draft and settings into a new draft in the same scope", async () => {
    const { id } = await withFlow(userA1, goodFlow());
    const copy = (await userA1("automation.automation.duplicate", { id })) as Detail & { name: string };
    expect(copy.id).not.toBe(id);
    expect(copy).toMatchObject({ status: "draft", kind: "personal", name: "Nhắc dòng mới (bản sao)", published_version: null });
    expect(copy.draft.nodes).toHaveLength(5);
    expect((await fails(userA2("automation.automation.duplicate", { id }))).code).toBe("not_found");
  });

  it("export has the soe-automation/1 format, no connection ids; import makes a new draft and keeps the rules of creating", async () => {
    const flow = { nodes: [node("t1", "trigger.manual"), node("h1", "http.request", { url: "https://example.com/x", connection_id: randomUUID() })], edges: [edge("t1", "h1")] };
    const { id } = await withFlow(userA1, flow);
    const doc = (await userA1("automation.automation.export", { id })) as { format: string; flow: { nodes: { config: Record<string, unknown> }[] }; name: string };
    expect(doc.format).toBe(AUTOMATION_FORMAT);
    expect(JSON.stringify(doc)).not.toContain("connection_id\":\"");
    expect(doc.flow.nodes[1]!.config.connection_id).toBeUndefined();
    const imp = (await userA2("automation.automation.import", { kind: "personal", document: doc })) as Detail;
    expect(imp).toMatchObject({ status: "draft", kind: "personal" });
    expect(imp.draft.nodes).toHaveLength(2);
    expect((await fails(userA2("automation.automation.import", { kind: "personal", document: { ...doc, format: "other/1" } }))).details.reason).toBe("import_format");
    expect((await fails(userA2("automation.automation.import", { kind: "tree", document: doc }))).code).toBe("forbidden");
    const asTree = (await mgrA("automation.automation.import", { kind: "tree", document: doc, name: "Cây A nhập" })) as Detail & { name: string };
    expect(asTree).toMatchObject({ kind: "tree", name: "Cây A nhập" });
    expect((await fails(userA2("automation.automation.export", { id, source: "published" }))).code).toBe("not_found");
    expect((await fails(userA1("automation.automation.export", { id, source: "published" }))).details.reason).toBe("not_published");
  });
});

describe("what an automation may call", () => {
  it("the one function: closed operations, the module itself, forbidden groups", () => {
    const ai = { menu: "deal" as const, access: "write" as const };
    const op = (o: Record<string, unknown>) => ({ name: "deal.x.y", aiAllowed: true, ai, ...o }) as never;
    expect(isOperationAllowedForAutomation(op({}))).toEqual({ allowed: true });
    expect(isOperationAllowedForAutomation(op({ aiAllowed: false }))).toMatchObject({ allowed: false, reason: "ai_not_allowed" });
    expect(isOperationAllowedForAutomation(op({ ai: null }))).toMatchObject({ allowed: false, reason: "no_menu" });
    expect(isOperationAllowedForAutomation(op({ ai: { ...ai, forbidden: "org" } }))).toMatchObject({ allowed: false, reason: "forbidden_group" });
    expect(isOperationAllowedForAutomation(op({ ai: { ...ai, forbidden: "hard" } }))).toMatchObject({ allowed: false, reason: "forbidden_group" });
    expect(isOperationAllowedForAutomation(op({ name: "automation.automation.list" }))).toMatchObject({ allowed: false, reason: "automation_module" });
    expect(isOperationAllowedForAutomation(undefined)).toMatchObject({ allowed: false });
  });

  it("the catalog offers only operations the function allows, and details of one", async () => {
    const cat = (await userA1("automation.node_catalog.list", { operation: "workspace.task.get" })) as { operations: { name: string }[]; operation_detail: { name: string; input_schema: unknown } | null };
    const names = cat.operations.map((o) => o.name);
    expect(names).toContain("workspace.task.get");
    expect(names.some((n) => n.startsWith("automation."))).toBe(false);
    for (const n of names) expect(isOperationAllowedForAutomation(t.c.registry.get(n)).allowed, n).toBe(true);
    expect(names).not.toContain("auth.token.create");
    expect(cat.operation_detail?.name).toBe("workspace.task.get");
    expect(cat.operation_detail?.input_schema).toBeTruthy();
    const closed = (await userA1("automation.node_catalog.list", { operation: "auth.token.create" })) as { operation_detail: unknown };
    expect(closed.operation_detail).toBeNull();
    const out = (await userA1("automation.node_catalog.list", { output_for: { type: "logic.set_variable", config: { variables: [{ name: "tong", value: { mode: "fixed", value: 1 } }] } } })) as { output_fields: { path: string }[] };
    expect(out.output_fields.map((f) => f.path)).toEqual(["tong"]);
  });
});

describe("AI connections (design module13 10)", () => {
  async function conn(userId: string, menus: Record<string, "read" | "write" | "full">) {
    const tk = await activeToken(t, userId, [], { menus });
    const actor = { ...actorOf(userId, "mcp"), connectionId: tk.id, connectionKind: "personal" as const, connectionName: "test" };
    return async (name: string, input: Record<string, unknown> = {}) => (await t.c.executor.execute(name, input, { actor, requestId: randomUUID() })).result as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  }

  it("with the automation menu an AI creates and edits drafts; publish, turn on and delete stay for people", async () => {
    const ai = await conn(org.userA1.id, { automation: "write" });
    const a = (await ai("automation.automation.create", { kind: "personal", name: "Do AI soạn" })) as Detail;
    const s = (await ai("automation.draft.save", { id: a.id, etag: a.draft_etag, flow: goodFlow() })) as { etag: string };
    expect(((await ai("automation.automation.publish_check", { id: a.id })) as { ok: boolean }).ok).toBe(true);
    for (const [op, input] of [["automation.automation.publish", { id: a.id, etag: s.etag }], ["automation.automation.set_status", { id: a.id, status: "active" }], ["automation.automation.delete", { id: a.id, version: a.version }]] as const) {
      expect((await fails(ai(op, input))).code, op).toBe("ai_not_allowed");
    }
    // the same person publishes it by hand
    expect(((await userA1("automation.automation.publish", { id: a.id, etag: s.etag })) as { version: number }).version).toBe(1);
  });

  it("a connection without the automation menu, or with Xem only, cannot reach or change it", async () => {
    const none = await conn(org.userA1.id, { deal: "write" });
    expect((await fails(none("automation.automation.list", {}))).code).toBe("forbidden");
    const read = await conn(org.userA1.id, { automation: "read" });
    expect(Array.isArray((await read("automation.automation.list", {})).items)).toBe(true);
    expect((await fails(read("automation.automation.create", { kind: "personal", name: "x" }))).code).toBe("forbidden");
  });
});
