import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { loadConfig } from "../src/config";
import { assertOutboundAllowed, OutboundBlockedError } from "../src/core/outbound";
import { googleApi, setGoogleApi, type GoogleApi } from "../src/modules/workspace/google/client";
import { configurePush, pushToUser } from "../src/modules/notification/push";
import { makeApp, type TestApp } from "./helpers";

vi.mock("web-push", async (orig) => {
  const m = await orig<Record<string, unknown> & { default?: Record<string, unknown> }>();
  const base = m.default ?? m;
  return { ...m, default: { ...base, sendNotification: vi.fn() } };
});

/** V1.2-D1: APP_ENV=test blocks what leaves the system (design ha-tang 7). Invented data only. */
const dev = { NODE_ENV: "development", DATABASE_URL: "postgres://x" };

describe("APP_ENV", () => {
  it("defaults to prod, accepts test, refuses anything else", () => {
    expect(loadConfig(dev).APP_ENV).toBe("prod");
    expect(loadConfig({ ...dev, APP_ENV: "test" }).APP_ENV).toBe("test");
    expect(() => loadConfig({ ...dev, APP_ENV: "staging" })).toThrow(/APP_ENV/);
  });

  it("assertOutboundAllowed: silent on prod, a clear error on test", () => {
    expect(() => assertOutboundAllowed({ APP_ENV: "prod" }, "x")).not.toThrow();
    expect(() => assertOutboundAllowed({}, "x")).not.toThrow();
    expect(() => assertOutboundAllowed({ APP_ENV: "test" }, "không gửi thử")).toThrow(OutboundBlockedError);
    expect(() => assertOutboundAllowed({ APP_ENV: "test" }, "không gửi thử")).toThrow("Bị chặn ở bản test: không gửi thử.");
  });
});

describe("Google writes", () => {
  const calls: string[] = [];
  const fake = {
    listCalendars: async () => {
      calls.push("listCalendars");
      return [];
    },
    createEvent: async () => {
      calls.push("createEvent");
      return { id: "e", etag: null, updated: null, visibility: null };
    },
    patchEvent: async () => {
      calls.push("patchEvent");
      return null;
    },
    deleteEvent: async () => {
      calls.push("deleteEvent");
    },
  } as unknown as GoogleApi;
  beforeAll(() => setGoogleApi(fake));
  afterAll(() => setGoogleApi(null));

  it("test instance: create, patch and delete are refused, reading still works", async () => {
    const api = googleApi(loadConfig({ ...dev, APP_ENV: "test" }));
    await expect(api.createEvent("t", "c", {} as never)).rejects.toThrow("Bị chặn ở bản test");
    await expect(api.patchEvent("t", "c", "e", {})).rejects.toThrow("Bị chặn ở bản test");
    await expect(api.deleteEvent("t", "c", "e")).rejects.toThrow("Bị chặn ở bản test");
    expect(await api.listCalendars("t")).toEqual([]);
    expect(calls).toEqual(["listCalendars"]);
  });

  it("prod: writes go through", async () => {
    calls.length = 0;
    const api = googleApi(loadConfig(dev));
    await api.createEvent("t", "c", {} as never);
    await api.deleteEvent("t", "c", "e");
    expect(calls).toEqual(["createEvent", "deleteEvent"]);
  });
});

describe("Web Push", () => {
  const send = webpush.sendNotification as unknown as ReturnType<typeof vi.fn>;
  const keys = webpush.generateVAPIDKeys();
  const base = { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: "mailto:admin@example.test", PUBLIC_URL: "http://localhost:3000" };
  afterAll(() => configurePush({ PUBLIC_URL: "http://localhost:3000" }));

  it("test instance: nothing is pushed and an info line says so", async () => {
    const info = vi.fn();
    configurePush({ ...base, APP_ENV: "test" }, { info, warn: vi.fn() } as never);
    send.mockReset();
    // The block comes before any database read, so no database is needed here.
    expect(await pushToUser(null as never, "00000000-0000-7000-8000-000000000001", { title: "t", body: "b", link: null, tag: "x" })).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(info.mock.calls.some((c) => String(c[1]).includes("Bị chặn ở bản test"))).toBe(true);
  });
});

describe("auth.config", () => {
  let t: TestApp;
  afterAll(async () => t?.close());
  it("returns app_env (prod by default, test on the test instance)", async () => {
    t = await makeApp();
    expect((await t.app.inject({ method: "GET", url: "/api/v1/auth/config" })).json().data.app_env).toBe("prod");
    await t.close();
    t = await makeApp({ APP_ENV: "test" });
    expect((await t.app.inject({ method: "GET", url: "/api/v1/auth/config" })).json().data.app_env).toBe("test");
  });
});
