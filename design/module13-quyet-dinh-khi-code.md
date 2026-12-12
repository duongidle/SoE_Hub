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


## 13A-2 (12/12/2026)

Các mục **[xem lại]** là chỗ Sonnet chọn mà thiết kế chưa nói; Opus duyệt.

1. **[xem lại] Hàng đợi là bảng `automation_runs`, không phải pg-boss.** Vòng đọc `FOR UPDATE SKIP LOCKED`; "tuần tự theo automation và bản ghi" làm bằng NOT EXISTS trong câu claim. Lý do: không có khoảng mất job, test không cần boss, khôi phục tự nhiên. Tối đa chạy cùng lúc: cài đặt `automation.max_concurrent` (mặc định 4, 1..16).
2. **[xem lại] Không thêm làn outbox riêng `automation`.** Bộ khớp chạy trong các làn có sẵn, O(1) trong bộ nhớ khi không ai nghe; nó chỉ INSERT.
3. **[xem lại] Cờ `bulk` trên Actor/ActorRef** (`jobActor` ở `datahub/jobs.ts` đặt) để bộ khớp bỏ qua nhập hàng loạt.
4. **[xem lại] Lượt "không khớp điều kiện trigger"** là `skipped` với lý do `NO_MATCH_REASON`; ẩn khỏi `run.list` mặc định (`include_no_match`), không tính vào trần giờ, dọn sau 1 ngày.
5. Khôi phục: `state.out["<node>#<lần>"]` lưu sau mỗi bước (bỏ qua nếu quá 200 KB); lượt dở được đi lại cây, dùng lại kết quả đã lưu, ghi lại bằng cùng Idempotency-Key nên executor trả kết quả cũ.
6. Đọc/ghi qua executor dùng `labels: "true"`; `changes` của trigger gắn nhãn bằng `columnTypeDef().toLabel`. Ra của trigger dòng: `{row_id, row, changes:{cột:{old,new}}}`.
7. **[xem lại] Node tìm dòng:** luật `left` = khoá hoặc tên cột, `right` = giá trị; chế độ công thức chưa hỗ trợ (`not_supported`). `find_many` trả `rows:[{row_id,row}]`.
8. **[xem lại] Lịch:** thứ 0 = Chủ nhật; ngày 31 trúng ở tháng ngắn là ngày cuối tháng; bù tối đa 10 phút trễ.
9. **[xem lại] Thông báo `notify.send`:** hiển thị giá trị dòng theo quyền người nhận, thiếu thì "—"; `rows` của `find_many` ẩn với người khác chủ chạy. Ba loại mới `automation.message`, `automation.run_failed` (1 lần/giờ/automation), `automation.paused` (bắt buộc).
10. **[xem lại] Trần giờ:** vượt thì tự tạm dừng, báo chủ, huỷ lượt còn xếp.
11. **[xem lại] `publish-check` cho phép điều kiện của trigger tham chiếu chính node trigger** (`{t1.changes...}`).
12. **[xem lại] `task.create` không có mô tả** (`workspace.task.create` chưa có trường); `task.apply_template` bỏ qua `assignee_id` trong cấu hình, gửi một thông báo gom cho mỗi người nhận; `task.set_status` chỉ `todo/doing/done`. Việc do automation tạo có `source_module="automation"`, đặt trong handler lệnh khi `via=automation`.
13. `isHumanOnlyBlockedActor` KHÔNG nằm trong `isConnectionActor` để luật menu/cấp của `checkAccess` không áp cho automation. Đã dùng ở `workspace/tasks.ts`, `form-complete.ts`, `onboarding/shared.ts`, `form/fill.ts`.
14. **[xem lại] Số migration `0067` có thể trùng với `dev` khi gộp:** đổi số khi merge.
15. Chạy thử (`draft.test`): một transaction lồng bằng `withDb(tx)` (savepoint) rồi ném `Rollback`; HTTP không gọi (trả `response_sample`), Trì hoãn bỏ qua, không ghi `automation_runs`. Test chứng minh số dòng, thông báo, lượt chạy không đổi.
16. Chưa kiểm: nhánh Deal của automation cây (khoá kỳ, không đặt Won) chưa có test riêng; 13B thêm khi có `deal.upsert`. Bài kiểm tra qua automation chỉ có test hàm `isHumanOnlyBlockedActor` và nhánh việc `human_only`.

### Opus quyết 13A-2 (12/12)

1. Hàng đợi là bảng `automation_runs` (`FOR UPDATE SKIP LOCKED`) thay pg-boss: **giữ** (một nguồn sự thật, khôi phục dễ). Trì hoãn ở 13B dùng cột hẹn giờ trên run (`waiting` + `resume_at`), cùng vòng lấy việc.
2. Không thêm làn outbox riêng: **giữ**, vì matcher chỉ đọc chỉ mục trong bộ nhớ và INSERT. 13E load test đo; nếu làn chính chậm thì tách làn.
3. Cờ `bulk` trên Actor/ActorRef: **giữ**.
4. Lượt "không khớp điều kiện trigger" ẩn, không tính trần, dọn sau 1 ngày: **giữ**.
5. Điều kiện trigger tham chiếu chính node trigger: **giữ**.
6. `task.create` thiếu mô tả, `task.apply_template` bỏ `assignee_id`, `set_status` chỉ todo/doing/done: **13B bổ sung** mô tả và người nhận theo đúng lệnh Workhub có sẵn.
7. Test nhánh Deal (khoá kỳ, không đặt Won): **13B làm** cùng `deal.upsert`.
8. "Unhandled error: Không tìm thấy form" khi chạy gộp: coi là test chập chờn → **13B tìm nguyên nhân** (chạy lặp nhóm file), không bỏ qua.
