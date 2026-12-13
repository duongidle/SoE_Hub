import { api, qs } from "@/lib/api";
import { CHIPS, chipOfKind } from "./filters";
import type { PaletteItem, PaletteSource } from "./registry";

interface SearchAnswer {
  q: string;
  recent: boolean;
  too_short: boolean;
  groups: { kind: string; label: string; items: { kind: string; id: string; title: string; subtitle: string | null; path: string }[] }[];
}

/** The answer of `home.search` as rows (each group keeps the label the server gave it). A task is keyed "task:<id>" so the same task from the Workhub source shows once. */
export function searchRows(a: SearchAnswer): PaletteItem[] {
  return a.groups.flatMap((g) => g.items.map((i): PaletteItem => ({
    id: `${i.kind}:${i.id}`,
    label: i.title,
    detail: i.subtitle ?? undefined,
    href: i.path,
    group: g.label,
    kind: i.kind === "recent" ? undefined : i.kind,
    chip: chipOfKind(i.kind),
    dedupe: i.kind === "task" ? `task:${i.id}` : undefined,
  })));
}

/** Tìm nhanh across the modules (V1-G): one `home.search` call; the server checks what the person may see. Two letters at least. */
export const homeSource: PaletteSource = {
  id: "home",
  title: "Tìm nhanh",
  order: 10,
  search: async (q, signal, chip) => {
    if (q.length < 2) return [];
    const kinds = CHIPS.find((c) => c.id === chip)?.kinds ?? [];
    const a = await api<SearchAnswer>("GET", `/search${qs({ q, kinds: kinds.join(","), limit: kinds.length ? 10 : 5 })}`);
    return signal.aborted ? [] : searchRows(a);
  },
};

/** "Mở gần đây": the five items the server remembers (empty text). */
export async function fetchRecent(): Promise<PaletteItem[]> {
  const a = await api<SearchAnswer>("GET", "/search");
  return searchRows(a).map((r) => ({ ...r, group: "Gần đây" }));
}
