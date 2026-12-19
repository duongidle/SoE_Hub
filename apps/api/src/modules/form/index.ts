import { registerOwnedTable } from "../../auth/query-guard";
import { registerSettings } from "../system/settings-catalog";
import type { Config } from "../../config";
import type { StorageDriver } from "../../storage/types";
import { fillOperations } from "./fill";
import { formManageOperations } from "./ops";
import { gradeOperations } from "./grade";
import { formIoOperations } from "./io";
import { formTableLaterOperations } from "./table-later";
import { formShareOperations } from "./share";
import { formEditorOperations } from "./editors";
import { formWatchOperations } from "./watch";
import { formSourceOperations } from "./source-ops";
import { formExternalOperations } from "./external-ops";
import "./transfer";

export { fillToken, resetSpamState, SPAM } from "./fill";
export { checkPublish, columnNameFor } from "./ops";
export { formResponseWatchSubscriber, runResponseWatchFlush } from "./watch";

/** Module 7 (Stage 7A1): forms, versions, fill drafts, submissions, the public endpoints. */
export function formOperations(cfg: Config, storage: StorageDriver) {
  return [...formManageOperations, ...fillOperations(cfg, storage), ...gradeOperations, ...formIoOperations, ...formTableLaterOperations, ...formShareOperations, ...formEditorOperations, ...formWatchOperations, ...formSourceOperations, ...formExternalOperations(cfg)];
}
void registerSettings;

for (const t of ["forms", "form_versions", "form_drafts", "form_responses", "form_uploads", "form_scores", "form_editors", "form_response_watches", "form_source_credentials"]) registerOwnedTable(t);
