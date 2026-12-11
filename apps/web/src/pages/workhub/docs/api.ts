import { useQuery } from "@tanstack/react-query";
import { api, qs } from "@/lib/api";
import { WS } from "../api";
import { isFiltered, listParams, type DocDetail, type DocFilters, type DocItem, type DocView } from "./model";

/** The documents of one list: the list with its filters, or (a word typed) the search of the list. Both refresh with every other Workhub query. */
export function useListDocs(listId: string, f: DocFilters, q: string) {
  const word = q.trim();
  return useQuery({
    queryKey: [WS, "docs", listId, word ? { q: word } : f],
    placeholderData: (prev) => prev,
    // The text of a new file is taken out by the worker a little later and no signal says so: while one is pending, ask again.
    refetchInterval: (q) => (q.state.data?.items.some((d) => d.text?.status === "pending") ? 4000 : false),
    queryFn: async () => {
      if (word) return { items: (await api<{ items: DocItem[] }>("GET", `/workspace/docs/search${qs({ q: word, list_id: listId, limit: 50 })}`)).items, total: null as number | null };
      const r = await api<{ items: DocItem[]; total: number }>("GET", `/workspace/docs${qs(listParams(listId, f))}`);
      return { items: r.items, total: r.total };
    },
  });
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
