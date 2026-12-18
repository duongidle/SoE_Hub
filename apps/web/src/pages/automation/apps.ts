import type { NodeType } from "@soe/shared";
import type { Catalog } from "./api";

/** What the step picker offers: step kinds and registry operations, grouped in apps (module13 13J-D). Pure, so the grouping is tested. */
export interface AppItem {
  /** The step kind to create (an operation is the kind `operation.call` with `operation` filled in). */
  type: NodeType;
  operation?: string;
  label: string;
  description: string;
  /** The group of the step kind (its icon and colour); an operation takes its app's. */
  group: string;
  app: string;
  appLabel: string;
}
export interface AppGroup {
  key: string;
  label: string;
  items: AppItem[];
}
export const fold = (s: string): string => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
const ORDER = ["data", "google_sheet", "deal", "workhub", "form", "notify", "external", "code"];
/** The first sentence of a description. */
const first = (s: string): string => s.split(/(?<=[.!?])\s/)[0] ?? s;

/**
 * The apps of the picker: every group of step kinds (but the triggers, "Điều kiện và lặp" which is the `logic` set and "Thao tác khác", which no longer exists) plus every
 * menu of the registry operations; an operation sits in the app of its menu, with the step kinds of that app, and is left out when a step kind of the same app has its name.
 * An app with nothing in it is not listed. `logic` (condition, loop, delay...) comes apart from the apps.
 */
export function appsOf(cat: Catalog | undefined, exclude?: NodeType): { apps: AppGroup[]; logic: AppGroup | null } {
  const byKey = new Map<string, AppGroup>();
  const labelOfGroup = (k: string) => cat?.groups.find((g) => g.key === k)?.label ?? k;
  const get = (key: string, label: string): AppGroup => {
    let g = byKey.get(key);
    if (!g) byKey.set(key, (g = { key, label, items: [] }));
    return g;
  };
  for (const n of cat?.nodes ?? []) {
    if (n.group === "trigger" || n.group === "operation" || n.type === exclude) continue;
    // A step that belongs to an app (the Google Sheet steps) sits in that app; the others in their group.
    const own = n.app && n.app !== "other" ? n.app : null;
    const key = own ?? n.group;
    const label = own ? n.app_label ?? own : labelOfGroup(n.group);
    get(key, label).items.push({ type: n.type, label: n.label, description: first(n.description), group: n.group, app: key, appLabel: label });
  }
  for (const o of cat?.operations ?? []) {
    const g = get(o.app, byKey.get(o.app)?.label ?? o.app_label);
    if (g.items.some((i) => !i.operation && fold(i.label) === fold(o.label))) continue;
    if (g.items.some((i) => i.operation === o.name)) continue;
    g.items.push({ type: "operation.call" as NodeType, operation: o.name, label: o.label, description: first(o.summary), group: o.app, app: o.app, appLabel: g.label });
  }
  const all = [...byKey.values()].filter((g) => g.items.length > 0);
  const logic = all.find((g) => g.key === "logic") ?? null;
  const rank = (k: string) => (ORDER.includes(k) ? ORDER.indexOf(k) : 100);
  const apps = all.filter((g) => g.key !== "logic").sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label, "vi"));
  return { apps, logic };
}

/** A search across every app: a flat list, the step kinds of an app before its operations. */
export function searchApps(groups: AppGroup[], q: string): AppItem[] {
  const needle = fold(q.trim());
  if (!needle) return [];
  return groups.flatMap((g) => g.items).filter((i) => fold(`${i.label} ${i.description} ${i.appLabel}`).includes(needle));
}

/**
 * The apps of the trigger picker (design module13 16.1): every trigger sits in the app the server says; the apps come in the server's order, a trigger of an app the list does not
 * know goes to "Khác" so none is lost. An app with nothing in it is not listed.
 */
export function triggerAppsOf(cat: Catalog | undefined, exclude?: NodeType): AppGroup[] {
  const known = new Map((cat?.apps ?? []).map((a, i) => [a.key, { label: a.label, at: i }] as const));
  const byKey = new Map<string, AppGroup>();
  for (const n of cat?.nodes ?? []) {
    if (n.group !== "trigger" || n.type === exclude) continue;
    const key = n.app && known.has(n.app) ? n.app : "other";
    let g = byKey.get(key);
    if (!g) byKey.set(key, (g = { key, label: known.get(key)?.label ?? n.app_label ?? "Khác", items: [] }));
    g.items.push({ type: n.type, label: n.label, description: first(n.description), group: "trigger", app: key, appLabel: g.label });
  }
  const at = (k: string) => known.get(k)?.at ?? 100;
  return [...byKey.values()].sort((a, b) => at(a.key) - at(b.key));
}
