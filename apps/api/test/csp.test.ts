import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cspDirectives, storageImgOrigins } from "../src/http/csp";
import { makeApp, type TestApp } from "./helpers";

describe("CSP of the API", () => {
  it("without the Google Picker the policy stays as it was: nothing of Google is opened", () => {
    const d = cspDirectives({ isProduction: false, googlePicker: false });
    expect(d.scriptSrc).toEqual(["'self'", "https://www.youtube.com"]);
    expect(d.connectSrc).toEqual(["'self'"]);
    expect(d.imgSrc).toEqual(["'self'", "data:"]);
    expect(d.frameSrc).toEqual(["'self'", "https://www.youtube.com", "https://www.youtube-nocookie.com"]);
    expect(d.mediaSrc).toEqual(["'self'", "https:", "blob:"]);
    expect(JSON.stringify(d)).not.toContain("google");
    expect(d.connectSrc).not.toContain("https://www.youtube.com");
  });

  it("with the Picker configured only the hosts it needs are opened", () => {
    const d = cspDirectives({ isProduction: true, googlePicker: true });
    expect(d.scriptSrc).toEqual(["'self'", "https://apis.google.com", "https://www.youtube.com"]);
    expect(d.frameSrc).toEqual(["'self'", "https://docs.google.com", "https://drive.google.com", "https://www.youtube.com", "https://www.youtube-nocookie.com"]);
    expect(d.connectSrc).toEqual(["'self'", "https://*.googleapis.com"]);
    expect(d.frameAncestors).toEqual(["'none'"]);
    expect(d.upgradeInsecureRequests).toEqual([]);
  });
});

describe("CSP img-src and the file store (cover images)", () => {
  it("opens exactly the origins of the configured S3 store, never https:", () => {
    const path = storageImgOrigins({ STORAGE_DRIVER: "s3", S3_ENDPOINT: "https://abc.r2.cloudflarestorage.com", S3_BUCKET: "soe", S3_FORCE_PATH_STYLE: true });
    expect(path).toEqual(["https://abc.r2.cloudflarestorage.com"]);
    const host = storageImgOrigins({ STORAGE_DRIVER: "s3", S3_ENDPOINT: "https://abc.r2.cloudflarestorage.com", S3_BUCKET: "soe", S3_FORCE_PATH_STYLE: false });
    expect(host).toEqual(["https://abc.r2.cloudflarestorage.com", "https://soe.abc.r2.cloudflarestorage.com"]);
    const d = cspDirectives({ isProduction: true, googlePicker: false, storageOrigins: path });
    expect(d.imgSrc).toEqual(["'self'", "data:", "https://abc.r2.cloudflarestorage.com"]);
    expect(JSON.stringify(d.imgSrc)).not.toContain('"https:"');
  });
  it("adds nothing without an S3 store (local driver, no bucket, bad endpoint)", () => {
    expect(storageImgOrigins({ STORAGE_DRIVER: "local" })).toEqual([]);
    expect(storageImgOrigins({ STORAGE_DRIVER: "s3" })).toEqual([]);
    expect(storageImgOrigins({ STORAGE_DRIVER: "s3", S3_BUCKET: "b", S3_ENDPOINT: "khong-phai-url" })).toEqual([]);
    expect(cspDirectives({ isProduction: false, googlePicker: false, storageOrigins: [] }).imgSrc).toEqual(["'self'", "data:"]);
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
    expect(csp).toContain("script-src 'self' https://www.youtube.com");
    expect(csp).toContain("media-src 'self' https: blob:");
    expect(csp).not.toContain("google");
  });
});
