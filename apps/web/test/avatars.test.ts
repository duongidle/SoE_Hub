import { describe, expect, it, vi } from "vitest";
import { AVATAR_MAX_AGE_MS, avatarErrorText, avatarSourceProblem, createAvatarBatcher, freshAvatar, isAvatarId, squareCrop } from "../src/lib/avatars";

const id = (n: number) => `0193b0a0-0000-7000-8000-${String(n).padStart(12, "0")}`;

describe("createAvatarBatcher", () => {
  it("asks once for every id of the same tick, repeated ids once, and gives null to people without a photo", async () => {
    const fetcher = vi.fn(async (ids: string[]) => ids.filter((x) => x !== id(2)).map((x) => ({ user_id: x, url: `u/${x}` })));
    const load = createAvatarBatcher(fetcher);
    const got = await Promise.all([load(id(1)), load(id(2)), load(id(1)), load(id(3))]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toEqual([id(1), id(2), id(3)]);
    expect(got).toEqual([`u/${id(1)}`, null, `u/${id(1)}`, `u/${id(3)}`]);
  });

  it("splits more than 200 ids into calls of at most 200", async () => {
    const fetcher = vi.fn(async (ids: string[]) => ids.map((x) => ({ user_id: x, url: x })));
    const load = createAvatarBatcher(fetcher);
    await Promise.all(Array.from({ length: 450 }, (_, i) => load(id(i))));
    expect(fetcher.mock.calls.map((c) => c[0].length)).toEqual([200, 200, 50]);
  });

  it("a later tick makes a new call; a failed call rejects only its own ids", async () => {
    let fail = true;
    const fetcher = vi.fn(async (ids: string[]) => {
      if (fail) throw new Error("down");
      return ids.map((x) => ({ user_id: x, url: x }));
    });
    const load = createAvatarBatcher(fetcher);
    await expect(load(id(1))).rejects.toThrow("down");
    fail = false;
    await expect(load(id(1))).resolves.toBe(id(1));
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("avatar helpers", () => {
  it("only asks for ids the server accepts", () => {
    expect(isAvatarId(id(1))).toBe(true);
    expect(isAvatarId(undefined)).toBe(false);
    expect(isAvatarId("me")).toBe(false);
  });
  it("crops the centred square", () => {
    expect(squareCrop(400, 300)).toEqual({ sx: 50, sy: 0, side: 300 });
    expect(squareCrop(301, 600)).toEqual({ sx: 0, sy: 149, side: 301 });
    expect(squareCrop(10, 10)).toEqual({ sx: 0, sy: 0, side: 10 });
  });
  it("refuses other types and huge sources before decoding", () => {
    expect(avatarSourceProblem({ type: "image/png", size: 1000 })).toBeNull();
    expect(avatarSourceProblem({ type: "image/gif", size: 1000 })).toMatch(/PNG, JPEG hoặc WebP/);
    expect(avatarSourceProblem({ type: "image/jpeg", size: 21 * 1024 * 1024 })).toMatch(/20 MB/);
  });
  it("hands out a cached link only while it is young enough to open", () => {
    const now = 10 * AVATAR_MAX_AGE_MS;
    expect(freshAvatar("u", now - 60_000, now)).toBe("u");
    expect(freshAvatar(null, now - 60_000, now)).toBeNull();
    expect(freshAvatar("u", now - AVATAR_MAX_AGE_MS, now)).toBeUndefined();
    expect(freshAvatar(null, now - AVATAR_MAX_AGE_MS - 1, now)).toBeUndefined();
    expect(freshAvatar(undefined, now, now)).toBeUndefined();
  });
  it("translates the server's reasons", () => {
    expect(avatarErrorText("validation_error", "avatar_too_large")).toMatch(/2 MB/);
    expect(avatarErrorText("validation_error", "avatar_not_image")).toMatch(/PNG/);
    expect(avatarErrorText("forbidden", "avatar_not_person")).toMatch(/dịch vụ/);
    expect(avatarErrorText("conflict", undefined)).toBeNull();
  });
});
