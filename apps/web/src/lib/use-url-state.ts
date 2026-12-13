import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { idFromPath, idToPath, isUuid } from "@soe/shared";

type Params = Record<string, string>;

/** The router parses "?n=12" into the number 12: bring every value back to text, and a missing one to its default. */
export function readParams<T extends { [K in keyof T]: string }>(search: Record<string, unknown>, defaults: T): T {
  const out: Params = {};
  for (const k of Object.keys(defaults)) {
    const v = search[k];
    out[k] = v === undefined || v === null ? (defaults as Params)[k]! : String(v);
  }
  return out as T;
}

/** The next search object: the patch applied, and every key that is back to its default (or empty) removed so the URL stays short. */
export function mergeSearch(prev: Record<string, unknown>, patch: Params, defaults: Params): Record<string, unknown> {
  const next: Record<string, unknown> = { ...prev };
  for (const [k, v] of Object.entries(patch)) {
    if (v === (defaults[k] ?? "")) delete next[k];
    else next[k] = v;
  }
  return next;
}

/**
 * Keeps a tab or filter in the URL search params so a reload, a shared link and the back button bring it back.
 * `defaults` lists the keys this page owns (a module constant); other params of the URL are left alone.
 * Changes replace the current history entry: typing never fills the back stack.
 * Scroll position on return is restored by the router (see `scrollRestoration` in router.tsx).
 * `ids` names the keys that hold an id: the page reads and writes the UUID, the address carries the 22-character code (short-id.ts);
 * an old address with the UUID still opens and is replaced by the short one (V1.2-U7).
 */
export function useUrlState<T extends { [K in keyof T]: string }>(defaults: T, ids: readonly (keyof T & string)[] = []): [T, (patch: Partial<T>) => void] {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const value = readParams(search, defaults);
  for (const k of ids) value[k] = idFromPath(value[k]) as T[typeof k];
  const stale = ids.some((k) => isUuid(String(search[k] ?? "")));
  useEffect(() => {
    if (!stale) return;
    void (navigate as (o: unknown) => Promise<void>)({ search: (prev: Record<string, unknown>) => ({ ...prev, ...Object.fromEntries(ids.filter((k) => isUuid(String(prev[k] ?? ""))).map((k) => [k, idToPath(String(prev[k]))])) }), replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale]);
  const set = useCallback(
    (patch: Partial<T>) => {
      const out: Params = { ...(patch as Params) };
      for (const k of ids) if (out[k]) out[k] = idToPath(out[k]);
      void (navigate as (o: unknown) => Promise<void>)({ search: (prev: Record<string, unknown>) => mergeSearch(prev, out, defaults as Params), replace: true });
    },
    // defaults is a module constant by contract
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [navigate],
  );
  return [value, set];
}
