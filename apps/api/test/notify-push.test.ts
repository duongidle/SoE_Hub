import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { sql } from "drizzle-orm";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { notify, NOTIFICATION_TYPES } from "../src/modules/notification";
import { revokeUserSessions } from "../src/auth/sessions";
import { configurePush, pushEnabled } from "../src/modules/notification/push";

vi.mock("web-push", async (orig) => {
  const m = await orig<Record<string, unknown> & { default?: Record<string, unknown> }>();
  const base = m.default ?? m;
  return { ...m, default: { ...base, sendNotification: vi.fn() } };
});

/** Module 10 mục 7: Web Push. Invented data only; the push service is a mock. */
const send = webpush.sendNotification as unknown as ReturnType<typeof vi.fn>;
let t: TestApp;
let org: Org;
let a1: ReturnType<typeof as>;
let a2: ReturnType<typeof as>;
const keys = webpush.generateVAPIDKeys();
const sub = (n: number) => ({ endpoint: `https://push.example.test/send/${n}`, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } });
const msg = (to: string, title = "Có việc mới") => notify.send(t.c.db.db, { type: NOTIFICATION_TYPES.datahubShared, recipients: [to], render: () => ({ title, body: "Nội dung thử", link: "/workhub" }) });

beforeAll(async () => {
  t = await makeApp({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: "mailto:admin@example.test" });
  org = await seedOrg(t);
  for (const p of [org.userA1, org.userA2]) await unlimit(t, p.id);
  a1 = as(t, org.userA1.id);
  a2 = as(t, org.userA2.id);
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  send.mockReset();
  send.mockResolvedValue({ statusCode: 201 });
  await t.c.db.db.execute(sql`DELETE /*scope:system*/ FROM push_subscriptions`);
  await t.c.db.db.execute(sql`UPDATE /*scope:system*/ notification_settings SET push_disabled_types = '{}'`);
});

describe("Web Push", () => {
  it("reports the public key, registers a device, lists and removes it", async () => {
    expect(await a1("notification.push.config", {})).toEqual({ enabled: true, public_key: keys.publicKey });
    const r = (await a1("notification.push.subscribe", { ...sub(1), device: "Máy thử" })) as { id: string };
    await a1("notification.push.subscribe", sub(1));
    const l = (await a1("notification.push.list", {})) as { items: { id: string; device: string }[] };
    expect(l.items).toHaveLength(1);
    expect((await a2("notification.push.list", {})) as { items: unknown[] }).toEqual({ items: [] });
    expect(await a2("notification.push.unsubscribe", { id: r.id })).toEqual({ removed: 0 });
    expect(await a1("notification.push.unsubscribe", { endpoint: sub(1).endpoint })).toEqual({ removed: 1 });
  });

  it("a created notification is pushed to the devices of its recipient only", async () => {
    await a1("notification.push.subscribe", sub(1));
    await a1("notification.push.subscribe", sub(2));
    await a2("notification.push.subscribe", sub(3));
    expect(await msg(org.userA1.id)).toBe(1);
    await drainOutbox(t);
    expect(send).toHaveBeenCalledTimes(2);
    const [target, body] = send.mock.calls[0] as [{ endpoint: string }, string];
    expect(target.endpoint).toContain("push.example.test");
    expect(JSON.parse(body)).toMatchObject({ title: "Có việc mới", link: "/workhub" });
  });

  it("a type switched off for push is not pushed, but the bell still gets it", async () => {
    await a1("notification.push.subscribe", sub(1));
    await a1("notification.settings.set", { push_disabled_types: [NOTIFICATION_TYPES.datahubShared] });
    const s = (await a1("notification.settings.get", {})) as { types: { type: string; push: boolean; enabled: boolean }[] };
    expect(s.types.find((x) => x.type === NOTIFICATION_TYPES.datahubShared)).toMatchObject({ push: false, enabled: true });
    expect(await msg(org.userA1.id)).toBe(1);
    await drainOutbox(t);
    expect(send).not.toHaveBeenCalled();
    expect((await fails(a1("notification.settings.set", { push_disabled_types: ["khong.co"] }))).details.reason).toBe("unknown_type");
  });

  it("removes a device the push service reports gone (410) and keeps one that merely failed", async () => {
    await a1("notification.push.subscribe", sub(1));
    await a1("notification.push.subscribe", sub(2));
    send.mockImplementation(async (s: { endpoint: string }) => {
      throw Object.assign(new Error("x"), { statusCode: s.endpoint.endsWith("/1") ? 410 : 500 });
    });
    await msg(org.userA1.id);
    await drainOutbox(t);
    const l = (await a1("notification.push.list", {})) as { items: unknown[] };
    expect(l.items).toHaveLength(1);
  });

  it("the test push reaches the caller's devices; push is not for AI connections", async () => {
    await a1("notification.push.subscribe", sub(1));
    expect(await a1("notification.push.test", {})).toEqual({ sent: 1 });
    const op = t.c.registry.get("notification.push.subscribe");
    expect(op?.aiAllowed).toBe(false);
  });

  it("revoking a user's sessions (password change, lock, admin revoke) removes that user's devices only", async () => {
    await a1("notification.push.subscribe", sub(1));
    await a2("notification.push.subscribe", sub(3));
    await revokeUserSessions(t.c.db.db, org.userA1.id, { by: org.userA1.id, reason: "Đổi mật khẩu" });
    expect(((await a1("notification.push.list", {})) as { items: unknown[] }).items).toHaveLength(0);
    expect(((await a2("notification.push.list", {})) as { items: unknown[] }).items).toHaveLength(1);
  });

  it("without keys push is off and nothing fails", async () => {
    await a1("notification.push.subscribe", sub(1));
    configurePush({ PUBLIC_URL: "http://localhost:3000" });
    expect(pushEnabled()).toBe(false);
    expect(await a1("notification.push.config", {})).toEqual({ enabled: false, public_key: null });
    expect((await fails(a1("notification.push.subscribe", sub(2)))).details.reason).toBe("push_disabled");
    expect(await msg(org.userA1.id)).toBe(1);
    await drainOutbox(t);
    expect(send).not.toHaveBeenCalled();
    configurePush({ VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: "mailto:admin@example.test", PUBLIC_URL: "http://localhost:3000" });
  });
});
