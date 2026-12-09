# Module 10: quyết định khi code

Quyết định nhỏ Sonnet tự chọn khi code Stage 10 (không đổi thiết kế). Chỗ cần Opus quyết ghi ở mục "Câu hỏi cho Opus".

## 10A1 (09/12/2026)

- **Quyền mới** `workspace:task:read`, `workspace:task:write` trong `OWN_WORK` (Manager, Leader, User). Admin và Guest không có, nên bị từ chối ở cổng lệnh (`forbidden`); hàm quyền xem còn tự trả rỗng cho ai không có vai Manager, Leader, User. Quyền cho list (tạo list, thư mục...) thêm ở 10A2.
- **Mã trạng thái:** `todo`, `doing`, `review` (Chờ duyệt, từ 10B), `done`, `wont_do`, `cancelled`. Việc mở = ba mã đầu. Ưu tiên `high|medium|low`.
- **Hàm quyền xem:** `taskVisibleSql(viewer, { ids? })` ở `workspace/visibility.ts`, UNION các nhánh: chủ việc riêng tư; người giao, người nhận, người duyệt hiện tại, người theo dõi (việc công); Quản lý list; thành viên/người theo dõi list khi công tắc bật (không có dòng ở `ws_list_permissions` = bật); người nhận việc con thấy việc cha; Leader/Manager qua hai nhánh riêng cho người giao và người nhận. Người có vai Admin cộng thêm vai khác không được mở rộng nhờ Admin (`viewerOf` tính cây/đội bằng vai Manager/Leader riêng).
- **Lệnh một việc** kiểm quyền bằng `taskVisibleSql({ ids })` (mỗi nhánh thành tra cứu điểm), không chạy cả UNION: lệnh ghi phải dưới 20 ms ở 500.000 việc.
- **Quyền sửa:** `full` = người giao | Quản lý list | Manager cây (người giao hoặc nhận thuộc cây) | Leader (đội) khi việc chưa có list hoặc mình quản lý list; người tự giao (giao = nhận) cũng sửa mọi trường. Người nhận chỉ sửa ưu tiên, lịch làm, giờ ước lượng, và list/nhóm/ngày hạn khi còn trống. Huỷ: `full`. Tick xong: chỉ người nhận. Đổi Cần làm/Đang làm: người nhận hoặc `full`. Mở lại: `full` (Không làm: người nhận).
- **Tick việc cha còn việc con mở:** lỗi `conflict`, `details.reason = "open_children"`, `open_children = N`; gọi lại với `children: "complete"` (đóng hết) hoặc `"keep"`.
- **Hạn việc con** sau hạn việc cha: `validation_error` `reason = "due_after_parent"` (có `parent_due_date`); hạ hạn việc cha dưới hạn con: `due_before_child`.
- **Họp:** giờ bắt đầu bắt buộc (`plan_start`); hạn (`due_at`, `due_date`) tính từ `plan_end` hoặc `plan_start` + 120 phút (`MEETING_DEFAULT_MIN`, hằng số; giờ mặc định theo loại/list làm cùng Workload). Không đặt hạn riêng cho Họp.
- **Ngày giờ hạn** theo giờ Việt Nam (+07:00): `due_date` + `due_time` tuỳ chọn → `due_at`.
- **Việc con** sao chép `list_id`, `section_id`, dòng gắn của việc cha khi tạo; đổi list ở việc cha thì việc con đổi theo (cùng giao dịch, tính lại riêng tư); không đổi list riêng cho việc con.
- **Dòng gắn** (`row_table_id`, `row_id`) chưa có trong lệnh create/update (10D thêm lệnh kèm kiểm quyền xem dòng). Điều kiện riêng tư với dòng Deal đã nằm trong `PRIVATE_COND`, có test.
- **Idempotency-Key** do executor xử lý (như mọi lệnh).
- **Audit:** loại `ws_task` đăng ký riêng tư (chỉ tên trường); Mô tả/Kết quả chỉ ghi tên vùng và số phiên bản. `ws_content_versions` (phiên bản cũ 365 ngày) chưa làm: `ws_task_contents` giữ bản hiện hành và `version`; bảng phiên bản và so sánh làm cùng bước nội dung (10C1).
- **Sự kiện outbox/SSE** của việc chưa khai (10B thông báo, 10C1 cập nhật trực tiếp thêm).
- **Hiệu năng:** danh sách dùng `t.id IN (UNION)` nguyên; chưa đo ở 500.000 việc (đo ở 10G, Module 10 mục 12.2). Nếu trượt ngưỡng thì mới xét bảng quyền tính sẵn.

- **Opus 09/12: việc con theo riêng tư của việc cha.** Việc con có `parent_id` thì `is_private` bằng đúng của việc cha, không xét bốn điều kiện mục 4.0 riêng. `recomputePrivacy` tính việc không có cha bằng `PRIVATE_COND`, rồi đặt việc con theo cờ mới của cha trong cùng giao dịch (đổi riêng tư của cha kéo theo mọi việc con). Việc con của việc riêng tư vẫn chỉ giao cho chính chủ. Người giao việc cha thấy việc con qua danh sách việc con ở chi tiết việc cha; việc con tự giao của người khác chỉ hiện trong danh sách chung với Leader/Manager của người giao hoặc nhận (chưa có nhánh "người giao việc cha thấy mọi việc con").

## Câu hỏi cho Opus

1. (Đã quyết, phương án B, xem trên.)
2. **Bruno:** test `openapi.test.ts` "has a request for each OpenAPI path" đỏ cho 14 endpoint mới cho tới khi gom Bruno ở 10F, theo CLAUDE.md.
3. Có cần thêm nhánh quyền xem "người giao việc cha thấy mọi việc con công" không? Hiện chỉ thấy tên, người nhận, trạng thái ở chi tiết việc cha.
