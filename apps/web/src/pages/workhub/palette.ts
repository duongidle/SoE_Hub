import { api, qs } from "@/lib/api";
import type { PaletteSource } from "@/components/command-palette";
import { searchItems, type SearchResult } from "./palette-model";

/** The Workhub source of Ctrl+K: one `workspace.search` call. */
export const workhubSource: PaletteSource = {
  id: "workhub",
  title: "Workhub",
  order: 30,
  search: async (q, signal) => {
    const r = await api<SearchResult>("GET", `/workspace/search${qs({ q, limit: 5 })}`);
    return signal.aborted ? [] : searchItems(r);
  },
};
