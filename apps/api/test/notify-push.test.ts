import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { sql } from "drizzle-orm";
import { as, drainOutbox, fails, unlimit } from "./dh-helpers";
import { seedOrg, type Org } from "./fixtures";
import { makeApp, type TestApp } from "./helpers";
import { notify, NOTIFICATION_TYPES } from "../src/modules/notification";
import { revokeUserSessions } from "../src/auth/sessions";
import { configurePush, pushEnabled, setPushClock } from "../src/modules/notification/push";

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
  await t.c.db.db.execute(sql`DELETE /*scope:system*/ FROM user_prefs WHERE key = 'notify.quiet'`);
  setPushClock(() => new Date("2026-12-16T10:00:00+07:00")); // a Wednesday morning: outside the default quiet hours
});
afterAll(() => setPushClock(null));

describe("quiet hours", () => {
  const sendType = (type: string, priority?: "important" | "normal") => notify.send(t.c.db.db, { type, recipients: [org.userA1.id], ...(priority ? { priority } : {}), render: () => ({ title: "Thử", body: "Nội dung", link: "/workhub" }) });
  it("by default 21:00-07:30 and Sunday: the notification is saved (bell) but not pushed", async () => {
    await a1("notification.push.subscribe", sub(1));
    expect(await a1("home.prefs.get", { key: "notify.quiet" })).toEqual({ key: "notify.quiet", value: { enabled: true, from: "21:00", to: "07:30", days: [0] } });
    for (const clock of ["2026-12-16T22:00:00+07:00", "2026-12-17T06:00:00+07:00", "2026-12-20T12:00:00+07:00"]) {
      setPushClock(() => new Date(clock));
      expect(await msg(org.userA1.id)).toBe(1);
      await drainOutbox(t);
    }
    expect(send).not.toHaveBeenCalled();
    setPushClock(() => new Date("2026-12-17T07:30:00+07:00"));
    await msg(org.userA1.id);
    await drainOutbox(t);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("important notifications and the reminders and due dates the person set go through; a normal one waits", async () => {
    await a1("notification.push.subscribe", sub(1));
    setPushClock(() => new Date("2026-12-16T23:00:00+07:00"));
    await sendType(NOTIFICATION_TYPES.datahubShared, "important");
    await sendType(NOTIFICATION_TYPES.reminderDue);
    await sendType("workspace.task.due");
    await sendType(NOTIFICATION_TYPES.datahubShared); // normal: waits
    await drainOutbox(t);
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("own hours and days off; off means always pushed", async () => {
    await a1("notification.push.subscribe", sub(1));
    await a1("home.prefs.set", { key: "notify.quiet", value: { enabled: true, from: "12:00", to: "13:30", days: [3] } });
    setPushClock(() => new Date("2026-12-16T22:00:00+07:00")); // Wednesday: a whole quiet day
    await msg(org.userA1.id);
    setPushClock(() => new Date("2026-12-17T12:30:00+07:00")); // Thursday at lunch
    await msg(org.userA1.id);
    await drainOutbox(t);
    expect(send).not.toHaveBeenCalled();
    setPushClock(() => new Date("2026-12-17T22:00:00+07:00")); // Thursday evening: the default is replaced, not added
    await msg(org.userA1.id);
    await drainOutbox(t);
    expect(send).toHaveBeenCalledTimes(1);
    await a1("home.prefs.set", { key: "notify.quiet", value: { enabled: false, from: "21:00", to: "07:30", days: [0] } });
    setPushClock(() => new Date("2026-12-20T23:00:00+07:00"));
    await msg(org.userA1.id);
    await drainOutbox(t);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await fails(a1("home.prefs.set", { key: "notify.quiet", value: { enabled: true, from: "25:00", to: "07:30", days: [] } }))).details.reason).toBe("pref_invalid");
  });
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

  it("a merged group is pushed once: a rewrite refreshes the bell but is not pushed (design module6 5.3)", async () => {
    await a1("notification.push.subscribe", sub(1));
    const group = (title: string) => notify.send(t.c.db.db, { type: NOTIFICATION_TYPES.datahubShared, recipients: [org.userA1.id], sourceEventId: "11111111-2222-5333-a444-555555555555", merge: true, render: () => ({ title, body: "Nội dung thử", link: "/workhub" }) });
    expect(await group("Lần đầu")).toBe(1);
    await drainOutbox(t);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await group("Viết lại")).toBe(1);
    const [ev] = (await t.c.db.db.execute(sql`SELECT payload FROM outbox WHERE event = 'notification.notification.created' AND payload ->> 'user_id' = ${org.userA1.id} ORDER BY created_at DESC LIMIT 1`)).rows as { payload: { merged?: boolean } }[];
    expect(ev!.payload.merged).toBe(true);
    await drainOutbox(t);
    expect(send).toHaveBeenCalledTimes(1);
    const [n] = (await t.c.db.db.execute(sql`SELECT title, read_at FROM notifications WHERE /*scope:system*/ user_id = ${org.userA1.id}::uuid AND source_event_id = '11111111-2222-5333-a444-555555555555'`)).rows as { title: string; read_at: string | null }[];
    expect(n).toMatchObject({ title: "Viết lại", read_at: null });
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
