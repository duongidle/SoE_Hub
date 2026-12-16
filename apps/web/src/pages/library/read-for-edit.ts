import { api, ApiError } from "@/lib/api";

/**
 * The version an author opens to edit: the working one (draft, pending, returned) if there is one, else the live one.
 * `?source=working` answers not_found when a published post has no working version (`readPost`, publish/engine.ts),
 * so that case falls back to the plain read, which gives the author the live version without counting a view.
 * Saving from it starts a new version on the server (`saveDraft` bases it on the live content).
 * `path` must not already contain a query string (`?source=working` is appended as is).
 */
export async function readForEdit<T>(path: string): Promise<T> {
  try {
    return await api<T>("GET", `${path}?source=working`);
  } catch (e) {
    if (!(e instanceof ApiError && e.code === "not_found")) throw e;
  }
  return api<T>("GET", path);
}
