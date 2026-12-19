import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo } from "react";
import { notify } from "@/components/ui/toast";
import { errorMessage } from "@/components/ui/form";
import { ApiError, api, apiList, qs } from "@/lib/api";
import { lookupPeople } from "@/lib/datahub/api";
import { liveThrottle } from "@/lib/live-sync";
import { refreshWs, writeTaskResult } from "@/lib/ws-scopes";
import type { PersonInfo } from "@/lib/people";
import type { FilterNode } from "@soe/shared";
import { quickFilter } from "./filter-model";
import type { DepartedPage, OverviewPage, SourceColumn, GanttData, MatrixData, CommentItem, SavedView, TagNode, BulkResult, CommentTarget, FieldOut, FolderBrief, HistoryItem, ListBrief, ListDetail, ListOrder, QuickParse, Task, TaskDetail, TemplateBrief, TemplateDetail } from "./types";

/** Every Workhub query key starts with this, so one invalidate refreshes the screen after a change or a live signal. */
export const WS = "ws";
export const PAGE = 50;

type Params = Record<string, string | number | boolean | null | undefined>;

/** A list of tasks read page by page (keyset cursor): `rows` is every page so far, `more` loads the next one. */
export function useTaskPages(key: string, path: string, params: Params, enabled = true) {
  const q = useInfiniteQuery({
    queryKey: [WS, "tasks", key, path, params],
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => apiList<Task>(`${path}${qs({ ...params, limit: PAGE, cursor: pageParam })}`),
    getNextPageParam: (p) => p.next_cursor ?? undefined,
  });
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  return { ...q, rows };
}

/** The tasks stuck to one Datahub row (every status, open first by the server's order). Anyone who sees the row sees its public tasks. */
export const useRowTasks = (tableId: string, rowId: string, enabled = true) => useTaskPages(`row-${rowId}`, `/workspace/rows/${tableId}/${rowId}/tasks`, { status: "all" }, enabled);

/** The comments of a task, a list or a row (oldest first, deleted ones included) and how many are alive. A signal `ws.comment.changed` refreshes it with every other Workhub query. */
export const useComments = (t: CommentTarget, enabled = true) =>
  useQuery({
    queryKey: [WS, "comments", t.type, t.id],
    enabled,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
    queryFn: () => api<{ items: CommentItem[]; total: number }>("GET", `/workspace/comments${qs({ object_type: t.type, object_id: t.id, table_id: t.tableId, row_id: t.rowId })}`),
  });

/** People who can be named with "@" on this object: only those who see it, so a suggestion is never refused when the comment is sent (design 6). */
export const mentionable = (t: CommentTarget, q: string) =>
  api<{ items: { id: string; full_name: string; will_watch?: boolean }[] }>("GET", `/workspace/comments/mentionable${qs({ object_type: t.type, object_id: t.id, table_id: t.tableId, row_id: t.rowId, q })}`).then((r) => r.items as (PersonInfo & { will_watch?: boolean })[]);

/** My own order of the tasks inside the groups of one list (kept on the server, the same on every device). */
export const useListOrder = (listId: string) => useQuery({ queryKey: [WS, "list-order", listId], queryFn: () => api<ListOrder>("GET", `/workspace/lists/${listId}/order`), staleTime: 30_000 });

/** Most tasks of one list a view loads (pages of 500). Beyond it the list says so. */
export const LIST_TASK_CAP = 3000;

/**
 * Every task of one list (any status, sub-tasks included), fetched page after page. Danh sách, Kanban and the overview of the list page read
 * this one query, so they always show the same tasks; the server already limits it to the tasks the person may see.
 */
export function useListTasks(listId: string, adv?: FilterNode, enabled = true) {
  const q = useInfiniteQuery({
    queryKey: [WS, "list-tasks", listId, adv ?? null],
    enabled,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => apiList<Task>(`/workspace/tasks${qs({ list_id: listId, status: "all", sort: "due_date:asc,id:asc", limit: 500, cursor: pageParam, adv })}`),
    getNextPageParam: (p) => p.next_cursor ?? undefined,
  });
  const count = q.data?.pages.reduce((n, p) => n + p.data.length, 0) ?? 0;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  useEffect(() => {
    if (enabled && hasNextPage && !isFetchingNextPage && count < LIST_TASK_CAP) void fetchNextPage();
  }, [enabled, hasNextPage, isFetchingNextPage, fetchNextPage, count]);
  const rows = useMemo(() => q.data?.pages.flatMap((p) => p.data) ?? [], [q.data]);
  return { ...q, rows, truncated: !!hasNextPage && count >= LIST_TASK_CAP };
}

/** The bars, groups and dependencies of the Gantt of a list (what the person sees; `status` as in the list page). */
export const useGantt = (listId: string, status: string, enabled = true) => useQuery({ queryKey: [WS, "gantt", listId, status], enabled, queryFn: () => api<GanttData>("GET", `/workspace/lists/${listId}/gantt${qs({ status })}`) });
/** The four cells of the Eisenhower matrix of a list. */
export const useMatrix = (listId: string, status: string, enabled = true) => useQuery({ queryKey: [WS, "matrix", listId, status], enabled, queryFn: () => api<MatrixData>("GET", `/workspace/lists/${listId}/matrix${qs({ status })}`) });

/** The matrix of Việc của tôi: the tasks of that screen with its filters (`status`, quick `filter`, advanced `adv` or the saved filter `saved_filter_id`). */
export const useMyMatrix = (params: { status: string; filter?: unknown; adv?: unknown; saved_filter_id?: string }, enabled = true) => useQuery({ queryKey: [WS, "matrix", "my", params], enabled, queryFn: () => api<MatrixData>("GET", `/workspace/my/matrix${qs({ ...params, filter: params.filter as object | undefined, adv: params.adv as object | undefined })}`) });

export const useList = (id: string | null) => useQuery({ queryKey: [WS, "list", id], enabled: !!id, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2, queryFn: () => api<ListDetail>("GET", `/workspace/lists/${id}`) });

/** `rowId`: the task is opened from the Datahub row it is attached to (read only for a person with no role on it). */
export const useTask = (id: string | null, rowId?: string) => useQuery({ queryKey: [WS, "task", id], enabled: !!id, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2, queryFn: () => api<TaskDetail>("GET", `/workspace/tasks/${id}${qs({ row_id: rowId })}`) });
export const useTaskHistory = (id: string, enabled: boolean, rowId?: string) => useQuery({ queryKey: [WS, "history", id], enabled, queryFn: () => api<{ items: HistoryItem[] }>("GET", `/workspace/tasks/${id}/history${qs({ row_id: rowId })}`) });

/** Number of tasks left in the Inbox (the badge in the side bar). */
export const useInboxCount = () => useQuery({ queryKey: [WS, "inbox-count"], queryFn: async () => (await apiList<Task>(`/workspace/inbox${qs({ limit: 1, include_total: true })}`)).total ?? 0, staleTime: 15_000 });

/** The name of my Inbox and its extra criteria (`workspace.inbox.get|set`; the Inbox is always the minimum plus the extra criteria). */
export interface InboxPrefs { name: string; default_name: string; filter: FilterNode | null; filter_expr: string | null; valid: boolean; version: number }
export const useInboxPrefs = () => useQuery({ queryKey: [WS, "inbox-prefs"], queryFn: () => api<InboxPrefs>("GET", "/workspace/inbox/prefs"), staleTime: 60_000 });

/** The custom fields of a list, or the default set of the tree when `listId` is null (design 3.3). `hidden`: the hidden ones too (the settings screen). */
export const useFieldDefs = (listId: string | null, hidden = false, enabled = true) =>
  useQuery({ queryKey: [WS, "fields", listId ?? "tree", hidden], enabled, staleTime: 30_000, queryFn: () => api<{ list_id: string | null; items: FieldOut[] }>("GET", `/workspace/fields${qs({ list_id: listId ?? undefined, include_hidden: hidden || undefined })}`).then((r) => r.items) });

/** The value of one field on each task of a list the person sees (task id -> stored value), for grouping and filtering a list by that field. */
export function useFieldValues(fieldId: string | null, listId: string) {
  const q = useQuery({ queryKey: [WS, "field-values", listId, fieldId], enabled: !!fieldId, queryFn: () => api<{ items: { task_id: string; value: unknown }[]; truncated: boolean }>("GET", `/workspace/field-values${qs({ field_id: fieldId!, list_id: listId, status: "all" })}`) });
  const values = useMemo(() => new Map((q.data?.items ?? []).map((x) => [x.task_id, x.value] as const)), [q.data]);
  return { values, ready: !!fieldId && q.isSuccess, loading: !!fieldId && q.isLoading, truncated: q.data?.truncated ?? false };
}

/** The value of several fields on each task of a list (field id -> task id -> value), one query per field (the same cache as `useFieldValues`). */
export function useFieldValueMaps(fieldIds: string[], listId: string) {
  const res = useQueries({
    queries: fieldIds.map((id) => ({ queryKey: [WS, "field-values", listId, id], queryFn: () => api<{ items: { task_id: string; value: unknown }[]; truncated: boolean }>("GET", `/workspace/field-values${qs({ field_id: id, list_id: listId, status: "all" })}`) })),
  });
  const stamp = res.map((r) => r.dataUpdatedAt).join(",");
  const idKey = fieldIds.join(",");
  const values = useMemo(() => new Map(idKey.split(",").filter(Boolean).map((id, i) => [id, new Map((res[i]?.data?.items ?? []).map((x) => [x.task_id, x.value] as const))] as const)), [idKey, stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  return { values, loading: res.some((r) => r.isLoading), truncated: res.some((r) => r.data?.truncated) };
}

export const useMyLists = () => useQuery({ queryKey: [WS, "lists"], queryFn: async () => (await apiList<ListBrief>("/workspace/lists")).data, staleTime: 30_000 });

/** The page "Các list": one page of the lists the person opens with progress and flags, all counted by the server (`workspace.list.overview`). */
export const useListsOverview = (p: Record<string, string | number | undefined>, enabled = true) =>
  useQuery({ queryKey: [WS, "lists-overview", p], enabled, placeholderData: (prev) => prev, queryFn: () => api<OverviewPage>("GET", `/workspace/lists-overview${qs(p)}`) });

/** After how many quiet days a list is flagged "nguội" for this tree, and whether the person (the Manager) may change it. */
export const useListHealth = () => useQuery({ queryKey: [WS, "list-health"], staleTime: 60_000, queryFn: () => api<{ settings: { cold_days: number }; can_edit: boolean }>("GET", "/workspace/list-health") });

/** The open tasks of people who left, with the people grouped (`workspace.departed.list`; Leader and Manager only). */
export const useDeparted = (assigneeId: string, page: number, enabled = true) =>
  useQuery({ queryKey: [WS, "departed", assigneeId, page], enabled, placeholderData: (prev) => prev, queryFn: () => api<DepartedPage>("GET", `/workspace/departed-tasks${qs({ assignee_id: assigneeId || undefined, page, page_size: 50 })}`) });

/** The columns of the metric source "Việc" (what the chart builder offers; one list, the one the engine reads). */
export const useWorkhubSource = (enabled = true) =>
  useQuery({ queryKey: [WS, "metric-source"], enabled, staleTime: 5 * 60_000, queryFn: () => api<{ source: string; name: string; columns: SourceColumn[] }>("GET", "/workspace/metric-source") });

export const useFolders = () => useQuery({ queryKey: [WS, "folders"], queryFn: async () => (await api<{ items: FolderBrief[] }>("GET", "/workspace/folders")).items, staleTime: 30_000 });

/** Names of the lists named by some tasks (a person may see a task of a list they cannot open). */
export function useListNames(ids: (string | null | undefined)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))].sort();
  const q = useQuery({ queryKey: [WS, "list-names", list.join(",")], enabled: list.length > 0, staleTime: 30_000, queryFn: () => api<{ items: ListBrief[] }>("GET", `/workspace/list-names${qs({ ids: list.join(",") })}`) });
  return useMemo(() => new Map((q.data?.items ?? []).map((l) => [l.id, l] as const)), [q.data]);
}

export function usePeopleByIds(ids: (string | null | undefined)[]): Map<string, PersonInfo> {
  const list = [...new Set(ids.filter((x): x is string => !!x))].sort();
  const q = useQuery({ queryKey: ["people-ids", list.join(",")], enabled: list.length > 0, staleTime: 60_000, queryFn: () => lookupPeople({ ids: list }) });
  return useMemo(() => new Map((q.data ?? []).map((p) => [p.id, p] as const)), [q.data]);
}

export const quickParse = (text: string, keepDateText?: boolean) => api<QuickParse>("GET", `/workspace/quick-parse${qs({ text, keep_date_text: keepDateText ? "true" : undefined })}`);

/**
 * Runs a change: on success every Workhub query is refreshed, on failure the server's message is shown. Returns the result, or
 * undefined when it failed (`onError` sees the error first and may say it handled it by returning true).
 */
export function useAct(scope: "all" | "task" = "all") {
  const qc = useQueryClient();
  return useCallback(
    async <T,>(fn: () => Promise<T>, onError?: (e: unknown) => boolean | void): Promise<T | undefined> => {
      const refresh = (touched: string[] | "all") => {
        const th = liveThrottle(qc);
        th.mark("ws:work");
        if (scope === "all") th.mark("ws:structure");
        // "task": lệnh trên một việc. Chỉ tải lại nhóm việc (và danh sách có số việc), chi tiết của việc khác chỉ bị đánh dấu cũ.
        return refreshWs(qc, scope === "task" ? { tasks: touched } : { structure: true, tasks: "all" });
      };
      try {
        const r = await fn();
        const touched = scope === "task" ? writeTaskResult(qc, r) : [];
        await refresh(touched.length ? touched : "all");
        return r;
      } catch (e) {
        if (!onError?.(e)) notify.error(errorMessage(e));
        void refresh("all");
        return undefined;
      }
    },
    [qc, scope],
  );
}

export const post = <T,>(path: string, body?: unknown) => api<T>("POST", path, body ?? {});
/** A write that must not run twice (making tasks from a template): the same `key` returns the first answer. */
export const postOnce = <T,>(path: string, body: unknown, key: string) => api<T>("POST", path, body, { "idempotency-key": key });

/** The templates the person may use: their own and the shared ones of the tree (design 2.7). */
export const useTemplates = (enabled = true) => useQuery({ queryKey: [WS, "templates"], enabled, staleTime: 30_000, queryFn: async () => (await api<{ items: TemplateBrief[] }>("GET", "/workspace/templates")).items });
/** One template with its sample tasks (the editor and the preview before applying). */
export const useTemplate = (id: string | null) => useQuery({ queryKey: [WS, "template", id], enabled: !!id, queryFn: () => api<TemplateDetail>("GET", `/workspace/templates/${id}`) });
export const put = <T,>(path: string, body?: unknown) => api<T>("PUT", path, body ?? {});
export const patch = <T,>(path: string, body?: unknown) => api<T>("PATCH", path, body ?? {});
export const del = <T,>(path: string) => api<T>("DELETE", path);

export const taskPath = (id: string, tail = "") => `/workspace/tasks/${id}${tail}`;

/** The tags the person may use (shared of the tree and their own), each with its path and parent: the side bar builds the tree from them. */
export const useTags = (q = "", enabled = true) => useQuery({ queryKey: [WS, "tags", "tree", q], enabled, staleTime: 15_000, queryFn: async () => (await api<{ items: TagNode[] }>("GET", `/workspace/tags${qs({ q: q.trim() })}`)).items });

/** The saved views of the person: the ones of the whole Workhub (smart lists in the side bar) and, with `listId`, the ones of that list. */
export const useSavedViews = (listId?: string | null, enabled = true) =>
  useQuery({ queryKey: [WS, "views", listId ?? "all"], enabled, staleTime: 15_000, queryFn: async () => (await api<{ items: SavedView[] }>("GET", `/workspace/views${qs({ list_id: listId ?? undefined })}`)).items });

/** How many tasks a filter lets through (the preview before it is applied). `adv` null counts nothing special: every task in the scope. */
export const useFilterCount = (adv: FilterNode | undefined, p: { listId?: string; status?: string }, enabled = true) =>
  useQuery({ queryKey: [WS, "filter-count", adv ?? null, p.listId ?? null, p.status ?? "open"], enabled, staleTime: 10_000, queryFn: () => api<{ count: number }>("GET", `/workspace/filters/count${qs({ adv, list_id: p.listId, status: p.status ?? "open" })}`).then((r) => r.count) });

/** A filter written as a typed expression (names, not ids). */
export const useFilterExpr = (filter: FilterNode | undefined, enabled = true) =>
  useQuery({ queryKey: [WS, "filter-expr", filter ?? null], enabled: enabled && !!filter, staleTime: 60_000, queryFn: () => api<{ expr: string }>("GET", `/workspace/filters/format${qs({ filter })}`).then((r) => r.expr) });

export interface ParseOut { ok: boolean; filter?: FilterNode; conditions?: number; error?: { message: string; pos: number | null; len: number | null } }
export const parseExpr = (expr: string) => api<ParseOut>("GET", `/workspace/filters/parse${qs({ expr })}`);

/** Many tasks one change (`workspace.task.bulk_update`): each task follows its own rules and the answer says which worked. */
export const bulkUpdate = (body: Record<string, unknown>) => post<BulkResult>("/workspace/tasks/bulk-update", body);

/** The foot of the Bảng: `workspace.task.totals` over the same tasks the list returns (same filters, same rights). */
export const useTaskTotals = (fields: string[], p: { listId: string; status: string; text: string; priority: string; adv?: FilterNode }) => {
  const filter = quickFilter(p.text, p.priority);
  return useQuery({
    queryKey: [WS, "totals", p.listId, p.status, filter ?? null, p.adv ?? null, fields.join(",")],
    enabled: fields.length > 0,
    placeholderData: (prev) => prev,
    queryFn: () => api<{ count: number; values: { field: string; agg: string; value: number | null }[] }>("GET", `/workspace/tasks/totals${qs({ list_id: p.listId, status: p.status, filter, adv: p.adv, columns: fields.map((field) => ({ field, agg: "sum" })) })}`),
  });
};
