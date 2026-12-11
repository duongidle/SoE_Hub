import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cspDirectives } from "../src/http/csp";
import { makeApp, type TestApp } from "./helpers";

describe("CSP of the API", () => {
  it("without the Google Picker the policy stays as it was: nothing of Google is opened", () => {
    const d = cspDirectives({ isProduction: false, googlePicker: false });
    expect(d.scriptSrc).toEqual(["'self'"]);
    expect(d.connectSrc).toEqual(["'self'"]);
    expect(d.imgSrc).toEqual(["'self'", "data:"]);
    expect(d.frameSrc).toBeUndefined();
    expect(JSON.stringify(d)).not.toContain("google");
  });

  it("with the Picker configured only the hosts it needs are opened", () => {
    const d = cspDirectives({ isProduction: true, googlePicker: true });
    expect(d.scriptSrc).toEqual(["'self'", "https://apis.google.com"]);
    expect(d.frameSrc).toEqual(["'self'", "https://docs.google.com", "https://drive.google.com"]);
    expect(d.connectSrc).toEqual(["'self'", "https://*.googleapis.com"]);
    expect(d.frameAncestors).toEqual(["'none'"]);
    expect(d.upgradeInsecureRequests).toEqual([]);
  });
});

describe("CSP header of the running app (no Picker configured)", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp();
  });
  afterAll(async () => {
    await t.close();
  });
  it("sends the default policy", async () => {
    const r = await t.app.inject({ method: "GET", url: "/health" });
    const csp = String(r.headers["content-security-policy"]);
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("google");
  });
});
