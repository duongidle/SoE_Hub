import { and, isNotNull, lt } from "drizzle-orm";
import { files, registerTrashTable } from "@soe/db";
import { systemScope } from "../auth/access";
import type { Config } from "../config";
import { EventRegistry } from "../core/events";
import { Registry } from "../core/registry";
import type { StorageDriver } from "../storage/types";
import { authEvents } from "./auth/events";
import { metricOperations, metricsEvents } from "./metrics";
import { datahubEvents, datahubOperations, exportOperations, importOperations, jobOperations } from "./datahub";
import { attachmentOperations } from "./datahub/attachment-ops";
// Registers the Admin setting `deal.default_templates` in the API process too (the settings page and `system.setting.set` read the catalog here).
import "./deal";
import { dueRuleOperations, cycleOperations, dealDashboardOperations, policyDiffOperations, forecastOperations, paymentOperations, periodOperations, dealUpsertOperations, dealEvents } from "./deal";
import { authOperations } from "./auth/operations";
import { tokenOperations } from "./auth/tokens";
import { formOperations } from "./form";
import { gameOperations } from "./game";
import { onboardingEvents, onboardingOperations } from "./onboarding";
import { knowledgeOperations } from "./knowledge/ops";
import { aihubOperations } from "./aihub/ops";
import { setOperations } from "./aihub/sets";
import { feedbackOperations } from "./feedback";
import { automationConnectionOperations, automationSheetOperations, automationEvents, automationOperations, automationRunOperations, automationWebhookOperations } from "./automation";
import { workspaceCommentOperations, workspaceDueOperations, workspaceEvents, workspaceFieldOperations, inboxPrefsOperations, workspaceFlowOperations, workspaceListOperations, workspaceOperations, workspaceTemplateOperations, workspaceVersionOperations, workspaceViewOperations, workspaceFilterOperations, workspacePersonalOperations, workspaceWorkloadOperations, workspaceHealthOperations, workspaceDepartedOperations, workspaceMetricSourceOperations, workspaceDocOperations, workspaceGoogleOperations, registerWorkspaceTrash } from "./workspace";
import { publishOperations } from "./publish/ops";
import { guestEvents, guestOperations } from "./guest";
import { announcementOperations, notificationEvents, notificationOperations, pushOperations, reminderOperations } from "./notification";
import { orgOperations } from "./org/operations";
import { homeOperations } from "./home";
import { registerDatahubTrash } from "./datahub/trash";
import { systemEvents } from "./system/events";
import { avatarOperations } from "./system/avatar";
import { fileOperations } from "./system/files";
import { systemOperations } from "./system/system";
import { transferEvents, transferOperations } from "./transfer";

export interface ModuleDeps {
  config: Config;
  storage: StorageDriver;
}

/** Every module registers its commands/queries and events here. */
export function buildRegistry(deps: ModuleDeps): { registry: Registry; events: EventRegistry } {
  const events = new EventRegistry().register(...systemEvents, ...authEvents, ...notificationEvents, ...guestEvents, ...transferEvents, ...datahubEvents, ...metricsEvents, ...onboardingEvents, ...workspaceEvents, ...automationEvents, ...dealEvents);
  const registry = new Registry().register(
    ...systemOperations,
    ...fileOperations(deps.config, deps.storage),
    ...avatarOperations(deps.config, deps.storage),
    ...authOperations(deps.config),
    ...tokenOperations(),
    ...orgOperations,
    ...notificationOperations,
    ...pushOperations,
    ...reminderOperations,
    ...announcementOperations,
    ...formOperations(deps.config, deps.storage),
    ...gameOperations(deps.config, deps.storage),
    ...onboardingOperations,
    ...publishOperations(deps.config, deps.storage),
    ...knowledgeOperations(deps.config, deps.storage),
    ...aihubOperations,
    ...setOperations(),
    ...feedbackOperations(deps.config, deps.storage),
    ...automationOperations(() => registry, deps.config),
    ...automationConnectionOperations(deps.config),
    ...automationSheetOperations(deps.config),
    ...automationWebhookOperations(deps.config),
    ...automationRunOperations(() => registry),
    ...workspaceOperations,
    ...workspaceListOperations,
    ...workspaceCommentOperations(deps.config, deps.storage),
    ...workspaceVersionOperations,
    ...workspaceDueOperations,
    ...workspaceFieldOperations,
    ...workspaceTemplateOperations,
    ...workspaceViewOperations,
    ...workspaceFilterOperations,
    ...inboxPrefsOperations,
    ...workspacePersonalOperations,
    ...workspaceWorkloadOperations,
    ...workspaceHealthOperations,
    ...workspaceMetricSourceOperations,
    ...workspaceDepartedOperations,
    ...workspaceFlowOperations(deps.config, deps.storage),
    ...workspaceDocOperations(deps.config, deps.storage),
    ...workspaceGoogleOperations(deps.config),
    ...guestOperations,
    ...transferOperations,
    ...datahubOperations,
    ...attachmentOperations(deps.config, deps.storage),
    ...jobOperations(deps.config, deps.storage),
    ...exportOperations,
    ...importOperations(deps.config, deps.storage),
    ...metricOperations,
    ...paymentOperations,
    ...dealUpsertOperations,
    ...periodOperations,
    ...dueRuleOperations,
    ...forecastOperations,
    ...cycleOperations,
    ...dealDashboardOperations,
    ...policyDiffOperations,
    ...homeOperations,
  );
  return { registry, events };
}

/** Tables that have a trash. Used by the purge job. Deals (Stage 4) will register with `neverHardDelete: true`. */
export function registerTrashTables(deps: ModuleDeps): void {
  registerDatahubTrash();
  registerWorkspaceTrash();
  registerTrashTable({ name: "forms" });
  registerTrashTable({
    name: "files",
    beforePurge: async (ex, cutoff) => {
      const doomed = await ex.select({ key: files.storageKey }).from(files).where(and(systemScope(), isNotNull(files.deletedAt), lt(files.deletedAt, cutoff)));
      for (const f of doomed) await deps.storage.delete(f.key);
    },
  });
}
