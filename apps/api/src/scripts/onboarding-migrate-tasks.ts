import { sql } from "drizzle-orm";
import { createContainer } from "../bootstrap";
import { runOnboardingMaterialize } from "../modules/onboarding/workhub";

/**
 * Module 10 đợt 1 (10E): chuyển việc onboarding đang có sang việc Workhub. Chạy được nhiều lần (an toàn):
 *   pnpm --filter @soe/api onboarding:migrate-tasks
 * Mỗi lần xuất hiện của việc lộ trình (`onb_occurrences`) chưa có việc Workhub mà đã tick ở bảng cũ (hoặc nằm trong 7 ngày tới của lộ trình đang chạy)
 * thành một việc trong list "Onboarding – <tên>"; việc đã tick thành việc Xong với giờ tick cũ. Không xoá cột cũ `done_at`, `done_by`: dừng ghi, chỉ đọc khi chưa có việc.
 * In số trước và sau để đối chiếu. Job `onboarding-tasks` của worker làm đúng việc này mỗi 10 phút, nên chạy tay chỉ để thấy số.
 */
async function main(): Promise<void> {
  const c = createContainer({}, "onboarding-migrate-tasks");
  const db = c.db.db;
  const count = async () => {
    const [r] = (await db.execute(sql`/*scope:system*/ SELECT count(*)::int AS occurrences, count(task_id)::int AS with_task, count(*) FILTER (WHERE task_id IS NULL AND done_at IS NOT NULL)::int AS legacy_done,
      count(*) FILTER (WHERE done_at IS NOT NULL)::int AS done_old_column FROM onb_occurrences`)).rows as Record<string, number>[];
    const [t] = (await db.execute(sql`/*scope:system*/ SELECT count(*)::int AS tasks, count(*) FILTER (WHERE status = 'done')::int AS done FROM ws_tasks WHERE source_module = 'onboarding' AND deleted_at IS NULL`)).rows as Record<string, number>[];
    return { ...r, ws_tasks_onboarding: t!.tasks, ws_tasks_onboarding_done: t!.done };
  };
  try {
    console.log("trước:", JSON.stringify(await count()));
    let total = 0;
    for (let i = 0; i < 200; i++) {
      const n = await runOnboardingMaterialize(db);
      total += n;
      if (n === 0) break;
    }
    console.log(`đã tạo ${total} việc`);
    console.log("sau:", JSON.stringify(await count()));
  } finally {
    await c.db.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
