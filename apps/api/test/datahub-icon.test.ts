import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DATAHUB_ICONS } from "@soe/shared";
import { as, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";

/** Stage 12H-33: the icon of a datahub, chosen from a fixed list when creating and changed by the owner. Invented data only. */
let t: TestApp;
let org: Org;
beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
  await unlimit(t, org.userA1.id);
  await unlimit(t, org.userA2.id);
}, 60_000);
afterAll(async () => {
  await t.close();
});

describe("datahub icon", () => {
  it("is null by default and stored when a valid name is sent at creation", async () => {
    const a = as(t, org.userA1.id);
    expect((await a("datahub.datahub.create", { name: "Không icon" })).icon).toBeNull();
    const d = await a("datahub.datahub.create", { name: "Có icon", icon: "rocket" });
    expect(d.icon).toBe("rocket");
    expect((await a("datahub.datahub.get", { datahub_id: d.id })).icon).toBe("rocket");
    expect((await a("datahub.datahub.list", { scope: "mine" })).find((x: { id: string }) => x.id === d.id).icon).toBe("rocket");
  });

  it("refuses a name outside the list, on create and on update", async () => {
    const a = as(t, org.userA1.id);
    expect((await fails(a("datahub.datahub.create", { name: "Icon sai", icon: "skull" }))).code).toBe("validation_error");
    const d = await a("datahub.datahub.create", { name: "Icon sai hai", icon: "table" });
    expect((await fails(a("datahub.datahub.update", { datahub_id: d.id, icon: "<script>" }))).code).toBe("validation_error");
    expect((await a("datahub.datahub.get", { datahub_id: d.id })).icon).toBe("table");
    expect(DATAHUB_ICONS).toContain("database");
  });

  it("the owner changes it, resets it with null, and a rename alone leaves it", async () => {
    const a = as(t, org.userA1.id);
    const d = await a("datahub.datahub.create", { name: "Đổi icon", icon: "users" });
    expect((await a("datahub.datahub.update", { datahub_id: d.id, icon: "wallet" })).icon).toBe("wallet");
    expect((await a("datahub.datahub.update", { datahub_id: d.id, name: "Đổi icon tên" })).icon).toBe("wallet");
    expect((await a("datahub.datahub.update", { datahub_id: d.id, icon: null })).icon).toBeNull();
  });

  it("only the owner may change it, like renaming", async () => {
    const a = as(t, org.userA1.id);
    const b = as(t, org.userA2.id);
    const d = await a("datahub.datahub.create", { name: "Icon của A", icon: "star" });
    await a("datahub.share.set", { datahub_id: d.id, grantee_id: org.userA2.id, permission: "edit_data" });
    expect((await b("datahub.datahub.get", { datahub_id: d.id })).icon).toBe("star");
    expect((await fails(b("datahub.datahub.update", { datahub_id: d.id, icon: "globe" }))).code).toBe("forbidden");
  });
});
