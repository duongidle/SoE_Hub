import type { AutomationKind } from "@soe/shared";
import { api } from "@/lib/api";
import type { AutoDetail } from "./api";

/** Saves the JSON `soe-automation/1` of an automation as a file (the draft; no key, no Connection). */
export async function downloadExport(id: string, name: string): Promise<void> {
  const doc = await api<unknown>("GET", `/automations/${id}/export`);
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, "_").slice(0, 80) || "automation"}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Reads a file of JSON and makes a new draft from it. */
export async function importFile(file: File, kind: AutomationKind, treeManagerId?: string): Promise<AutoDetail> {
  const text = await file.text();
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error("Tệp không phải JSON.");
  }
  return api<AutoDetail>("POST", "/automations/import", { kind, document, ...(treeManagerId ? { tree_manager_id: treeManagerId } : {}) });
}
