import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { files, newId } from "@soe/db";
import { isOperationAllowedForAutomation } from "../src/modules/automation/policy";
import { AVATAR_MAX_BYTES } from "../src/modules/system/avatar";
import { registerFileGate } from "../src/modules/system/file-gate";
import { as, fails } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { devHeaders, makeApp, type TestApp } from "./helpers";

/** Profile pictures: `system/avatar.ts`. Invented bytes only (a few header bytes per image type), nothing from `examples/`. */
let t: TestApp;
let org: Org;

beforeAll(async () => {
  t = await makeApp();
  org = await seedOrg(t);
});
afterAll(async () => {
  await t.close();
});

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);

/** A file row of `ownerId` with the given bytes in storage (the way `file.upload.complete` leaves it). */
async function addFile(ownerId: string, o: { bytes?: Buffer; contentType?: string; size?: number; status?: "ready" | "pending" } = {}) {
  const id = newId();
  const bytes = o.bytes ?? PNG;
  const contentType = o.contentType ?? "image/png";
  await t.c.storage.put(`files/${id}`, bytes, contentType);
  await t.c.db.db.insert(files).values({ id, ownerId, createdBy: ownerId, updatedBy: ownerId, storageKey: `files/${id}`, filename: "anh.png", contentType, sizeBytes: o.size ?? bytes.length, status: o.status ?? "ready" });
  return id;
}
async function fileState(id: string) {
  const r = await t.c.db.db.execute(sql`SELECT deleted_at, owner_id FROM files WHERE /*scope:system*/ id = ${id}::uuid`);
  return r.rows[0] as { deleted_at: Date | null; owner_id: string };
}
async function avatarOf(userId: string) {
  const r = await t.c.db.db.execute(sql`SELECT avatar_file_id FROM users WHERE id = ${userId}::uuid`);
  return (r.rows[0] as { avatar_file_id: string | null }).avatar_file_id;
}
const listIds = async (who: ReturnType<typeof as>, ids: string[]) => ((await who("people.avatar.list", { ids: ids.join(",") })) as { items: { user_id: string; url: string }[] }).items;

describe("avatar: set and clear your own picture", () => {
  it("sets a png, replaces it with a jpeg (the old one goes to the trash), then clears (to the trash too)", async () => {
    const me = as(t, org.userA1.id);
    const a = await addFile(org.userA1.id);
    expect(await me("account.avatar.set", { file_id: a })).toEqual({ avatar_file_id: a });
    expect(await avatarOf(org.userA1.id)).toBe(a);
    // Setting the same file again changes nothing and keeps the file.
    expect(await me("account.avatar.set", { file_id: a })).toEqual({ avatar_file_id: a });
    expect((await fileState(a)).deleted_at).toBeNull();

    const b = await addFile(org.userA1.id, { bytes: JPEG, contentType: "image/jpeg" });
    expect(await me("account.avatar.set", { file_id: b })).toEqual({ avatar_file_id: b });
    expect((await fileState(a)).deleted_at).not.toBeNull();
    expect((await fileState(b)).deleted_at).toBeNull();

    expect(await me("account.avatar.clear", {})).toEqual({ avatar_file_id: null });
    expect(await avatarOf(org.userA1.id)).toBeNull();
    expect((await fileState(b)).deleted_at).not.toBeNull();
    // Clearing with no picture is fine.
    expect(await me("account.avatar.clear", {})).toEqual({ avatar_file_id: null });
  });

  it("accepts webp; the REST path is PUT / DELETE /me/avatar", async () => {
    const w = await addFile(org.userA2.id, { bytes: WEBP, contentType: "image/webp" });
    const put = await t.app.inject({ method: "PUT", url: "/api/v1/me/avatar", headers: devHeaders(org.userA2.id), payload: { file_id: w } });
    expect(put.statusCode).toBe(200);
    expect(put.json().data).toEqual({ avatar_file_id: w });
    const del = await t.app.inject({ method: "DELETE", url: "/api/v1/me/avatar", headers: devHeaders(org.userA2.id) });
    expect(del.statusCode).toBe(200);
    expect(del.json().data).toEqual({ avatar_file_id: null });
  });

  it("refuses a file of someone else, a pending or deleted file, a non-image, a file over 2 MB, and wrong first bytes", async () => {
    const me = as(t, org.userB1.id);
    const reason = async (fileId: string) => {
      const e = await fails(me("account.avatar.set", { file_id: fileId }));
      expect(e.code).toBe("validation_error");
      return e.details.reason as string;
    };
    expect(await reason(await addFile(org.userA1.id))).toBe("avatar_invalid");
    expect(await reason(await addFile(org.userB1.id, { status: "pending" }))).toBe("avatar_invalid");
    expect(await reason(newId())).toBe("avatar_invalid");
    const gone = await addFile(org.userB1.id);
    await t.c.db.db.execute(sql`UPDATE files SET deleted_at = now() WHERE /*scope:system*/ id = ${gone}::uuid`);
    expect(await reason(gone)).toBe("avatar_invalid");
    expect(await reason(await addFile(org.userB1.id, { bytes: Buffer.from("GIF89a......"), contentType: "image/gif" }))).toBe("avatar_not_image");
    expect(await reason(await addFile(org.userB1.id, { bytes: Buffer.from("<svg></svg>"), contentType: "image/svg+xml" }))).toBe("avatar_not_image");
    expect(await reason(await addFile(org.userB1.id, { size: AVATAR_MAX_BYTES + 1 }))).toBe("avatar_too_large");
    // Declared png, but the bytes are a jpeg / a text file.
    expect(await reason(await addFile(org.userB1.id, { bytes: JPEG, contentType: "image/png" }))).toBe("avatar_not_image");
    expect(await reason(await addFile(org.userB1.id, { bytes: Buffer.from("not an image at all"), contentType: "image/webp" }))).toBe("avatar_not_image");
    // RIFF header without WEBP at offset 8 (a WAV, say).
    const wav = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WAVEfmt ")]);
    expect(await reason(await addFile(org.userB1.id, { bytes: wav, contentType: "image/webp" }))).toBe("avatar_not_image");
    expect(await avatarOf(org.userB1.id)).toBeNull();
  });

  it("setting the current picture again after it was deleted is refused, not reported as set", async () => {
    const me = as(t, org.admin2.id);
    const f = await addFile(org.admin2.id);
    await me("account.avatar.set", { file_id: f });
    await t.c.db.db.execute(sql`UPDATE files SET deleted_at = now() WHERE /*scope:system*/ id = ${f}::uuid`);
    const e = await fails(me("account.avatar.set", { file_id: f }));
    expect(e.code).toBe("validation_error");
    expect(e.details.reason).toBe("avatar_invalid");
  });

  it("a service account has no picture", async () => {
    const sa = await as(t, org.admin.id)("auth.service_account.create", { name: "Máy chia deal", scopes: ["system:whoami"] });
    const f = await addFile(sa.id);
    const e = await fails(as(t, sa.id)("account.avatar.set", { file_id: f }));
    expect(e.code).toBe("forbidden");
    expect(e.details.reason).toBe("avatar_not_person");
    expect((await fails(as(t, sa.id)("account.avatar.clear", {}))).details.reason).toBe("avatar_not_person");
  });

  it("AI connections and automations cannot set or clear a picture", async () => {
    const f = await addFile(org.leaderA.id);
    expect((await fails(as(t, org.leaderA.id, "mcp")("account.avatar.set", { file_id: f }))).code).toBe("ai_not_allowed");
    expect((await fails(as(t, org.leaderA.id, "mcp")("account.avatar.clear", {}))).code).toBe("ai_not_allowed");
    for (const name of ["account.avatar.set", "account.avatar.clear", "people.avatar.list"]) {
      expect(isOperationAllowedForAutomation(t.c.registry.get(name))).toMatchObject({ allowed: false, reason: "ai_not_allowed" });
    }
    expect(await avatarOf(org.leaderA.id)).toBeNull();
  });
});

describe("avatar: links for many people", () => {
  it("a member gets links of people with a picture only; a Guest only their own", async () => {
    const f1 = await addFile(org.mgrA.id);
    await as(t, org.mgrA.id)("account.avatar.set", { file_id: f1 });
    const fg = await addFile(org.guestSale.id, { bytes: JPEG, contentType: "image/jpeg" });
    await as(t, org.guestSale.id)("account.avatar.set", { file_id: fg });
    const ask = [org.mgrA.id, org.guestSale.id, org.mgrB.id, newId()];

    const seen = await listIds(as(t, org.userA2.id), ask);
    expect(seen.map((x) => x.user_id).sort()).toEqual([org.mgrA.id, org.guestSale.id].sort());
    const got = await t.app.inject({ method: "GET", url: (() => { const u = new URL(seen.find((x) => x.user_id === org.mgrA.id)!.url); return u.pathname + u.search; })() });
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(PNG)).toBe(true);
    expect(got.headers["content-disposition"]).toContain("inline");

    const guest = await listIds(as(t, org.guestSale.id), ask);
    expect(guest.map((x) => x.user_id)).toEqual([org.guestSale.id]);
    expect(await listIds(as(t, org.guestData.id), ask)).toEqual([]);

    // A picture moved to the trash (file.delete) is no longer listed.
    const v = (await t.c.db.db.execute(sql`SELECT version FROM files WHERE /*scope:system*/ id = ${f1}::uuid`)).rows[0] as { version: number };
    await as(t, org.mgrA.id)("file.delete", { id: f1, version: v.version });
    expect((await listIds(as(t, org.userA2.id), [org.mgrA.id]))).toEqual([]);
  });

  it("a picture hidden by a file gate is left out of the list for others", async () => {
    const hidden = new Set<string>();
    registerFileGate(async (ctx, fileId) => (hidden.has(fileId) && ctx.actor.userId !== org.leaderB.id ? "hidden" : "ok"));
    const f = await addFile(org.leaderB.id);
    await as(t, org.leaderB.id)("account.avatar.set", { file_id: f });
    expect((await listIds(as(t, org.userA2.id), [org.leaderB.id])).map((x) => x.user_id)).toEqual([org.leaderB.id]);
    hidden.add(f);
    expect(await listIds(as(t, org.userA2.id), [org.leaderB.id])).toEqual([]);
  });

  it("GET /people/avatars takes up to 200 ids", async () => {
    const ids = Array.from({ length: 201 }, () => newId()).join(",");
    const r = await t.app.inject({ method: "GET", url: `/api/v1/people/avatars?ids=${ids}`, headers: devHeaders(org.userA1.id) });
    expect(r.statusCode).toBe(400);
    const ok = await t.app.inject({ method: "GET", url: `/api/v1/people/avatars?ids=${org.userA1.id}`, headers: devHeaders(org.userA1.id) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data).toEqual({ items: [] });
  });
});

describe("avatar: transfer of data", () => {
  it("the picture stays with the source; other files move", async () => {
    const o2 = await seedOrg(t);
    const pic = await addFile(o2.userA1.id);
    await as(t, o2.userA1.id)("account.avatar.set", { file_id: pic });
    const doc = await addFile(o2.userA1.id, { contentType: "application/pdf", bytes: Buffer.from("%PDF-1.4") });
    const admin = as(t, o2.admin.id);
    const preview = await admin("data.transfer.preview", { from_user_id: o2.userA1.id, to_user_id: o2.userA2.id });
    const ids = preview.groups.find((g: { handler: string }) => g.handler === "files").items.map((i: { id: string }) => i.id);
    expect(ids).toContain(doc);
    expect(ids).not.toContain(pic);
    await admin("data.transfer.execute", { from_user_id: o2.userA1.id, to_user_id: o2.userA2.id });
    expect((await fileState(doc)).owner_id).toBe(o2.userA2.id);
    expect((await fileState(pic)).owner_id).toBe(o2.userA1.id);
    expect(await avatarOf(o2.userA1.id)).toBe(pic);
  });
});
