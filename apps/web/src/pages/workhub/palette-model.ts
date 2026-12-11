import { Briefcase, FileText, FolderOpen, ListTodo, Tag as TagIcon, Bookmark } from "lucide-react";
import { idToPath } from "@soe/shared";
import { docHref } from "./docs/model";
import type { PaletteItem } from "../../components/command-palette/registry";

export interface SearchResult {
  lists: { id: string; name: string; kind: string; status: string }[];
  folders: { id: string; name: string; scope: string }[];
  tasks: { id: string; name: string; status: string; list_id: string | null; due_date: string | null }[];
  tags: { id: string; path: string; scope: string }[];
  views: { id: string; name: string; view_type: string | null; scope: string; list_id: string | null }[];
  docs: { id: string; name: string; list_id: string; list_name: string; kind: string; filename: string | null; version: number | null; match: string | null; snippet: string | null }[];
}

/** Where a saved view opens: a view of a list opens that list in its kind of view; a saved filter opens on its own. */
export const viewHref = (v: SearchResult["views"][number]): string =>
  v.list_id ? `/workhub?list=${idToPath(v.list_id)}${v.view_type ? `&xem=${v.view_type}` : ""}` : `/workhub?sv=${idToPath(v.id)}`;

/** The answer of `workspace.search` as rows of the palette (list, folder, task, tag, saved view). The server decides what the person may see. */
export function searchItems(r: SearchResult): PaletteItem[] {
  return [
    ...r.lists.map((l): PaletteItem => ({ id: "ws-list:" + l.id, label: l.name, detail: "List", icon: ListTodo, href: `/workhub?list=${idToPath(l.id)}` })),
    ...r.folders.map((f): PaletteItem => ({ id: "ws-folder:" + f.id, label: f.name, detail: "Thư mục", icon: FolderOpen, href: "/workhub" })),
    ...r.tasks.map((t): PaletteItem => ({ id: "ws-task:" + t.id, label: t.name, detail: t.due_date ? `Việc · ${t.due_date.slice(8, 10)}/${t.due_date.slice(5, 7)}` : "Việc", icon: Briefcase, href: `/workhub?viec=${idToPath(t.id)}` })),
    ...r.tags.map((t): PaletteItem => ({ id: "ws-tag:" + t.id, label: "#" + t.path, detail: "Tag", icon: TagIcon, href: `/workhub?tag=${idToPath(t.id)}` })),
    ...r.views.map((v): PaletteItem => ({ id: "ws-view:" + v.id, label: v.name, detail: "Bộ lọc đã lưu", icon: Bookmark, href: viewHref(v) })),
    ...(r.docs ?? []).map((d): PaletteItem => ({ id: "ws-doc:" + d.id, label: d.name, detail: `Tài liệu · ${d.list_name}${d.version ? ` · v${d.version}` : ""}`, icon: FileText, href: docHref(d.list_id, d.id) })),
  ];
}

