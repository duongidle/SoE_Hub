import { useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, qs } from "@/lib/api";
import { WS } from "../api";
import { isFiltered, listParams, type DocDetail, type DocFilters, type DocItem, type DocView } from "./model";

interface DocPage { items: DocItem[]; total: number | null; next: string | null }

/** The documents of one list: the list with its filters, page by page (keyset cursor), or (a word typed) the search of the list. Both refresh with every other Workhub query. */
export function useListDocs(listId: string, f: DocFilters, q: string) {
  const word = q.trim();
  const r = useInfiniteQuery<DocPage, Error, InfiniteData<DocPage>, unknown[], string | undefined>({
    queryKey: [WS, "docs", listId, word ? { q: word } : f],
    placeholderData: (prev) => prev,
    initialPageParam: undefined as string | undefined,
    // The text of a new file is taken out by the worker a little later and no signal says so: while one is pending, ask again.
    refetchInterval: (q) => (q.state.data?.pages.some((p) => p.items.some((d) => d.text?.status === "pending")) ? 4000 : false),
    queryFn: async ({ pageParam }): Promise<DocPage> => {
      if (word) return { items: (await api<{ items: DocItem[] }>("GET", `/workspace/docs/search${qs({ q: word, list_id: listId, limit: 50 })}`)).items, total: null, next: null };
      const p = await api<{ items: DocItem[]; total: number; nextCursor: string | null }>("GET", `/workspace/docs${qs({ ...listParams(listId, f), cursor: pageParam })}`);
      return { items: p.items, total: p.total, next: p.nextCursor };
    },
    getNextPageParam: (p) => p.next ?? undefined,
  });
  const items = useMemo(() => r.data?.pages.flatMap((p) => p.items) ?? [], [r.data]);
  return { ...r, items, total: r.data?.pages[0]?.total ?? null };
}

export const useDoc = (id: string | null) => useQuery({ queryKey: [WS, "doc", id], enabled: !!id, refetchInterval: (q) => (q.state.data?.text?.status === "pending" ? 4000 : false), queryFn: () => api<DocDetail>("GET", `/workspace/docs/${id}`) });

/** What a person may see of one version without a right to download. A text still being taken out asks again every few seconds. */
export const useDocView = (id: string | null, versionNo: number | null) =>
  useQuery({
    queryKey: [WS, "doc-view", id, versionNo],
    enabled: !!id,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: (q) => (q.state.data?.mode === "text" && q.state.data.text_status === "pending" ? 3000 : false),
    queryFn: () => api<DocView>("GET", `/workspace/docs/${id}/view${qs({ version_no: versionNo ?? undefined })}`),
  });

export const docDownloadUrl = (id: string, versionNo?: number) => api<{ url: string; filename: string; version: number }>("GET", `/workspace/docs/${id}/download-url${qs({ version_no: versionNo })}`);

export { isFiltered };
