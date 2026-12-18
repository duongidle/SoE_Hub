import { FlowSchema, type Actor, type AutomationSettings, AutomationSettingsSchema, type Flow, type FlowEdge, type FlowNode } from "@soe/shared";
import { automations, automationVersions, type AutomationRow, type AutomationRunRow, type Db, type Executor } from "@soe/db";
import { and, eq, isNull } from "drizzle-orm";
import { loadPrincipal, systemScope } from "../../auth/access";

/**
 * What the matcher writes and the runner reads (design module13 8.2). A run keeps the version it started with, the trigger that made it and, while it
 * runs, the outputs of the steps already done (`state.out`), so a run taken up again after a crash does not repeat what was done.
 */

/** The longest chain of automation-made changes an automation answers to (design 8.3). */
export const MAX_CHAIN_DEPTH = 3;

/** The runner loop of this process registers here; the matcher wakes it right after it queues runs (the 1 second poll is the fallback; module13 13F-A). */
let waker: (() => void) | null = null;
export function setRunnerWaker(fn: (() => void) | null): void {
  waker = fn;
}
export function wakeRunner(): void {
  waker?.();
}
/** Steps in one run (design 8.3). */
export const MAX_STEPS_PER_RUN = 1000;
/** A run left `running` for longer than this is taken up again (design 8.2, 6). */
export const STALE_RUN_MS = 10 * 60_000;
/** Input and output of a step are cut to this many characters when stored (design 8.1). */
export const STEP_IO_MAX_CHARS = 16 * 1024;
/** Outputs kept in `state.out` for a resume; a bigger one is not kept and its step runs again after a crash. */
export const STATE_OUT_MAX_CHARS = 200 * 1024;

export type TriggerKind =
  | "row.created" | "row.updated" | "row.changed" | "row.deleted" | "schedule" | "manual" | "webhook"
  | "deal.status_changed" | "deal.payment_confirmed" | "deal.participants_changed" | "form.submitted" | "task.created" | "task.status_changed" | "task.decided" | "date_offset" | "sheet.row_added";

/** The trigger of one run, as stored in `automation_runs.trigger`. */
export interface RunTrigger {
  kind: TriggerKind;
  /** The id of the trigger node of the flow. */
  node_id: string;
  event_id?: string;
  table_id?: string;
  row_id?: string;
  /** Change sequence of the write (the runner waits for the formulas up to it). */
  seq?: number;
  /** `{ column key: { old, new } }` from the row history of the write. */
  changes?: Record<string, { old: unknown; new: unknown }>;
  /** True when the condition of the trigger is still to be checked (the runner does it after the formulas are done). */
  needs_match?: boolean;
  /** Key of the schedule slot (`2026-12-12T08:30`, Vietnam time) or the person who ran it by hand. */
  scheduled_at?: string;
  by?: string;
  /** Webhook: what the sender posted and the headers it set (credentials left out). */
  body?: unknown;
  headers?: Record<string, string>;
  /** What the event of the trigger carried (a status change, the instalment and amount, the form response, the task): the trigger node's output is built from it. */
  data?: Record<string, unknown>;
  /** Date offset: the moment the offset made (ISO), the output `due_at`. */
  due_at?: string;
  /** Date offset: which of the moments of the trigger (0 is the first, 1..4 are `more`). */
  offset_index?: number;
  /** Date offset: the runs of one tick for one moment share this (`<offset_index>:<due_at>`); a "Gửi thông báo" with `group` counts them. */
  batch?: string;
  /** A run made again from this one. */
  retry_of?: string;
}

export interface RunState {
  /** Outputs of the steps done, `<node id>#<iteration>` -> output. */
  out?: Record<string, unknown>;
  steps?: number;
  /** Which queue the run waits in: `http` = its next step is a "Gọi HTTP" (the HTTP lanes take it); absent = the internal lanes (13G). */
  lane?: "http";
}

export type Run = Omit<AutomationRunRow, "trigger" | "state"> & { trigger: RunTrigger; state: RunState };

export const runOf = (r: AutomationRunRow): Run => r as unknown as Run;

export interface FlowTree {
  nodes: Map<string, FlowNode>;
  children: Map<string, FlowEdge[]>;
  triggerId: string;
}

export function parseFlow(raw: unknown): Flow {
  return FlowSchema.parse(raw);
}

export function buildTree(flow: Flow): FlowTree {
  const nodes = new Map(flow.nodes.map((n) => [n.id, n]));
  const children = new Map<string, FlowEdge[]>();
  for (const e of flow.edges) children.set(e.source, [...(children.get(e.source) ?? []), e]);
  const trigger = flow.nodes.find((n) => n.type.startsWith("trigger."));
  if (!trigger) throw new Error("Luồng không có trigger.");
  return { nodes, children, triggerId: trigger.id };
}

export const settingsOf = (a: Pick<AutomationRow, "settings">): AutomationSettings => AutomationSettingsSchema.parse(a.settings ?? {});

/** The person an automation acts as: the owner (personal) or the Manager at the root of the tree (design 3). */
export const runAsUser = (a: Pick<AutomationRow, "kind" | "ownerUserId" | "treeManagerId">): string | null => (a.kind === "personal" ? a.ownerUserId : a.treeManagerId);

/** The actor of one step: `via = automation`, with the automation, the run and the depth (this run's depth + 1: what the step changes starts a chain one hop deeper). */
export function automationActor(a: Pick<AutomationRow, "id" | "kind" | "ownerUserId" | "treeManagerId">, run: { id: string; chainDepth: number }): Actor {
  const userId = runAsUser(a);
  if (!userId) throw new Error("Automation không có người chạy.");
  return { userId, via: "automation", connectionId: null, automationId: a.id, runId: run.id, chainDepth: run.chainDepth + 1, sessionId: null, scopes: [], ip: null, userAgent: "automation" };
}

/** The automations that can run now: active, with a published version. */
export interface ActiveAutomation {
  automation: AutomationRow;
  versionId: string;
  flow: Flow;
}

export async function loadActive(db: Db | Executor): Promise<ActiveAutomation[]> {
  const rows = await db
    .select({ a: automations, v: automationVersions })
    .from(automations)
    .innerJoin(automationVersions, eq(automationVersions.id, automations.publishedVersionId))
    .where(and(systemScope(), eq(automations.status, "active"), isNull(automations.deletedAt)));
  const out: ActiveAutomation[] = [];
  for (const r of rows) {
    const parsed = FlowSchema.safeParse(r.v.flow);
    if (parsed.success) out.push({ automation: r.a, versionId: r.v.id, flow: parsed.data });
  }
  return out;
}

/** True when the person the automation runs as is still an active member (a personal automation of someone who left does not run, design 3). */
export async function canRunAs(db: Db | Executor, a: Pick<AutomationRow, "kind" | "ownerUserId" | "treeManagerId">): Promise<boolean> {
  const id = runAsUser(a);
  if (!id) return false;
  const p = await loadPrincipal(db as Executor, id);
  return !!p && p.status === "active";
}
