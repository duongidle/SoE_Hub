-- 10G2 (Module 10, Opus câu 30): hàm quyền xem đẩy bộ lọc vào từng nhánh nên mỗi nhánh cần index thường theo người giao, người nhận, người duyệt.
CREATE INDEX "ws_tasks_assigner_idx" ON "ws_tasks" USING btree ("assigner_id") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_tasks_assignee_idx" ON "ws_tasks" USING btree ("assignee_id") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ws_tasks_approver_idx" ON "ws_tasks" USING btree ("current_approver_id") WHERE "deleted_at" IS NULL AND "current_approver_id" IS NOT NULL;--> statement-breakpoint
-- Trang Nhân viên của tôi đếm việc đã đóng trong N ngày gần nhất: chỉ đọc đoạn thời gian đó, không đọc cả lịch sử.
CREATE INDEX "ws_tasks_closed_recent_idx" ON "ws_tasks" USING btree ((coalesce("completed_at", "updated_at"))) WHERE "deleted_at" IS NULL AND "status" IN ('done', 'wont_do', 'cancelled');--> statement-breakpoint
-- Tìm theo tên dùng `soe_unaccent(lower(name)) LIKE` (bộ lọc `contains`), nên index trigram phải trên chính biểu thức đó; index cũ trên `name` trơn không bao giờ được dùng.
DROP INDEX IF EXISTS "ws_tasks_name_trgm_idx";--> statement-breakpoint
CREATE INDEX "ws_tasks_name_search_idx" ON "ws_tasks" USING gin (soe_unaccent(lower("name")) gin_trgm_ops) WHERE "deleted_at" IS NULL;
