import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/lib/api";
import { readForEdit } from "../src/pages/library/read-for-edit";

/**
 * The skill edit page (/ai-hub/tai-len/$id) loads through readForEdit. Bug of the redesign (16/12): it read only
 * `?source=working`, which answers not_found for a published skill with no draft, so "Sửa" showed "Không tìm thấy bài.".
 * Invented data only.
 */
const calls: string[] = [];
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const notFound = () => answer(404, { error: { code: "not_found", message: "Không tìm thấy bài." } });
function serve(routes: Record<string, () => Response>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url);
    const r = routes[url];
    return r ? r() : notFound();
  }));
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe("readForEdit", () => {
  it("a published skill with no draft: the working read is not found, so the page gets the live version", async () => {
    serve({ "/api/v1/aihub/skills/s1": () => answer(200, { data: { id: "s1", version: 1, version_status: "published", working: null, replaces: "s0" } }) });
    const got = await readForEdit<{ version_status: string; replaces: string | null }>("/aihub/skills/s1");
    expect(got).toMatchObject({ version_status: "published", replaces: "s0" });
    expect(calls).toEqual(["/api/v1/aihub/skills/s1?source=working", "/api/v1/aihub/skills/s1"]);
  });

  it("a skill with a draft: the working version, one call only", async () => {
    serve({ "/api/v1/aihub/skills/s2?source=working": () => answer(200, { data: { id: "s2", version: 3, version_status: "returned" } }) });
    expect(await readForEdit<{ version: number }>("/aihub/skills/s2")).toMatchObject({ version: 3 });
    expect(calls).toEqual(["/api/v1/aihub/skills/s2?source=working"]);
  });

  it("another error is not hidden by the fallback", async () => {
    serve({ "/api/v1/aihub/skills/s3?source=working": () => answer(403, { error: { code: "forbidden", message: "Không có quyền." } }) });
    const e = await readForEdit("/aihub/skills/s3").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).code).toBe("forbidden");
    expect(calls).toHaveLength(1);
  });

  it("a skill that does not exist stays not found", async () => {
    serve({});
    const e = await readForEdit("/aihub/skills/s4").catch((x: unknown) => x);
    expect((e as ApiError).code).toBe("not_found");
    expect(calls).toHaveLength(2);
  });
});
