-- 10G (Module 10, Opus câu 23): trạng thái xong của việc onboarding nằm ở việc Workhub (ws_tasks); bỏ cột tick cũ.
ALTER TABLE "onb_occurrences" DROP COLUMN "done_at", DROP COLUMN "done_by";
