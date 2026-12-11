import { z } from "zod";
import { AppError } from "@soe/shared";
import { searchDocs } from "./docs";
import { listFolders } from "./folders";
import { listLists, nameKey } from "./lists";
import { listTasks } from "./queries";
import { listViews } from "./saved-views";
import { listTags } from "./tags";
import type { Ctx } from "./tasks";
import { viewerOf } from "./visibility";

/**
 * The Workhub source of Ctrl+K (design module10 9.7): lists, folders, tasks, tags and saved views that match a text, each only if the caller may see it. Every
 * group goes through the function that already decides what the caller sees (the lists they can open, the folders of their tree, the tasks of the visibility
 * function in its "candidates first" form for a name search, the tags they may use, their own views). Nothing is read here by another route.
 */
export const SEARCH_GROUPS = ["lists", "folders", "tasks", "tags", "views", "docs"] as const;
export const SearchInput = z.object({
  q: z.string().trim().min(1, "Gõ ít nhất một chữ.").max(100),
  groups: z.string().max(100).optional().describe("Nhóm cần tìm, cách nhau bằng dấu phẩy: lists, folders, tasks, tags, views, docs. Mặc định cả sáu."),
  limit: z.coerce.number().int().min(1).max(20).default(6).describe("Số kết quả tối đa mỗi nhóm."),
  status: z.enum(["open", "closed", "all"]).default("open").describe("Việc tìm theo trạng thái."),
});

const Id = z.uuid();
export const SearchOut = z.object({
  lists: z.array(z.object({ id: Id, name: z.string(), kind: z.string(), status: z.string() })),
  folders: z.array(z.object({ id: Id, name: z.string(), scope: z.string() })),
  tasks: z.array(z.object({ id: Id, name: z.string(), status: z.string(), list_id: Id.nullable(), due_date: z.string().nullable(), assignee_id: Id.nullable() })),
  tags: z.array(z.object({ id: Id, path: z.string(), scope: z.string() })),
  views: z.array(z.object({ id: Id, name: z.string(), view_type: z.string().nullable(), scope: z.string(), list_id: Id.nullable() })),
  docs: z.array(z.object({ id: Id, name: z.string(), list_id: Id, list_name: z.string(), kind: z.string(), filename: z.string().nullable(), version: z.number().nullable(), match: z.string().nullable(), snippet: z.string().nullable() })),
});

export async function searchWorkhub(ctx: Ctx, i: z.output<typeof SearchInput>): Promise<z.infer<typeof SearchOut>> {
  const v = await viewerOf(ctx);
  if (!v.member) throw new AppError("forbidden", "Bạn không dùng được Workhub.");
  const want = new Set((i.groups ? i.groups.split(",").map((x) => x.trim()) : [...SEARCH_GROUPS]));
  for (const g of want) if (!(SEARCH_GROUPS as readonly string[]).includes(g)) throw new AppError("validation_error", `Nhóm "${g}" không có.`, { reason: "bad_group" });
  const key = nameKey(i.q);
  const has = (name: string): boolean => nameKey(name).includes(key);
  const res: z.infer<typeof SearchOut> = { lists: [], folders: [], tasks: [], tags: [], views: [], docs: [] };
  if (want.has("lists")) {
    const items = (await listLists(ctx, { status: "not_archived" })).items as { id: string; name: string; kind: string; status: string }[];
    res.lists = items.filter((l) => has(l.name)).slice(0, i.limit).map((l) => ({ id: l.id, name: l.name, kind: l.kind, status: l.status }));
  }
  if (want.has("folders")) {
    const items = (await listFolders(ctx)).items as { id: string; name: string; scope: string }[];
    res.folders = items.filter((f) => has(f.name)).slice(0, i.limit).map((f) => ({ id: f.id, name: f.name, scope: f.scope }));
  }
  if (want.has("tags")) res.tags = (await listTags(ctx, { q: i.q })).items.slice(0, i.limit).map((t) => ({ id: t.id, path: t.path, scope: t.scope }));
  if (want.has("views")) res.views = (await listViews(ctx, {})).items.filter((x) => has(x.name)).slice(0, i.limit).map((x) => ({ id: x.id, name: x.name, view_type: x.view_type, scope: x.scope, list_id: x.list_id }));
  // Documents (design 2.5, 9.7): the name first, then the words inside the file, each one only if the caller may see the document (doc-rights.ts).
  if (want.has("docs")) {
    const r = await searchDocs(ctx, { q: i.q, limit: i.limit });
    res.docs = r.items.map((d) => ({ id: d.id, name: d.name, list_id: d.list_id, list_name: d.list_name, kind: d.kind, filename: d.filename, version: d.version, match: d.match, snippet: d.snippet }));
  }
  if (want.has("tasks")) {
    const r = await listTasks(ctx, { filter: { field: "name", op: "contains", value: i.q }, status: i.status, limit: i.limit, fields: "id,name,status,list_id,due_date,assignee_id" }, v);
    res.tasks = r.items as unknown as z.infer<typeof SearchOut>["tasks"];
  }
  return res;
}
