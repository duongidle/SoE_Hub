import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allNodeDefs } from "../src/modules/automation/node-catalog";
import { as } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** 13K-S1: triggers by app, Google Sheet sources, the three Sheet steps and the "new row" trigger (all on a fake Google; invented data only). */
let t: TestApp;
let org: Org;
type Who = ReturnType<typeof as>;
let userA1: Who;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  userA1 = as(t, org.userA1.id);
});
afterAll(async () => {
  await t.close();
});

describe("13K-S1 (a) triggers by app", () => {
  it("every trigger names its app in the node catalog; the catalog lists the apps in order", async () => {
    const c = (await userA1("automation.node_catalog.list", {})) as { apps: { key: string; label: string }[]; nodes: { type: string; app: string | null; app_label: string | null }[] };
    expect(c.apps.map((a) => a.key)).toEqual(["datahub", "google_sheet", "deal", "workhub", "form", "other"]);
    const triggers = c.nodes.filter((n) => n.type.startsWith("trigger."));
    expect(triggers.every((n) => n.app && n.app_label)).toBe(true);
    const by = (type: string) => c.nodes.find((n) => n.type === type)!;
    expect(by("trigger.row.created").app).toBe("datahub");
    expect(by("trigger.date_offset").app).toBe("datahub");
    expect(by("trigger.deal.status_changed").app).toBe("deal");
    expect(by("trigger.form.submitted").app).toBe("form");
    expect(by("trigger.task.created").app).toBe("workhub");
    expect(["trigger.schedule", "trigger.webhook", "trigger.manual"].map((x) => by(x).app)).toEqual(["other", "other", "other"]);
    expect(by("trigger.row.created").app_label).toBe("Datahub");
  });
  it("a step of no app has none; the names of the old node types did not change", () => {
    const defs = allNodeDefs();
    expect(defs.find((d) => d.type === "notify.send")!.app).toBeNull();
    for (const type of ["trigger.row.created", "trigger.row.updated", "trigger.row.changed", "trigger.row.deleted", "trigger.date_offset", "trigger.schedule", "trigger.webhook", "trigger.manual"]) expect(defs.some((d) => d.type === type)).toBe(true);
  });
});
