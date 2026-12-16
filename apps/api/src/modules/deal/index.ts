import { registerSettings } from "../system/settings-catalog";
import { DEAL_SETTINGS } from "./tree-templates";
import "./notify";

registerSettings(DEAL_SETTINGS.defaultTemplates);

export { addIndexMonths } from "./index-months";
export { BUILTIN_DEFAULT_SET } from "./default-templates";
export { DEAL_SETTINGS, startDealDefaultsLoop, ensureAllTrees, ensureMissingTables, ensureNextTaskForAllTrees, dealDefaultsBeat, ensureExternalIdForAllTrees, ensureExpectedRevenueRoleForAllTrees, ensureComRulesForAllTrees, ensureComRulesForTree, ensureTreeTemplates, NEXT_TASK_VIEW } from "./tree-templates";
export { paymentOperations } from "./payments";
export { dealUpsertOperations } from "./upsert";
export { dealEvents } from "./events";
export { periodOperations } from "./period";
export { forecastOperations, snapshotAllTrees, snapshotTree, quarterOf } from "./forecast";
export { cycleOperations } from "./cycle";
export { dealDashboardOperations } from "./dashboard-ref";
export { policyDiffOperations } from "./policy-diff";
export { ensureDealDashboard, ensureDealDashboardForTree, patchForecastMatchForAllTrees, DEAL_DASHBOARD_NAME, DEAL_DASHBOARD_CHARTS, DEAL_DASHBOARD_METRICS } from "./default-dashboard";
export { dueRuleOperations, runDueRules, runMorningDigest, rulesOf, DEFAULT_RULES } from "./due";
