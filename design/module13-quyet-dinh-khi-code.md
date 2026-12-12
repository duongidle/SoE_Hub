# Module 13: quyết định khi code

## 13A-1 (12/12/2026)

Tự quyết (chi tiết, không đổi quy định đã chốt). Chỗ nào Opus cần xem lại ghi **[xem lại]**.

- **DB test đặt tên được:** `TEST_DB_NAME` (mặc định `soe_hub_test`) ở `test/global-setup.ts`; `test-system-reset.ts` từ chối mọi tên bắt đầu `soe_hub_test`. Role app test `soe_app_test` vẫn dùng chung giữa hai DB (role toàn cụm, cùng mật khẩu, không hại).
- **Migration `0066_automation`** sinh bằng `drizzle-kit generate`; `when` sửa tay thành 1798409200000 (lớn hơn 0065). **Khi gộp về `dev` đổi số nếu trùng.** Thêm cột `run_id` vào `audit_log` (nullable).
- **Actor:** `chainDepth` và `runId` là **tuỳ chọn** (`optional`, đọc `?? 0` / `?? null`), không `default`: hơn 30 chỗ dựng actor bằng literal (worker, test, script) không phải sửa. Hậu quả: nơi nào cần mang độ sâu thì dùng `toActorRef(actor)`; đã thay 13 chỗ tự liệt kê `{ userId, via, connectionId, automationId }` bằng `toActorRef` (workspace, auth, org, feedback, system, onboarding) để sự kiện outbox do một bước automation gây ra mang độ sâu. Chỗ còn tự liệt kê: `system/file-docs.ts` (đã thêm hai trường).
- **Quyền:** thêm `automation:automation:use` vào `MEMBER` (mọi vai trừ Guest). Chủ cây = người có vai Manager và `managerId === userId` (cùng cách `computeScope` xác định Manager gốc). **Admin không thấy automation cá nhân của người khác** (đúng "Personal: chỉ chủ"). Không có quyền người dùng "xem" tách "sửa": ai thấy là sửa được.
- **Not found thay cho forbidden** khi người ngoài hỏi automation không phải của mình (không lộ sự tồn tại), giống `feedback`.
- **Trạng thái sau phát hành [xem lại]:** lần phát hành đầu chuyển `draft` → `active` (Phát hành = chạy). Đang `paused` mà phát hành tiếp thì vẫn `paused`. Bật cần đã có phiên bản.
- **Lưu nháp lỏng, kiểm chặt khi phát hành:** `automation.draft.save` chỉ kiểm cấu trúc (loại node có trong danh mục, mã node, ≤ 60 node, mã trùng) để lưu được lúc bước còn dở; cấu hình đầy đủ ở `publish_check`. Etag nháp là một UUID v7 mới sau mỗi lần lưu, so trong chính câu UPDATE (không race).
- **`publish` nhận `etag`** (mã nháp người dùng vừa kiểm): nháp đổi giữa chừng thì `conflict`, không phát hành nhầm bản chưa kiểm.
- **Thông báo `automation.changed_by_admin` là `mandatory`** (chủ cây không tắt được: đây là bù cho ngoại lệ Admin sửa). Khoá chống trùng: lưu nháp một lần mỗi giờ mỗi Admin mỗi automation; phát hành, bật/tắt, đổi thông tin, xoá, tạo, nhân bản mỗi lần một thông báo. Admin trùng người với chủ cây thì không báo.
- **Menu AI mới `automation` [xem lại]:** cần một menu cho luật `^automation\.` ở `RULES`; thêm vào `AI_MENUS`/`MENU_LABELS` nhưng **không** vào `DEFAULT_CONNECTION_MENUS` (kết nối mới không có sẵn). Web (`CONNECTION_MENUS` ở `account.tsx`) chưa thêm: việc của 13C. Lệnh `aiAllowed: false`: `delete`, `publish`, `set_status`. Đọc, tạo, sửa nháp, nhân bản, xuất, nhập cho AI (nhập chỉ tạo nháp).
- **`isOperationAllowedForAutomation`** cấm cả nhóm cấm AI mà Admin có thể bật cho AI (`org`, `guest_grant`, `transfer`, `settings`, `audit_log`): bật nhóm cho AI không mở cho automation. Cấm cả `automation.*` (automation không sửa automation, tránh đệ quy).
- **`operation.call` ở `publish_check`:** chỉ kiểm thao tác có thật và được phép; **không** kiểm `input` theo zod của thao tác (ô có thể là biến `{id.path}` nên sai kiểu so với schema). Executor kiểm input lúc chạy (13A-2).
- **Công thức:** viết `[<id node>.<đường dẫn>]` (dùng mã node, không dùng tên hiển thị, nên đổi tên node không vỡ). Lưu thành `{r1}`... cùng bảng `refs` (khoá công thức Datahub chỉ cho `[a-z0-9_]`, không chứa dấu chấm). Bộ lưu trong flow là **nguồn có mã node**; biên dịch lúc chạy/kiểm (rẻ, 13A-2 có thể đệm theo chuỗi). Không có tham chiếu cột ngoài (`range` báo `#REF!`).
- **Điều kiện kiểu bộ lọc:** `rules` (`left`/`right` là văn bản có biến) với 13 toán tử; so số khi cả hai là số, so chữ không phân biệt hoa thường; công thức lỗi trả lỗi, không coi là "sai".
- **Danh sách `automation.automation.list`** không phân trang keyset (mỗi người ≤ 20 cá nhân + cây): `limit` mặc định 200, `next_cursor` luôn null.
- **`automation.node_catalog.list`:** trả JSON Schema của cấu hình từng node (`z.toJSONSchema`), `operations` (tên, tóm tắt, loại) đã lọc bằng `isOperationAllowedForAutomation`; `operation=<tên>` trả thêm schema vào/ra; `output_for={type, config}` trả trường đầu ra theo cấu hình (bộ chọn biến). Trường phụ thuộc lựa chọn (cột của bảng, đầu ra thao tác) đánh dấu `dynamic` để web lấy thêm.
- **`automation.automation.import`** gọi lại handler của `create` (một nơi giữ luật quyền, hạn mức, chủ cây); xuất và nhập bỏ `connection_id` của node HTTP (Kết nối thuộc một phạm vi).
- **Chưa làm (13A-2/13B):** bảng `automation_runs`, `automation_run_steps`, `automation_connections`, `automation_webhooks` có schema nhưng chưa có lệnh nào ghi vào; `secret_enc` sẽ dùng `auth/crypto.ts` khi có Kết nối/webhook.

### Opus quyết 13A-1 (12/12)

1. Menu AI `automation` riêng, không có sẵn trong kết nối mới: giữ.
2. Phát hành lần đầu chuyển `draft` → `active`; đang `paused` thì phát hành vẫn `paused`: giữ.
3. `isOperationAllowedForAutomation` cấm cả nhóm Admin bật được cho AI (org, guest_grant, transfer, settings, audit_log) và `automation.*`: giữ (an toàn hơn; mở khi có nhu cầu thật).
4. `publish_check` không kiểm `input` của `operation.call`; executor kiểm lúc chạy: giữ.
5. `automation.changed_by_admin` bắt buộc, lưu nháp gom 1 lần/giờ/Admin: giữ.
6. Lỗ `human_only`: 13A-2 thêm hàm `isHumanOnlyBlockedActor(actor)` (đúng cho kết nối AI **và** `via = automation`) và dùng ở mọi chỗ kiểm `human_only` / nhóm cấm cứng (`workspace/tasks.ts`, `form-complete.ts`, `onboarding/shared.ts`, grep thêm). **Không** đưa automation vào nhánh menu/mức của kết nối trong `checkAccess`; quyền automation đi theo actor nó chạy (chủ cây / chủ) + `isOperationAllowedForAutomation`.
