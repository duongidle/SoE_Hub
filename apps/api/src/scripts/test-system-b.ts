import { closeEnv, has, log, openEnv, arg } from "./test-system-b/common";
import { seedLibrary } from "./test-system-b/library";
import { seedActivity } from "./test-system-b/activity";
import { seedOps } from "./test-system-b/ops";
import { seedOnboarding } from "./test-system-b/onboarding";

/**
 * Hệ thống test, phần B (design/du-lieu-he-thong-test.md mục 4-7): onboarding đã xong, form và datahub vận hành, Knowledge, AI Hub, thông báo.
 * Chạy sau phần A (test-system:seed --reset). Cả hai phần: pnpm --filter @soe/api test-system:all.
 *   --only a,b,c   chỉ chạy một số bước: onboarding, ops, library, activity
 */
const only = (arg("only") ?? "onboarding,ops,library,activity").split(",");
const e = await openEnv();
try {
  if (only.includes("onboarding")) await seedOnboarding(e);
  if (only.includes("ops")) await seedOps(e);
  if (only.includes("library")) await seedLibrary(e);
  if (only.includes("activity")) await seedActivity(e);
  log("HOÀN TẤT phần B (" + only.join(", ") + ").");
} finally {
  await closeEnv(e);
}
void has;
