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

## 13B-1 (12/12/2026)

Các mục **[xem lại]** là chỗ Sonnet chọn mà thiết kế chưa nói; Opus duyệt.

1. **Thư viện JS: `quickjs-emscripten-core` + `@jitl/quickjs-singlefile-mjs-release-sync`** (cùng họ `quickjs-emscripten`, bản WASM nhúng trong file). Lý do: `tsup` đóng gói không cần `node_modules`; bản `quickjs-emscripten` đầy đủ nạp file `.wasm` lúc chạy nên không đóng gói được. Thread chạy file `js-worker.mjs` (JS thường, chạy được dưới tsx, vitest và bản đóng gói; entry riêng `js-worker` ở `tsup.config.ts`). `pnpm-lock.yaml` đổi: gộp về `dev` thì chạy lại `pnpm install`.
2. **Mã người dùng là thân hàm** nhận `input`, phải `return` JSON (không có `return` thì kết quả `null`). Mỗi lượt một runtime mới (không rò trạng thái giữa các lượt). Hạn giờ tính từ lúc lượt bắt đầu chạy trên thread, không tính thời gian xếp hàng; thread không nghe ngắt thì bị `terminate` sau hạn + 1,5 giây và thread mới thay. Lỗi mã người dùng (`js_error|js_timeout|js_memory|js_output_too_large`) không thử lại dù bật "Thử lại". Chạy thử (`draft.test`) chạy JS thật trong tiến trình API, pool riêng của tiến trình đó.
3. **[xem lại] `safe-fetch` ở `core/`** (dùng chung cho Form sau này). Kiểm địa chỉ trong `lookup` của socket (không phân giải hai lần), chặn cả `::ffff:127.0.0.1`, `64:ff9b::/96`, CGNAT `100.64/10`. Cờ test là `allowAddresses` (danh sách IP được phép), không phải cờ bật/tắt chung, để test được cả chuyển hướng sang địa chỉ bị chặn. Runner có `allowLocalHttp` (chỉ test) → `127.0.0.1`, `::1`.
4. **[xem lại] Mã phản hồi HTTP:** 5xx, 429, 408 là **lỗi bước** `http_status` (để "Thử lại" có nghĩa, 3 lần giãn dần + jitter đã có sẵn ở runner); mọi mã khác (2xx, 3xx không theo, 4xx) là **dữ liệu**: `{id.status}`, `{id.ok}`, `{id.body}` (JSON tự parse). Thiết kế chỉ nói "đầu ra khai bằng JSON mẫu".
5. **[xem lại] Ký HMAC dùng khoá của Kết nối** (`sign_hmac` cần `connection_id`; `publish_check` chặn thiếu). Thiết kế không nói khoá ký lấy ở đâu; không thêm kiểu Kết nối thứ tư. Định dạng: `X-SoE-Signature: sha256=<hex>` = HMAC-SHA256 của `<timestamp>.<body>`, `X-SoE-Timestamp` = giây Unix. Webhook vào dùng đúng định dạng này (không có timestamp thì ký riêng body; có timestamp thì lệch quá 5 phút bị từ chối).
6. **Kết nối:** `api_key_header` (tên header chọn được, mặc định `X-API-Key`), `bearer`, `basic` (giá trị `tên:mật khẩu`). Mã hoá `AES-256-GCM` bằng `auth/crypto.ts` `encrypt(AUTH_SECRET, …)`; không lệnh nào trả khoá (chỉ `has_secret: true`). Dùng được chỉ khi cùng phạm vi với automation (cây khác hoặc người khác → `forbidden`, đã xoá → `not_found`). **Bản nháp giữ `connection_id`** (13A-1 từng xoá nó ở mọi lần lưu; nay chỉ xuất và nhập JSON bỏ nó). Kết nối không `aiAllowed` ở create/update/delete; list cho AI (không có khoá).
7. **Webhook:** địa chỉ và secret tạo **khi phát hành lần đầu** của node (`ensureWebhooks`), secret hiện một lần ở kết quả `automation.automation.publish` (`webhooks[]`) hoặc `automation.webhook.rotate_secret`; `automation.webhook.list` chỉ trả địa chỉ. Secret lưu mã hoá (không băm: chữ ký cần giá trị). Sai mã địa chỉ → 404, sai secret → 401, automation không chạy → 409. Giới hạn 60/phút theo mã webhook (không theo IP). Trùng khoá chống trùng trả 202 với `run_id` cũ và `duplicate: true`. Đồng bộ: lượt thất bại trả 500 `{run_id, status:"failed"}` (không lộ lý do cho bên ngoài); không có bước Trả lời → 200 `{run_id, status}`; quá 10 giây → 202. Header lưu vào lượt bỏ `authorization`, `cookie`, `x-soe-*`.
8. **Trì hoãn:** lượt `waiting` dùng cột `available_at` làm giờ chạy tiếp (không thêm cột `resume_at`); `claimRun` nhặt `queued` và `waiting` đã tới giờ. Bước trước Trì hoãn không chạy lại (kết quả trong `state.out`); bước nào có kết quả >200 KB thì chạy lại sau khi ngủ (đã nói ở 13A-2). Tổng chờ của một lượt ≤ 30 ngày tính từ đầu ra `waited_ms` của các Trì hoãn đã qua; vượt thì lỗi `delay_too_long`. "Tới giờ" đã qua thì đi tiếp ngay; ngày không giờ = 00:00 giờ VN. "Tháng" = 30 ngày. Lượt đang chờ khi automation bị tạm dừng/xoá thì bị huỷ lúc tới giờ (như mọi lượt). Phát hành bản mới không ảnh hưởng lượt đang chờ (đã ghim `version_id`, có test).
9. **Lặp:** nhánh `body` chạy theo từng phần tử với `{loop.item}`, `{loop.index}`, `{loop.total}`; `done` chạy sau cùng, kể cả danh sách rỗng (chỉ `done`). Chỉ số lần lặp lưu ở `automation_run_steps.iteration` và vào Idempotency-Key: `cha*1000 + i + 1` (lặp lồng không trùng số, tới 2×10⁹). **[xem lại]** Danh sách không phải mảng → `invalid_list`; >500 → `too_many_items`; giá trị rỗng/null coi là danh sách rỗng. Lỗi bước trong thân với "Dừng lượt" kết thúc cả lượt. Danh sách không lưu trong `state.out` (chỉ `{total}`): lượt ngủ rồi dậy tính lại từ các kết quả đã lưu ở trên.
10. **Workhub (bổ sung 13A-2 điểm 6):** `task.create` có `description` (ghi bằng `workspace.task.content.set` vùng `description` ngay sau khi tạo, khoá chống trùng riêng); `task.apply_template` nhận `assignee_id`: **[xem lại]** việc mẫu mà mẫu không gán được ai (không tìm ra Leading…) được chuyển cho người này (`workspace.task.update`), việc đã có người nhận giữ nguyên; một thông báo gom cho mỗi người nhận như cũ; `task.set_status` nhận `todo|doing|done|cancelled|wont_do|reopen` (cancelled kèm `reason`, mặc định "Huỷ bởi automation"; done truyền `children: "keep"`).
11. **Số step có thứ tự:** id của `automation_run_steps` đổi từ `gen_random_uuid()` sang `newId()` (UUIDv7, tăng đơn điệu) để `run.get` (sắp `started_at, id`) trả đúng thứ tự khi hai bước cùng mili giây (lỗi thật: các lượt lặp bị đảo thứ tự).
12. **Chưa làm ở 13B-1 (ghi để 13B-2/13D):** URL webhook đầy đủ ở web (`automation.webhook.list` trả `url` từ `PUBLIC_URL`); node `webhook.respond` ngoài luồng webhook bị `publish_check` chặn (đã có từ 13A-1).

### Opus quyết 13B-1 (12/12)

1. HTTP: 5xx/429/408 là lỗi bước, mã khác là dữ liệu: **giữ**.
2. HMAC dùng khoá của Kết nối, bắt buộc `connection_id`: **giữ**.
3. QuickJS bản singlefile để `tsup` đóng gói: **giữ**.
4. `apply_template` giao việc chưa có người nhận cho người được chọn: **giữ**.
5. "Unhandled error: Không tìm thấy form" không tái hiện sau 4 lượt chạy lặp: ghi vào `design/chua-ro-nguyen-nhan.md`, không đào tiếp.

## 13B-2 (12/12/2026)

Các mục **[xem lại]** là chỗ Sonnet chọn mà thiết kế chưa nói; Opus duyệt.

1. **Một cột "Mã ngoài" giữ `nguồn:mã`** (vai trò `ma_ngoai`, ẩn). Lý do: một chỗ tìm, một lần so; `deal.upsert` nhận `source` và `external_id` riêng rồi ghép. Cây có sẵn được thêm cột bằng vòng (như `ensureNextTaskForAllTrees`), một lần mỗi cây.
2. **Lệnh tên `deal.upsert`, quyền `deal:payment:write`** (Manager chủ cây), `aiAllowed: true`. Ghi qua `write()` không `system`: Won chỉ do `payment.confirm`, Huỷ chỉ chủ cây, `period_locked` chặn. Cây cũ chưa có lựa chọn nguồn "Automation" thì ghi "API" (cùng loại "không phải Tay", chốt kỳ vẫn đòi "Đã kiểm").
3. **`deal.status.changed` phát ở `applyRowOps`** (một chỗ), mỗi dòng đổi trạng thái hoặc mới tạo (từ `null`); `from/to_meaning` theo nghĩa, `from/to_option` là id lựa chọn.
4. **Trigger `deal.participants_changed`** là `row.updated` của bảng Deals lọc theo các cột `nguoi_tham_gia`, cộng dòng mới tạo có người.
5. **Trigger `deal.payment_confirmed`**: một lượt mỗi đợt (khoá = `payment_id`); đầu ra thêm `payment_id`, `amount` (số nhận, gồm VAT nếu có).
6. **`payment.confirm` node**: nhận số tiền gồm VAT và số chưa VAT (nếu khác thì ghi `amount_received`); nguồn "Automation", vẫn "Tạm tính". `payment.match` chỉ đưa `strong_payment_id` khi **đúng một** ứng viên mạnh, ngược lại để trống cho nhánh Sai.
7. **Việc riêng tư không bao giờ khởi chạy automation**; việc ở list của cây: automation cây nghe; việc không thuộc list: người giao hoặc người làm thuộc cây. Automation cá nhân nghe việc chủ liên quan.
8. **`trigger.task.decided`** = `ws.task.status_changed` từ `review` sang `done` (duyệt) hoặc `doing` (trả lại).
9. **[xem lại] `trigger.date_offset` có thêm `more`** (tối đa 4 mốc nữa, mỗi mốc trước/sau, số, đơn vị) và đầu ra `offset_index`, `deal_id`, `deal_name`. Lý do: một automation chỉ có một trigger (`publish_check`), mà mỗi quy tắc nhắc hạn có tới 5 mốc; thiết kế nói "hai automation mẫu". Cách khác (một automation mỗi mốc) cho 6 automation bật sẵn thay vì 2. Mốc có chỉ số riêng trong khoá chạy.
10. **[xem lại] `trigger.date_offset` không dùng `runCaughtUp` của `due-engine`**: dấu của nó theo ngày, không diễn tả được giờ/phút/`at_time`. Dùng cùng ý (cửa sổ 24 giờ, khoá duy nhất → không gửi hai lần) nhưng bằng một tick mỗi phút trong job `automation-schedule`. Cũng nằm ở `maintenance.ts` `runDateOffsetTick`.
11. **[xem lại] Người nhận thông báo thêm `deal_participants` và `deal_leader`** (Leader của từng Leading). Lý do: hai quy tắc cũ có người nhận "người tham gia" và "Leader"; `leader` cũ là Leader của người chạy automation (với automation cây là Manager), không phải của Leading. `deal_*` dùng cây của automation (`treeManagerId`) khi có.
12. **Mẫu của cây** sinh một lần mỗi cây có bảng Deals (vòng worker, sau `dealDefaultsBeat`): 8 automation, 2 bật (chạy với phiên bản 1), 6 nháp. Mẫu nháp bỏ trống đúng chỗ chủ cây điền (list, mẫu list, địa chỉ HTTP, cột điều kiện); `publish_check` nêu rõ ô trống và qua khi điền (test).
13. **Chuyển nhắc hạn không mất, không gửi đôi:** mẫu nhắc có `updated_at` = đầu ngày sau lần chạy cuối của quy tắc cũ (`deal.due_rules.last_run`), nên mốc nào quy tắc cũ chưa gửi thì mẫu gửi bù (tối đa 24 giờ), mốc quy tắc cũ đã gửi thì không. `at_time` 08:30 như job cũ. Mẫu bị xoá thì quy tắc cũ chạy lại (`takenOver` ở `deal/due.ts`); cài đặt cũ không xoá. Mẫu **không** có "Cần xử lý" gắn đợt thanh toán của thông báo cũ (`actionOf`) và không có gộp khi quá 50 dòng một người; thông báo vẫn đến từng dòng. Ghi lại để Opus biết, chưa làm.
14. **Mẫu nhắc "chưa chia com"**: không có cột "tổng % com" nào có vai trò, nên điều kiện để trống cho chủ cây chọn cột (đã nêu trong mô tả).
15. **Thư viện mẫu cá nhân**: `automation.template.list` (4 mẫu, kèm `to_fill`), `automation.template.create` tạo Nháp cá nhân qua lệnh `automation.automation.create` (cùng hạn mức).
16. **Bước đọc `workspace.row.tasks` ở mẫu "Deal đóng"**: đọc `status: "open"` rồi vòng `{o1.result.items}`; chưa chạy thật (chỉ qua `publish_check`), 13C/13E thử khi có giao diện.

### Opus quyết 13B-2 (12/12)

1. `trigger.date_offset` có `more` (tối đa 4 mốc thêm, đầu ra `offset_index`): **giữ**, khớp "hai automation mẫu". 13C dựng giao diện danh sách mốc.
2. `date_offset` dùng tick riêng thay `runCaughtUp`: **giữ**.
3. Người nhận `deal_participants`, `deal_leader`: **giữ**.
4. Mẫu nhắc hạn bật sẵn **không được kém** nhắc cũ: làm ở 13C-A (server) — `notify.send` có tuỳ chọn nút hành động (như "Cần xử lý" gắn đợt) và gộp khi một người nhận nhiều dòng trong cùng tick (giữ ngưỡng 50 như cũ). Chưa xong thì chưa gộp nhánh.
5. "Nhắc chưa chia com" để chủ cây chọn điều kiện: **giữ** (mẫu tắt sẵn). "Deal đóng": 13C-A thêm test chạy đủ luồng.
6. `deal-period` BANT quá 20 giây khi chạy gộp: theo dõi ở kiểm thử cuối (13E); thấy lại thì ghi `chua-ro-nguyen-nhan.md`.

## 13C-A (12/12/2026)

Các mục **[xem lại]** là chỗ Sonnet chọn mà thiết kế chưa nói; Opus duyệt.

1. **Nút "Cần xử lý" dùng cơ chế Module 6**: `notify.send` có `action: { object_type, object_id }` (hiện chỉ `deal_payment`). Thông báo `automation.message` thành loại `perSend` có `resolveOn` cùng luật với `deal.due` (một hằng `PAYMENT_CONFIRMED_RULE`), nên tiền về thì nút Xong như nhắc cũ.
2. **Gộp theo cùng tick và cùng mốc** (không theo ngày như nhắc cũ): các lượt của một lần `runDateOffsetTick` cho một mốc có `trigger.batch = <chỉ số mốc>:<giờ mốc>`. Một người nhận hơn `group.over` (50) lượt trong batch thì nhận **một** thông báo gộp thay các thông báo lẻ. Với cột ngày, mọi dòng cùng ngày cùng giờ mốc nên batch = (quy tắc cũ: mốc, ngày). **[xem lại]** Người nhận của lượt anh em chỉ tính từ đầu ra trigger (người nhận cần bước phía trên thì không đếm); lượt không còn khớp điều kiện trigger không đếm; số đếm nhớ 10 phút trong bộ nhớ tiến trình (mỗi tiến trình tính lại nếu mất, kết quả như nhau). Chạy thử không gộp.
3. **Ngày trong chữ nhắc**: nhắc cũ viết `20/07/2027`, mà `{t1.row.<cột>}` ra `2027-07-20`. Thêm đầu ra `date_vn` cho `trigger.date_offset` thay vì thêm bộ định dạng biến (chưa có trong thiết kế). Thêm `deal_name` cho ba trigger Deal (mẫu "Deal đóng" ra `"—"` vì trigger đó không có tên deal: lỗi thật của mẫu 13B-2).
4. **[xem lại] Mẫu "Deal đóng" đổi `wont_do` thành `cancelled` (lý do "Deal đã đóng.")**: `wont_do` chỉ cho việc tự giao (`workspace/tasks.ts`), mà việc gắn deal thường do người khác giao, nên mẫu cũ lỗi `forbidden` ngay lần chạy đầu. Chủ cây là người giao hoặc quản lý nên được huỷ. Thiết kế (mục 1) chỉ nói "đóng các việc đang mở". Mẫu đã sinh sẵn cho cây đang có không tự sửa (mới có trên nhánh, chưa lên `dev`).
5. Mẫu bật sẵn khác nhắc cũ ở một điểm còn lại: thông báo là loại `automation.message` (người nhận có thể tắt trong Cài đặt thông báo), nhắc cũ là `deal.due` bắt buộc. Chưa đổi; Opus quyết nếu cần `mandatory` cho thông báo của automation cây.

### Opus quyết 13C-A (12/12)

1. Mẫu "Deal đóng" đổi việc sang `cancelled` (lý do "Deal đã đóng."): **giữ**.
2. Nhắc cũ `deal.due` bắt buộc → để bằng nhắc cũ: `notify.send` có tuỳ chọn `mandatory`, **chỉ dùng được trong automation cây** (publish_check chặn ở automation cá nhân); hai mẫu nhắc hạn bật `mandatory`. Automation cá nhân vẫn tắt được trong Cài đặt.
3. Gộp chỉ tính người nhận suy ra từ đầu ra trigger: **giữ**, ghi giới hạn vào bản đồ.

## 13C-B (12/12/2026)

Web Automation: menu, danh sách, builder. Các mục **[xem lại]** là chỗ Sonnet chọn mà thiết kế chưa nói.

1. Thư viện `@xyflow/react` 13.1.0 (ghim chính xác). Chọn node qua `onNodeClick` của ReactFlow (node có `pointer-events: none` nếu không có), không dùng `onClick` của thẻ.
2. Form sinh từ JSON Schema: schema không mang gợi ý giao diện nên widget chọn theo tên khoá (`table_id`, `list_id`, `column`...) và theo `oneOf` có khoá phân biệt (`mode`, `kind`). Khoá mới của server cần thêm vào `schema-form.tsx` nếu muốn ô chọn riêng; không thêm thì rơi về ô chữ.
3. "Chèn biến": chip là hàng xem trước dưới ô chữ, ô vẫn giữ mã `{id.path}`; không làm trình soạn chip trong dòng. Trigger thấy đầu ra của chính nó (điều kiện của trigger dùng được).
4. **[xem lại]** "Khôi phục thành bản nháp" ở tab Phiên bản làm ở web bằng `automation.draft.save` (chưa có lệnh riêng ở server), có hộp xác nhận.
5. **[xem lại]** "Lần chạy gần nhất" và "Lỗi 24 giờ" ở danh sách tính từ `automation.run.list` (200 lượt gần nhất) khi server chưa trả `last_run_at`, `failed_24h` trong `automation.automation.list`. Nên thêm hai trường vào danh sách ở server (số đúng khi nhiều lượt).
6. **[xem lại]** Xoá gửi `?version=` ở query của DELETE; chưa kiểm với lớp REST (không chạy server ở bước này).
7. Chỉ xem (không sửa) với người không có quyền sửa và với màn hẹp (điện thoại 375px: danh sách và canvas xem được, panel ẩn).
8. Nhân bản node đồng thời chép vào bộ nhớ tạm và chèn ngay sau node; "Dán sau" dán bản chép gần nhất. Admin tạo automation của cây phải chọn Manager.
9. Tab "Lượt chạy" chỉ liệt kê 30 lượt gần nhất; chi tiết lượt là 13D (đã làm: tab dùng `RunsList`, xem 13D).
10. `CONNECTION_MENUS` (`account.tsx`) có menu `automation` nhưng không tick sẵn; nhãn thông báo `automation` ở `notify/inbox.tsx`, `notify/settings.tsx`.
11. Kiểm giao diện bằng ảnh chụp Playwright với API giả (không DB thật); spec `apps/web/e2e/automation-builder.spec.ts` viết sẵn, chưa chạy.

### Opus quyết 13C-B (12/12)

1. `last_run_at`, `failed_24h` tính ở server trong `automation.automation.list` (một nơi tính); web bỏ cách tự tính từ 200 lượt. Giao agent 13C-A.
2. DELETE có `?version=`: kiểm ở 13E bằng e2e thật.
3. Khôi phục phiên bản thành nháp qua `automation.draft.save`: **giữ**, không thêm lệnh.

## 13D (12/12/2026)

Web: lượt chạy, chi tiết lượt, Cần xử lý, Kết nối, Mẫu, Tổng quan. Mục **[xem lại]** là chỗ Sonnet chọn mà thiết kế chưa nói.

1. **[xem lại]** Menu trái là cột icon một cấp, nên các mục con (Tổng quan · Cần xử lý · Lượt chạy · Automation · Mẫu · Kết nối) là một dải link trên đầu mỗi trang chỉ mục (`AutomationNav`). Giữ `/automation` là Automation (danh sách), các mục khác ở `/automation/<tên>`. Số đếm Cần xử lý hiện cả ở dải và trên icon Automation của menu (badge, cùng query).
2. Chi tiết lượt ở trang riêng `/automation/luot-chay/$runId`: canvas chỉ xem của phiên bản đã chạy (`run.get.flow`), node tô theo bước (lỗi thắng; nhiều vòng lặp thì gom về một node, panel liệt kê từng vòng). Panel bước là `StepsPanel` riêng, không dùng `NodePanel` (không cần form cấu hình).
3. "Chạy lại" tạo lượt mới rồi chuyển sang lượt đó; "Huỷ" có hộp xác nhận. Nút hiện theo trạng thái (Chạy lại: lỗi, huỷ, bỏ qua; Huỷ: xếp hàng, chờ, chạy; Đã xử lý: lỗi chưa xử lý); quyền do server quyết.
4. **[xem lại]** Tổng quan: "Lượt chạy 24 giờ" lấy 200 lượt đầu của `run.list` rồi ghi "200+" nếu còn trang sau (không có lệnh đếm). "Lỗi 24 giờ" là tổng `failed_24h` của `automation.list`. Nếu muốn số lượt 24 giờ chính xác khi trên 200 thì cần thêm số đếm ở server.
5. Kết nối: sửa chỉ đổi tên, tên header (kiểu API key) và khoá (để trống = giữ); kiểu xác thực không đổi được (server không cho). Xoá gửi `?version=` ở query (như automation; kiểm thật ở 13E).
6. Mẫu: nút "Dùng mẫu" gọi `automation-templates/<key>/use` không tên (dùng tên mẫu), rồi mở builder. Automation mẫu của cây nằm ở danh sách, lọc Quản lý Deal (không làm trang riêng).
7. **[xem lại]** Link "Hướng dẫn Google Sheet" ở hộp webhook trỏ tới bản `main` trên GitHub (`docs/automation-google-sheet.md`); chỉ chạy được sau khi nhánh `automation` gộp vào `main` (repo public). Không nhúng nội dung vào app cho đơn giản.
8. Số đếm trên menu dùng một query nhỏ ở `shell.tsx` (cùng khoá `["automation","attention"]`, `limit=200`), tải khi có quyền Automation và không phải Guest; làm mới 60 giây.
9. Ảnh chụp kiểm bằng API giả (không DB, không migration). Spec `apps/web/e2e/automation-runs.spec.ts` viết sẵn, chưa chạy.

### Opus quyết 13D (12/12)

1. "Lượt chạy 24 giờ" ở Tổng quan phải là số đếm của server (một nơi tính): 13E thêm `runs_24h` (cùng truy vấn `runStats`) và web dùng tổng; bỏ "200+".
2. Link Google Sheet trỏ `main` trên GitHub: **giữ** (chạy sau khi đóng v1).
3. Các điểm chưa kiểm với server thật: 13E chạy e2e thật và sửa.

### 13E kiểm thử cuối (13/12)
Chỉ desktop (Dương chốt 13/12: Automation không làm cho điện thoại).

**Lỗi tìm thấy và đã sửa (có test tái hiện):**
1. Web đọc sai dạng REST của lệnh danh sách: `automation.webhook.list` và `automation.version.list` trả mảng ở `data`, web đọc `.items`. Hậu quả: ô "Địa chỉ webhook" kẹt "Đang tải…" kèm lỗi console; badge "Có thay đổi chưa phát hành" không bao giờ hiện. Sửa `node-panel.tsx`, `builder.tsx`. Test: `automation-flows.spec.ts` (e) và (a).
2. `runs_24h` (Opus quyết 13D điểm 1): `automation.list` trả thêm `runs_24h`; Tổng quan cộng số này, bỏ "200+". Test `automation-reminder-parity`.
3. Spec 13C/13D viết sẵn lệch: danh sách rỗng không có `automation-list`; router ghi `nomatch=%221%22`.

**Đã kiểm với server thật (pass):** DELETE `?version=` (automation, kết nối), `template use` không body, `run.retry` trả `{id}`, `run.list` keyset `next_cursor`, `attention.list?limit=200`, chi tiết lượt khi `flow` null, webhook vào (401 thiếu secret, 202, Idempotency-Key không chạy hai lần), chạy thử không để lại dòng và lượt, chủ cây tắt/bật mẫu, người khác (Manager khác, thành viên) bị 403/404 ở sửa/trạng thái/xoá.

**Load test (`apps/api/test/load/automation-queue.load.ts`, worker thật tiến trình riêng, 5.000 dòng, 10 automation trên một bảng, lô 500):**
- Mỗi thay đổi dòng sinh MỘT lượt cho MỖI automation nghe bảng, kể cả khi điều kiện không khớp (bộ chạy mới xét điều kiện): 5.000 dòng x 10 = 50.000 lượt (5.000 thành công, 45.000 "không khớp"). Không mất lượt, không sự kiện chết.
- **Không có tắt trần giờ (`LOAD_CAP=100000`)** số liệu ở `progress.md`. **Với trần mặc định 1000, cả 10 automation tự tạm dừng** (xem [Opus quyết] dưới) và hàng nghìn lượt bị huỷ.

**Số đo (5.000 dòng, 10 automation, `LOAD_CAP=100000`; commit `89b0daf`, máy dùng chung với cây V1):**
| Phép đo | Kết quả |
| --- | --- |
| Người dùng đọc 50 dòng / ghi 1 ô, rảnh | đọc p50 19 ms, p95 46 ms; ghi p50 18 ms, p95 45 ms |
| Lô 5.000 dòng KHÔNG có automation: ghi xong / hết hàng đợi | 0,78 s / 2,5 s; người dùng đọc p95 41 ms, ghi p95 21 ms |
| Trickle 60 sự kiện lẻ (5/giây), 10 automation: sự kiện -> lượt bắt đầu (600 lượt) | p50 1,12 s, p95 1,90 s, max 1,97 s (sát ngưỡng 2 s; do chu kỳ hỏi 1 s của dispatcher và của bộ chạy) |
| Lô 5.000 dòng CÓ 10 automation: ghi xong | 0,59 s (lô 500: p50 49 ms, p95 109 ms) |
| Hết hàng đợi 50.000 lượt | **1.492 s (khoảng 25 phút)**, 34 lượt/giây trung bình; sự kiện -> bắt đầu p50 1.092 s, p95 1.448 s |
| Người dùng đọc/ghi đồng thời lúc đó | đọc p95 21 ms, ghi p95 30 ms (max 537 ms / 364 ms): không chậm so với lúc rảnh |
| Mất lượt / sự kiện chết | 0 / 0 (50.000 lượt = 5.000 thành công + 45.000 không khớp) |
Lượt chạy 1.000 dòng x 10: 63 lượt/giây; 5.000 dòng x 10: 34 lượt/giây (chậm đi khi hàng đợi dài).

**[Opus quyết] Hai vấn đề của hàng đợi, Sonnet không tự đổi:**
1. **Trần giờ đếm cả lượt đang xếp.** `runner.ts` `hourlyCount` đếm `automation_runs` trong 1 giờ có `status NOT IN ('skipped','cancelled')`, tức đếm cả lượt `queued`/`running` chưa xét điều kiện. Lô 5.000 dòng làm mỗi automation có 5.000 lượt xếp (chỉ 500 sẽ khớp) nên lượt đầu tiên bị xét đã thấy n > 1000: cả 10 automation tự tạm dừng ("Vượt 1000 lượt chạy trong một giờ (5006 lượt)"), 29.000 lượt bị huỷ "Automation đang tạm dừng." Đây là sai với quyết định 4 ("lượt không khớp không tính vào trần"). Phương án: (a) trần chỉ đếm lượt đã bắt đầu thật (`started_at IS NOT NULL` và không phải no-match) , Sonnet nghiêng về (a); (b) bộ khớp lọc điều kiện cột ngay lúc khớp để không sinh lượt không khớp (xem 2), khi đó lượt xếp gần bằng lượt khớp. Ảnh hưởng: (a) đổi số liệu trần người dùng thấy; (b) đổi "bộ khớp không chạy bước nào, điều kiện do bộ chạy kiểm" (13A-2).
2. **Hết hàng đợi chậm và chậm dần.** 50.000 lượt mất 25 phút, vì mỗi lượt: claim + `hourlyCount` (đếm lại hàng chục nghìn dòng của chính automation) + ghi bước. Phương án: (a) `hourlyCount` dùng bộ đếm trong bộ nhớ/ bảng nhỏ thay vì `count(*)`; (b) bộ khớp bỏ lượt không khớp điều kiện đơn giản (so sánh `changes` với `rules` `eq`) ngay trong bộ nhớ; (c) tăng `automation.max_concurrent` mặc định 4 (đang là giới hạn, CPU worker chưa kiểm). Giả thuyết: (a) và (b) giảm phần lớn, vì 90% lượt là "không khớp". Không đụng làn outbox: lệnh người dùng không chậm.
3. Trickle p95 1,90 s sát ngưỡng 2 s: chu kỳ hỏi 1.000 ms của dispatcher (`WORKER_OUTBOX_POLL_MS`) và bộ chạy cộng lại. Chưa vi phạm; nếu Opus muốn chắc: bộ khớp gọi `tick()` của bộ chạy ngay sau INSERT (cùng tiến trình worker), bỏ nửa trễ thứ hai.

### Opus quyết 13E (13/12)

Load test lộ ra hàng đợi tốn công vào lượt "không khớp" (45.000/50.000 lượt) và trần giờ đếm sai. Đổi (thay một phần quyết định 13A-2 điểm 4 "bộ khớp chỉ INSERT"):
1. **Lọc trước ở bộ khớp:** (a) "cột phải đổi" lọc trong bộ nhớ theo `columns` của sự kiện; (b) trigger dòng có điều kiện: bộ khớp đọc các dòng của sự kiện **một truy vấn mỗi sự kiện mỗi bảng** (≤500 dòng, dùng chung cho mọi automation nghe bảng đó) và chỉ INSERT lượt cho dòng khớp. Lọc trước chỉ là tối ưu: bộ chạy vẫn kiểm lại điều kiện theo quyền của automation (không lộ cột người chủ không xem được). Điều kiện cần giá trị cũ ("chuyển từ không khớp sang khớp") hoặc công thức phức tạp không lọc trước được thì giữ cách cũ. Lượt "không khớp" ẩn chỉ còn cho các trường hợp đó.
2. **Trần giờ** chỉ đếm lượt đã thật sự bắt đầu chạy (không đếm lượt xếp hàng, không đếm "không khớp"), bằng bộ đếm theo (automation, giờ) tăng nguyên tử — bỏ `count(*)` mỗi lượt.
3. **Đánh thức bộ chạy ngay** sau INSERT (LISTEN/NOTIFY hoặc tín hiệu trong tiến trình), vòng hỏi 1 giây chỉ còn là dự phòng.
4. Mục tiêu đo lại (cùng load test, trần mặc định 1.000): không automation nào tự tạm dừng sai; p95 sự kiện → bắt đầu < 1 s; hết hàng đợi 5.000 lượt khớp < 5 phút và không chậm dần; lệnh người dùng không chậm hơn lúc rảnh quá 20%.
5. Test chập chờn khi chạy cả bộ (`datahub-claim-next`, `deal-period-import`, `deal-period-rounding`, `metrics-perf`, `metrics-share-3c2`): không do nhánh; ghi `chua-ro-nguyen-nhan.md`, xem lại ở lượt kiểm thử đóng v1.

### 13F-A hàng đợi theo load test (13/12, Sonnet; làm điểm 1-3 của "Opus quyết 13E")
1. **Lọc trước ở bộ khớp** (`matcher.ts` `prefilterOf`, `surelyNoMatch`, `prefilterData`): "cột phải đổi" đã lọc từ trước theo `columns`; thêm lọc điều kiện. Chỉ lọc khi mọi luật là **dương** (eq, gt, gte, contains, starts_with, ends_with) với vế phải là chữ cố định không rỗng, vế trái dạng `{<node>.row.<cột>}` hoặc `{<node>.changes.<cột>.new|old}`, mọi cột kiểu text, long_text, number, currency, percent, email, phone, url (nhãn = giá trị lưu, không phải công thức). Lý do an toàn quyền: ô bộ chạy không xem được là rỗng ở đó, và rỗng làm mọi luật dương sai, nên "không" của bộ khớp không bao giờ khác "có" của bộ chạy. Còn lại (neq, empty, in, công thức, cột chọn, "chỉ khi mới khớp" vẫn lọc theo điều kiện hiện tại) để bộ chạy quyết, lượt "không khớp" ẩn vẫn có. Đọc dòng một truy vấn mỗi sự kiện mỗi bảng (kèm một truy vấn kiểu cột), dùng chung cho mọi automation. Bộ chạy vẫn kiểm lại.
2. **Trần giờ**: bảng `automation_hour_counters` (migration `0068_automation_hour_counters`, khoá (automation, giờ đồng hồ), tăng bằng một câu INSERT ... ON CONFLICT, `runner.ts` `countStartedRun`). Đếm sau khi trigger đã khớp (lượt thật sự bắt đầu); lượt xếp hàng, không khớp, bị huỷ không đếm. Lượt thứ cap+1 bị bỏ qua và tự tạm dừng như cũ. Đổi: cửa sổ là giờ đồng hồ, không còn "60 phút trượt"; bảng dọn sau 2 ngày ở `purgeRuns`. Test cũ "trần giờ" sửa theo: 3 lượt chạy, 1 vượt (skipped, tạm dừng), 1 huỷ.
3. **Đánh thức**: `run-model.ts` `setRunnerWaker/wakeRunner`; `startAutomationLoop` đăng ký, `makeRuns` gọi sau khi INSERT ra lượt mới (cùng tiến trình worker). Vòng hỏi giữ làm dự phòng.
**Đo lại** (5.000 dòng, 10 automation, trần mặc định 1.000, mã `b49906d` + sửa khẳng định load test, máy dùng chung): không automation nào tạm dừng; 5.000 lượt (đúng bằng số khớp, trước 50.000), 5.000 succeeded; trickle sự kiện -> bắt đầu p50 0,56 s, p95 0,98 s (mục tiêu < 1 s: đạt, sát); hết hàng đợi sau lô 107,7 s (lượt đầu tới lượt cuối 63,8 s, 78 lượt/giây, không chậm dần; mục tiêu < 5 phút); lệnh người dùng lúc tải: đọc p95 19,7 ms, ghi p95 27,1 ms, không chậm hơn lúc rảnh (39,5/31,8 ms); mất lượt 0, sự kiện chết 0. Trong lô, sự kiện -> bắt đầu p95 63 s là thời gian xếp hàng của 5.000 lượt, không phải độ trễ lẻ. Load test đã đổi khẳng định sang mô hình mới (mỗi dòng một lượt của automation khớp).
Test mới `apps/api/test/automation-queue.test.ts` (9 ca): bộ lọc thuần, "rỗng làm mọi luật dương sai" (an toàn quyền), lọc theo giá trị đổi và theo dòng hiện tại, giao lại sự kiện không thêm lượt, điều kiện không lọc được vẫn do bộ chạy quyết, trần không đếm lượt không khớp, bộ đếm nguyên tử (20 lệnh song song), đánh thức.

## 13F-B giao diện Automation làm lại (13/12, Sonnet, chỉ web; theo `design/module13-giao-dien.md`)
1. **Một hàm mô tả dùng chung:** `describe.tsx` `describeNode(node, flow, lookups, {short})` cho ra câu (đoạn chữ, đoạn **giá trị đậm**, chip biến) của cả 15 trigger và 25 bước; thẻ trên canvas, dòng danh sách (câu trigger) và trang lượt chạy cùng dùng nó. `useLookups` dịch bảng, cột, list, form, mẫu, kết nối, người từ dữ liệu web đã có và hiện "…" khi chưa tải, "… đã xoá" khi mất. Không còn chỗ nào in mã bước, mã cột, mã thao tác, `gt/lt` hay JSON (trừ khung JSON mẫu của webhook, bước JavaScript và nút "Xem JSON").
2. **Tên thao tác** (358) hiện "Nhóm › tên": nhóm lấy từ đoạn đầu mã (`MODULE_LABEL`), tên từ câu đầu của `summary`. Thiếu: server chưa có `label`/`group` tiếng Việt cho thao tác; nên thêm vào danh mục (báo Opus).
3. **Tên nhóm node** hiện theo `meta.tsx` `GROUP_LABEL` (Khi nào chạy, Dữ liệu, Quản lý Deal, Workhub, Form, Thông báo, Điều kiện và lặp, Bên ngoài, Mã JavaScript, Thao tác khác) thay cho nhãn kỹ thuật của danh mục ("Khởi chạy", "Logic"). Thẻ trigger ở hộp Tạo chia nhóm theo loại (`create-dialog.tsx` `TRIGGER_GROUPS`), vì cả 15 trigger cùng nhóm `trigger` trong danh mục.
4. **Hộp Tạo automation** có hai tab (Bắt đầu từ trigger, Từ mẫu); chọn một thẻ tạo bản nháp ngay (tên tự đặt "Automation mới: <trigger>", `POST /automations` rồi `PUT draft` có sẵn trigger `t1`) và mở trình dựng với bảng trigger đã mở (`?step=t1`). Đổi tên bằng bấm vào tên trên breadcrumb. Loại Của tôi/Quản lý Deal và Manager chủ cây chỉ hiện cho Admin hoặc chủ cây.
5. **Đổi tên ngay trên breadcrumb** cần thay đổi ở hai file dùng chung: `lib/page-chrome.tsx` `setLeaf(name, rename?)` / `useCrumbs(name, rename?)` và `pages/shell.tsx` (`RenameCrumb`: bấm thành ô nhập, Enter hoặc rời ô để lưu, Esc bỏ). Trang nào không truyền `rename` thì không đổi gì. `components/ui/select.tsx` thêm `searchable?: boolean` (mặc định như cũ: tìm khi quá `SEARCH_FROM` mục); ô chọn của automation đều bật.
6. **Chỉ một chỗ báo trạng thái:** công tắc "Đang chạy / Tạm dừng"; bản nháp hiện chip "Nháp" cạnh breadcrumb (`useLeafChip`); "Có thay đổi chưa phát hành" là chip riêng bên trái công tắc. Tab "Đã phát hành" gộp vào "Phiên bản" (bản đang chạy có chip "Đang chạy").
7. **Ô chữ có chip biến** (`variables.tsx` `ChipField`): ô `contentEditable="plaintext-only"` có chip không sửa được; giá trị lưu vẫn là chữ `{bước.đường.dẫn}` (không đổi định dạng lưu). Nút `{ }` mở cây "Tên bước › Trường" có tìm kiếm. Nút `{ }` là `<span role="button">`, không phải `<button>`: ô nằm trong `<label>` của `Field`, và bấm vào chữ của label sẽ chuyển click tới nút đầu tiên, tự mở danh sách (lỗi đã gặp).
8. **Điều kiện** là từng khối "Trường – so sánh – Giá trị", "Thêm điều kiện", chọn "Tất cả điều kiện đúng / Một điều kiện đúng" khi có từ hai khối; "Dùng công thức/Dùng bộ lọc" ở góc. **Giá trị cột của Thêm/Sửa dòng** là ô giá trị hoặc công thức (`{mode:"fixed",value}` / `{mode:"formula",formula}` đúng `ValueSpecSchema`); bản nháp cũ có chữ trần vẫn đọc được như giá trị cố định.
9. **Canvas:** thẻ rộng 300, số bước theo thứ tự vẽ, chấm đỏ + tooltip khi thiếu cấu hình, "+" sáng khi bảng chọn bước đang mở, chọn bước mở ở bảng phải 380px (Thiết lập · Kiểm tra). Luồng dài không thu nhỏ dưới 0,6: vừa chiều ngang và hiện phần đầu luồng. Chạy thử: dải "Chạy thử · Không lưu dữ liệu · <kết quả> · Đóng chạy thử" nằm trên canvas (không đè lên thẻ), thẻ tô xanh/đỏ/xám, bảng phải mở tab Kiểm tra (đầu vào, đầu ra dạng bảng "Trường – Giá trị", nút "Xem JSON"; lỗi là một câu, JSON nằm sau "Chi tiết kỹ thuật"). Khoá JSON hiện tên cột; thời gian ISO hiện theo giờ địa phương.
10. **Cài đặt** theo kiểu danh sách của V1 (nhóm Chung, Chạy, Giới hạn, Báo lỗi; chú thích dài là tooltip ở dấu ?) và **tự lưu** sau 0,7 giây (chữ "Đã lưu"); bỏ nút "Lưu cài đặt".
11. **Không hỏi bảng người dùng không đọc được:** `useLookups` chỉ gọi `GET /tables/<id>` cho bảng có trong danh sách Datahub của người xem, hoặc khi automation là của cây Deal (bảng Deals, Đợt thanh toán không nằm trong danh sách Datahub). Bảng khác hiện "bảng không xem được" (nếu không, console có 404 và test `Session.check` đỏ). Danh sách chỉ mô tả trigger của mỗi bản nháp nên chỉ hỏi bảng của trigger.
12. **Thiếu ở server, web chưa làm được (báo Opus):** (a) `reason` của lượt dùng mã bước ("Bước n4") khi nhãn bước rỗng, nên dùng tên trong danh mục; (b) lượt chưa có tên dòng nên câu sự kiện chỉ nói "Có dòng mới ở <bảng>" (muốn "Dòng ACME được thêm" cần server trả tên dòng); (c) `ConnectionBrief` không có ngày tạo và số automation đang dùng: số dùng web tự đếm từ bản nháp (tối đa 200 automation), ngày tạo chưa hiện; (d) lượt chưa có số bước đã chạy nên bảng Lượt chạy không có cột "Số bước"; (e) nhãn tiếng Việt cho thao tác (mục 2).
13. **Chưa làm / ghi nhận:** điện thoại bỏ (Dương); chỉ đọc (không "+", không ⋯, không Phát hành) áp khi người xem không sửa được hoặc màn hẹp dưới 1024px; ảnh chụp trường hợp xấu nhất dùng luồng 55 bước (không phải 60), 500 lượt, 3 tầng nhánh, tên 120 ký tự.

### Opus rà ảnh 13F-B (13/12) → việc 13F-C

Bản 13F-B đạt hướng (câu tiếng người, chip biến, panel Thiết lập/Kiểm tra, thẻ trigger). Còn phải sửa trước khi đưa Dương:
**Server** (một nơi tính, web chỉ đọc; trả lời các điểm 1–6 13F-B hỏi):
1. `node_catalog`: mỗi thao tác của "Gọi thao tác" có `label` và `group_label` tiếng Việt (lấy từ nhãn menu/registry); nhãn nhóm node theo `module13-giao-dien.md` mục 1. Web bỏ tự suy.
2. `reason` của lượt dùng tên bước (nhãn hoặc tên loại node tiếng Việt), không dùng mã node.
3. Đầu ra trigger dòng/deal có `row_title` (giá trị cột chính); lượt chạy trả câu sự kiện để web hiện "Dòng **ACME** được thêm".
4. `AutoSummary` có `trigger: {type, config}` của bản đang chạy (hoặc nháp nếu chưa phát hành); web bỏ tải từng bản nháp.
5. `ConnectionBrief` có `used_by` (số automation) và `created_at`.
6. `RunOut` có `steps_done`/`steps_total`; bảng Lượt chạy thêm cột Số bước.
7. `attention.list` **gộp** lượt lỗi cùng automation + cùng bước + cùng mã lỗi thành một mục có `count` và lượt mới nhất (Tổng quan đang lặp 5 thẻ giống hệt). "Chạy lại" trên mục gộp chạy lại mọi lượt trong nhóm (có xác nhận số lượt); "Đánh dấu đã xử lý" áp cả nhóm.
**Web:**
8. Luồng lớn: không thu nhỏ cho vừa khi chữ dưới 80%; mở ở 100% neo thẻ trigger trên cùng, cuộn để xem. Mở/đóng panel giữ thẻ đang chọn trong khung; nút zoom không đè thẻ (chừa lề).
9. Nút Phát hành: không có thay đổi chưa phát hành thì thành chữ "Đã phát hành" mờ; có thay đổi thì nút chính + chấm.
10. Hộp tạo: bỏ cụm trong ngoặc mang tính kỹ thuật ("theo nghĩa, không theo tên", "bỏ qua việc riêng tư", "vào thùng rác"…); mỗi mô tả một câu ngắn.
11. Danh sách: ẩn cột Loại khi người xem không có automation của cây.
12. Thẻ Mẫu dùng icon nhóm của trigger mẫu.
13. Chụp và tự xem thêm: người **không phải chủ cây** mở automation của cây (chỉ xem thật, không phải màn hẹp), Tổng quan người dùng chưa có automation, Cần xử lý đã gộp, Kiểm tra bước có giờ.

## 13F-C hoàn thiện giao diện Automation (13/12, Sonnet; 13 điểm Opus rà 13F-B)

Server (mọi số và câu tính một nơi, web chỉ in):
1. Nhãn thao tác: không viết tay 358 nhãn; `operationLabel` lấy mệnh đề đầu của `summary` (cắt 70 ký tự). Nhóm lấy từ `ai.menu` ("none" thành "Khác", "by_target" thành Datahub). Nhãn nhóm node là tiếng người (Khi nào chạy, Điều kiện và lặp, Dữ liệu...).
2. Lý do lỗi dùng tên bước (`stepName`: nhãn đặt, rồi nhãn loại node, rồi id). Lỗi zod đổi sang tiếng Việt (`viIssue`) ở kiểm tra phát hành và lúc chạy.
3. Đầu ra trigger có `row_title` (cột vai trò `ten_cong_ty`, không có thì cột text đầu có giá trị, cắt 80 ký tự). Câu sự kiện của lượt do `eventSentence` dựng ("Dòng ACME được thêm", "Webhook lúc 09:12 ngày 12/12"...).
4. `AutoSummary.trigger` lấy từ bản phát hành, chưa có thì bản nháp; danh sách không còn tải từng bản nháp.
5. `ConnectionBrief.used_by` (đếm automation có node dùng kết nối, tính trên bản nháp) và `created_at`.
6. `RunOut.steps_done` (số node khác nhau đã Xong) / `steps_total` (số node của phiên bản chạy); cột "Số bước".
7. `attention.list` gộp theo automation + node lỗi + mã lỗi; thêm `retry_many` / `dismiss_many` (tối đa 1.000 id, `aiAllowed` false, lượt xung đột hoặc không thấy tính vào `skipped`). Trường `runs` cũ bỏ; web và `shell.tsx` (đếm chuông) đổi sang `groups`.
- `template.list` thêm `trigger_type` để thẻ mẫu dùng đúng biểu tượng trigger.

Web:
8. Canvas: không thu nhỏ dưới 80%; mở ở 100% neo vào trigger (luồng nhỏ vừa khung thì căn giữa); bật/tắt panel giữ zoom và y, chỉ căn lại x; node đang chọn được đưa vào khung bằng dịch dọc tối thiểu; nút zoom không đè thẻ.
9. Nút Phát hành: không có thay đổi chưa phát hành thì hiện chữ nhạt "Đã phát hành"; có thay đổi thì nút chính kèm chấm (`auto-unpublished`). Bỏ Badge cảnh báo.
10. Hộp Tạo: bỏ ngoặc kỹ thuật, mỗi mô tả một câu ngắn. 11. Cột "Loại" ẩn khi người xem không có automation của cây. 12. Thẻ mẫu dùng biểu tượng nhóm trigger.
13. Ảnh chụp tự xem: Tổng quan, Cần xử lý gộp (và hộp xác nhận chạy lại cả nhóm), Lượt chạy có "Số bước", Kiểm tra bước có giờ, hộp Tạo, Mẫu, Kết nối, canvas lớn (55 node).
- Phát hiện: "người không phải chủ cây mở automation của cây ở chế độ chỉ xem" không xảy ra: server trả 404 cho ai không phải Admin hay chủ cây (`canManage`, `visibleSql`). Chỉ xem thật chỉ có ở màn hẹp (dưới 1024). Ảnh `m-tree-notowner` là màn 404 chung (đang hiện khung tải khi chụp). Nếu Dương muốn người khác xem được thì đó là đổi quy định quyền: cần Opus và Dương quyết.
- Tiện thể sửa: nhãn trường `notify.send` và vài trường kỹ thuật trong `schema-form.tsx` (action, object_type, mandatory, group...).

### Opus quyết sau khi đóng 13F, Dương đồng ý 13/12: 13G hàng đợi công bằng

Dương hỏi "4 lượt chạy" và "8 làn trên 4 vCPU". Chốt: **không nâng làn**. 4 làn nội bộ đủ cho quy mô hiện tại (đo 78 lượt/giây). Sửa cách xếp hàng:
1. **Chia lượt công bằng:** lấy việc xoay vòng theo automation (không theo thứ tự tới trước), để một automation dồn hàng nghìn lượt không chặn automation khác. Vẫn giữ tuần tự cùng automation + cùng bản ghi.
2. **Làn HTTP riêng 2 làn:** bước `http.request` chạy ở làn riêng; trong lúc chờ mạng **không giữ kết nối DB** (lấy kết nối chỉ khi ghi kết quả). 4 làn nội bộ không bị bước HTTP chậm/treo chiếm.
3. Pool DB worker giữ 10; nhóm luồng JS 2. Ba số (làn nội bộ, làn HTTP, luồng JS) là cài đặt Admin chỉnh được.
4. **Đo giả định 4 vCPU** (Dương yêu cầu): máy dev 8 lõi, không có Docker. Dựng Postgres riêng (initdb ở thư mục tạm, cổng riêng) và giới hạn CPU tổng của Postgres + api + worker ≈ 4 lõi (`cpulimit`), kèm `UV_THREADPOOL_SIZE=4`. Ghi rõ đây là giả lập gần đúng; số thật đo lại trên VPS bằng cùng script.

### 13G: hàng đợi công bằng, làn HTTP riêng, đo giả định 4 vCPU (Sonnet, 13/12)

**Quyết định khi code**
1. **Chia lượt công bằng bằng "vòng" trong bộ nhớ của vòng lặp** (không migration). `claimRun(db, lane, round)`: lấy lượt cũ nhất của automation chưa có lượt trong vòng; hết automation chưa có lượt thì xoá vòng, lấy lượt cũ nhất. Hàng rỗng: một truy vấn như trước (vòng rỗng thì không có truy vấn thứ hai). Một automation duy nhất: mỗi lần lấy tốn thêm một truy vấn quét (đo ở 5.000 lượt xếp hàng: không thấy chậm). Không truyền `round` thì thứ tự cũ (tới trước lấy trước). Tuần tự cùng automation + bản ghi và `SKIP LOCKED` giữ nguyên.
2. **Làn HTTP = hai hàng đợi trong cùng bảng**, đánh dấu bằng `state.lane = 'http'`. Lượt ở làn nội bộ tới bước `http.request` (chạy thật) thì **chuyển làn**: ghi `queued` + `lane=http`, nhả làn nội bộ ngay (các bước đã xong nằm trong `state.out`). Làn HTTP lấy lượt, đi lại tới bước HTTP (các bước trước lấy từ `state.out`, không chạy lại), chạy bước HTTP, ghi kết quả vào `state.out`, rồi chuyển về làn nội bộ (xoá `lane`). Lý do chọn: không giữ chỗ trong bộ nhớ khi chờ làn (số lượt đang "chờ làn" không bị chặn bởi bộ nhớ hay nhịp tim 10 phút), khôi phục sau worker chết dùng sẵn `resumeStaleRuns` (`lane` còn nguyên). Lượt giữ `created_at` nên vẫn đứng đúng chỗ theo tuổi. Bước HTTP lỗi với Khi lỗi "bỏ qua": ở làn HTTP ghi `{error}` vào `state.out` để không chạy lại. Đầu ra HTTP quá 200 KB không lưu được thì lượt chạy tiếp ở làn HTTP (không chuyển lại, tránh vòng lặp). Chạy thử (`mode: test`) và `executeRun` gọi thẳng không qua vòng lặp: `processQueuedRuns` lấy cả hai làn, trả số lượt (mỗi lượt đếm một lần).
3. **Không giữ kết nối DB khi chờ mạng:** `executeRun` không bọc transaction, `safeFetch` chạy giữa hai truy vấn; test đếm `pool.totalCount - idleCount` trong lúc hai cuộc gọi treo: nhỏ nhất 0.
4. **Cài đặt Admin (`registerSettings`):** `automation.max_concurrent` (làn nội bộ, 4, giữ khoá cũ), `automation.http_lanes` (2, 1–8), `automation.js_threads` (2, 1–4). Vòng lặp đọc lại sau tối đa 5 giây; luồng JS đổi bằng `JsPool.setSize` (thêm ngay, bớt khi rảnh). Pool DB worker giữ 10. `startAutomationLoop` nhận số (cũ) hoặc `{internal, http, js}`.
5. **Chỉ cho test tải:** worker đọc `AUTOMATION_LOAD_ALLOW_LOCAL_HTTP=1` (bỏ qua khi `NODE_ENV=production`) để bước HTTP gọi được máy chủ giả ở 127.0.0.1.

**Test:** `apps/api/test/automation-lanes.test.ts`: (1) 2.000 lượt của A xếp hàng, 1 lượt của B tới sau: B được lấy ở lượt thứ nhất hoặc thứ hai; (2) hai cuộc gọi treo chiếm hai làn HTTP, 6 lượt nội bộ vẫn xong, hai lượt HTTP còn lại xếp ở hàng HTTP, nhỏ nhất số kết nối đang dùng = 0, thả ra thì cả 4 lượt HTTP xong; (3) lượt dở ở bước HTTP (worker chết) được lấy lại, bước trước không lặp, gọi HTTP đúng một lần.

**Đo giả định 4 vCPU** (giả lập bằng `cpulimit` trên máy dev 8 lõi, không phải VPS thật): Postgres 17 riêng (`initdb`, cổng 5499), `cpulimit`: Postgres 200% (`-i`), worker 100% (`-i`), tiến trình api của test 100%; `UV_THREADPOOL_SIZE=4`; làn 4 nội bộ + 2 HTTP + 2 luồng JS. CPU đo được (mỗi 5 giây): Postgres đỉnh 162%, worker đỉnh 90%, api đỉnh 21%, tổng đỉnh 261% (trong giới hạn; worker chạm gần trần khi xả hàng). Lệnh: `TEST_ADMIN_URL=postgres://<user>@localhost:5499/postgres TEST_DB_NAME=soe_hub_test_auto4 UV_THREADPOOL_SIZE=4 LOAD_CPULIMIT_API=100 LOAD_CPULIMIT_WORKER=100 LOAD_CAP=100000 LOAD_SCENARIOS=a,b,c pnpm exec vitest run -c vitest.load.config.ts` (Postgres giới hạn bên ngoài: `cpulimit -l 200 -i -p <pid postmaster>`).

| Kịch bản | Số đo | Mục tiêu |
| --- | --- | --- |
| (a) 5.000 dòng x 10 automation | 5.000 lượt đều xong, xả hết 30 s sau lượt ghi hàng loạt (166 lượt/s); trickle sự kiện→bắt đầu p95 0,98 s (13F-A: 0,98 s); lệnh người dùng p95 đọc 14 ms, ghi 22 ms lúc xả (rảnh: 23 / 28 ms) | không mất lượt: đạt |
| (b) 1 automation dồn 5.000 lượt + 5 automation 1 lượt/giây, 40 s | 200/200 lượt của 5 automation xong; sự kiện→bắt đầu p95 **1,05 s** (lần 2: 1,05 s), chờ trong hàng p95 0,01 s; 5.000 lượt dồn đều xong (62–69 s); lệnh người dùng p95 so với lúc rảnh: đọc 1,01 / 0,94, ghi 1,11 / 0,99 | p95 < 2 s: **đạt**; chậm không quá 20%: đạt; mất lượt 0 |
| (c) endpoint treo 10 s, 1 automation gọi liên tục (1 lượt/giây, 30 s) + 3 automation nội bộ | 90/90 lượt nội bộ xong; sự kiện→bắt đầu p95 **1,02 s** (lần 2: 1,00 s), **chờ trong hàng p95 0 s**; lệnh người dùng p95 so với lúc rảnh: lần 1 đọc 1,47 ghi 1,69, lần 2 0,94 / 0,94 (rảnh sau tải: 8,9 / 12,2 ms, cùng mức); 30/30 lượt HTTP có kết quả (2 xong + 28 lỗi do quá 10 s của `safeFetch`), không mất | p95 < 1 s: **không đạt đúng 1,00–1,02 s** (xem dưới) |

**Chưa đạt (c), báo Opus:** sự kiện→bắt đầu p95 = 1,00–1,02 s, mục tiêu < 1 s. Phần chờ trong hàng (lượt tạo → bắt đầu) là 0 s: làn HTTP treo không ảnh hưởng lượt nội bộ. Phần còn lại là nhịp đọc outbox của worker (`WORKER_OUTBOX_POLL_MS` mặc định 1000 ms): ngay cả khi hệ thống rảnh (13F-A trickle) p95 cũng 0,98 s. Không nới ngưỡng; chỉ có thể đạt bằng đổi nhịp outbox hoặc đánh thức bộ chuyển sự kiện (ngoài phạm vi 13G). Lần 1 của (c) lệnh người dùng chậm hơn 47–69% nhưng p95 chỉ 7→10 ms và lần 2 là 0,94: nhiễu của giới hạn CPU (tiến trình bị dừng/chạy lại), không lặp.

### Opus rà 13G (13/12)

Kịch bản (c) p95 sự kiện→bắt đầu 1,00–1,02 s, mục tiêu < 1 s. Thời gian chờ trong hàng của lượt nội bộ là **0 s**: làn HTTP treo không ảnh hưởng gì; phần ~1 s là nhịp đọc outbox 1 giây của worker, có cả lúc rảnh (0,98 s). Mục tiêu "< 1 s" của (c) đặt sai thước đo (đo cả nhịp outbox, không đo riêng ảnh hưởng HTTP). Chấp nhận (c) theo thước đo đúng là "chờ trong hàng = 0". Không đổi nhịp outbox (phần dùng chung Module 0, lợi nhỏ). Mục tiêu thiết kế 8.7 (p95 < 2 s) vẫn đạt.

## 13H danh sách và builder Automation làm lại (16/12/2026, theo mockup Dương duyệt)

Mockup: artifact "SoE Hub · Mockup Automation" (thread Mockup lại trang Automation và builder). Dương chốt 16/12: câu tóm tắt luồng và gợi ý sửa lỗi **ghép theo mẫu câu và theo mã lỗi**, không gọi AI (hub không có sẵn model).

- **Bỏ trang Tổng quan và Cần xử lý.** Dải mục còn Automation, Lượt chạy, Mẫu, Kết nối; số đếm Cần xử lý chuyển lên mục Automation. Phần "Cần bạn xử lý" nằm đầu trang danh sách (dùng lại `FailedCard`, `PausedCard`). Link cũ `/automation/tong-quan`, `/automation/can-xu-ly` chuyển về `/automation` (`moved` ở `router.tsx`). **Đảo lại được:** khôi phục `overview.tsx` và `AttentionPage` từ commit trước 13H, hai route `lazyPage`, hai mục trong `nav.tsx`.
- **Danh sách:** nhóm theo loại (Quản lý Deal trước, Cá nhân sau) khi xem tất cả và có cả hai loại; mỗi dòng: câu trigger + số bước, dải 20 lượt gần nhất, cột "Tình hình", công tắc có chữ Đang chạy/Tạm dừng; nháp có nút "Tiếp tục dựng"; danh sách trống hiện 4 mẫu.
- **Server tính, web chỉ đọc:** `automation.list` thêm `recent_runs` (20 lượt gần nhất, cũ trước, bỏ lượt không khớp) và `fail_streak` (số lượt lỗi liên tiếp tính từ lượt mới nhất, `failStreak` ở `index.ts`). Cột Tình hình (`healthOf` ở `list.tsx`) chỉ chọn câu từ các số đó, theo thứ tự: tạm dừng (tự dừng hay tay) → lỗi liên tiếp → lỗi 24 giờ → chạy tốt → chưa chạy.
- **Gợi ý sửa lỗi theo mã:** `fixHint(error)` ở `packages/shared/src/automation-hints.ts` trả câu tiếng Việt cố định và một hành động (`setup`, `connections`, `settings`, `retry`, `none`). Server gắn `hint` vào bước lỗi của `run.get`, `draft.test` và vào nhóm của `attention.list`. `need()` ở `steps.ts` ném `missing_value` kèm `details.field` (nhãn tiếng Việt) thay cho lỗi chung. Thêm mã lỗi mới thì thêm câu ở `automation-hints.ts` (mã lạ rơi về câu chung).
- **Builder:** thẻ "Luồng này làm gì" (`story.tsx`, `storyOf` đi cây từ trigger bằng `describeNode`, mỗi nhánh một dòng, nhánh rỗng ghi "không làm gì"; bấm dòng thì nhảy tới bước), thu gọn được, tự gập khi panel bên phải mở để không che bước đầu; ghi chú "Đang chạy bản N · có thay đổi chưa phát hành" cạnh công tắc; thanh chạy thử gọi tên bước lỗi kèm thông báo lỗi, nút "Xem bước lỗi" và "Chạy lại" (dùng lại mẫu vừa chọn); tab Kiểm tra của bước lỗi có hộp "Cách sửa" với nút theo hành động.
- Không đổi: `shell.tsx` (badge menu trái vẫn trỏ `/automation`; hai đường dẫn cũ còn trong regex nhưng đã chuyển hướng nên vô hại), không migration.
- Kiểm: vitest `automation-hints`, `automation-13fc`, `automation-test-run`, `automation-story` (web), `openapi`; e2e desktop `automation-runs`, `automation-flows`, `automation-builder` (16 pass; phone bỏ qua theo thiết kế); ảnh danh sách, danh sách trống, builder, chạy thử lỗi.

## 13I (16/12/2026): Automation theo mockup v1.1 (Dương duyệt giao diện)

Mockup: `design/SoE HUB_giao dien v1/mockups/mockup-automation-v1.1.html` (Danh sách, Builder, Chạy thử, "Vì sao thiết kế thế này"); ảnh ngoài repo: `../SoE_hub_mockup_shots/auto-1..3.png`.

- **Danh sách:** "Cần bạn xử lý" dạng thẻ (đã có dữ liệu `automation.attention.list`/nhóm lỗi), chia hai nhóm "Quy trình Quản lý Deal" và "Của tôi", mỗi dòng có chuỗi bước dạng chip (Khi… → … → …, "+N bước") lấy từ cùng nguồn câu của thẻ "Luồng này làm gì" (`story.tsx`, một nơi), dải lọc có "Có lỗi", số "N lượt trong 24 giờ · X% chạy tốt" (server tính, một nơi), nút "Nhập JSON" (lệnh `automation.automation.import` đã có), "Bắt đầu nhanh từ mẫu" (`automation.template.list`).
- **Builder:** top bar nút chữ "Chạy thử", "N chỗ chưa điền" (từ `publish_check`), "Phát hành thay đổi"; dòng "Đang chạy bản N · có thay đổi chưa phát hành"; thẻ "Luồng này làm gì" gọn (một đoạn câu, dòng trạng thái lỗi); ô "Chèn dữ liệu" hiện giá trị mẫu của dòng mẫu đang chọn; chạy thử tô kết quả lên từng bước (xanh chạy, đỏ lỗi, xám không chạy kèm lý do), panel "Kiểm tra" có "Cách sửa" với nút "Áp dụng" cho gợi ý có bản sửa xác định, "Bước này đã định làm", "Deal mẫu đang dùng", "Thử lại bước này".

### 13I-1 danh sách (16/12/2026), quyết định khi code
- **Số 24 giờ ở một nơi:** lệnh `automation.automation.health` (GET `/automation-health`) trả `runs_24h`, `failed_24h`, `ok_percent` = xong / (xong + lỗi); chỉ tính automation người xem thấy (`visibleSql`); lượt "không khớp" và lượt bỏ qua không vào tỉ lệ. Web chỉ in (`useHealth`). Test `automation-13i.test.ts` (người khác cây không bị đếm).
- **Chuỗi bước trên dòng:** `automation.list` thêm `steps` (tối đa 2 bước sau trigger, theo thứ tự luồng chạy, nhánh đầu trước; `flowOutline` ở `index.ts`), lấy từ bản đang chạy (chưa phát hành thì từ nháp). Web ghép câu bằng `describeNode` (cùng nguồn với `storyOf`) qua `useChains` (`trigger-sentences.ts`); "+N bước" = `node_count` − 1 − số bước đã hiện. Thay `useTriggerSentences`.
- **"Còn N ô chưa điền":** `fill_gaps` = số lỗi của `checkFlow` cho nháp chưa phát hành (null khi đã phát hành hoặc không có bước nào). Tính khi gọi `list` (tối đa 200 dòng, `checkFlow` không đụng DB).
- **"Mẫu của cây":** không có cờ lưu trong DB (không migration); `from_sample` = automation Quản lý Deal có tên trùng một tên trong `SAMPLE_NAMES` (`samples.ts`). Đổi tên mẫu thì mất huy hiệu. Đổi sang cờ lưu thật thì cần migration (hỏi Opus).
- **"Lần tới …":** `next_run_at` chỉ cho automation đang chạy có trigger `trigger.schedule` (`nextScheduleRun` ở `maintenance.ts`, giờ Việt Nam). Trigger theo ngày hẹn của cột (`date_offset`) chưa có "Lần tới" vì phụ thuộc dữ liệu từng dòng; mockup có hiện, dời nếu Dương cần.
- **Có lỗi** (bộ lọc và số) = đã phát hành và `healthOf` ra tông đỏ hoặc cam (lỗi liên tiếp, lỗi 24 giờ, tự tạm dừng). Bộ lọc "Tạm dừng" bỏ khỏi dải theo mockup (URL `status=paused` vẫn lọc đúng).
- **Thẻ "Cần bạn xử lý"** làm lại theo mockup: nhóm lỗi thêm `first_at` ("Lỗi N lần, lần đầu lúc …"); nút "Xem N lượt lỗi" mở danh sách lượt chạy lọc theo automation và trạng thái lỗi; thẻ tạm dừng có "Xem lượt chạy" và "Bật lại". Giữ nút "Đã xử lý" (testid `attention-dismiss`) vì e2e và chức năng cũ dùng.
- **Số lỗi đỏ trên icon Automation ở thanh trái** đã có từ trước (`shell.tsx` `attnCount`, cùng nguồn `automation.attention.list`), không đổi.
- **Lần tới…** cho trigger theo cột ngày (`date_offset`) dời; "Mẫu của cây" nhận theo tên (Opus đồng ý 16/12).

### 13I-2 builder và chạy thử (16/12/2026), quyết định khi code
- **Giá trị mẫu ở "Chèn dữ liệu"** lấy từ kết quả chạy thử gần nhất (`lastRun`, giữ lại sau khi đóng băng chạy thử), tra theo `node_id` + đường dẫn trong `output` của bước (`valueAt`); chưa chạy thử lần nào thì không hiện giá trị. Bước chưa có đầu ra ghi "không có dữ liệu". Không đọc dòng mẫu riêng, không tính lại ở web.
- **Bước lỗi lưu `input` = cấu hình đã điền biến** (`resolveDeep(node.config, data)`, một nơi ở `runner.ts`, áp cả lượt thật): "Bước này đã định làm" đọc từ đó, ô trống tô đỏ. Nhãn dòng lấy từ `labelOf` của form; mã list/bảng/người đổi thành tên qua `Lookups`.
- **Gợi ý sửa lỗi thành danh sách** (`FixHint.suggestions`, `text`/`action` giữ cho danh sách khác). Bản sửa xác định duy nhất hiện có: `apply: "skip_on_error"` (đặt "Bỏ qua, đi tiếp" cho bước, chỉ khi bước có chọn "Khi bước này lỗi") cho lỗi `missing_value`. Không có cấu hình "giá trị dự phòng" nên không làm "Giao cho Manager khi Leading trống" như mockup; gợi ý "Thêm bước Điều kiện" chỉ là lời khuyên.
- **Dòng kết quả dưới thẻ** (`trialOf`): trigger "Deal X"/"Dòng X"; điều kiện "Đúng/Không đúng, đi nhánh …" (không in phép so sánh như mockup "820 triệu ≥ 500 triệu": cần server mô tả điều kiện, dời); bước không chạy: "Không đi nhánh này", "Không chạy vì bước N lỗi", "Chưa chạy".
- **Thẻ "Luồng này làm gì"** là một đoạn câu (`storyParagraph`, cùng câu của `describeNode`); bỏ danh sách dòng bấm nhảy tới bước và nút gập (testid `flow-story-line`, `flow-story-toggle` bỏ: e2e R17-E sửa theo). Nút "N chỗ chưa điền" bấm là chọn bước thiếu đầu tiên (bỏ popover `check-list`).
- **Khi bước này lỗi:** Dừng lượt chạy / Bỏ qua, đi tiếp (giữ "Thử lại" cho bước thử lại được). "Deal mẫu đang dùng" gọi chung là "Dữ liệu mẫu đang dùng" (tên dòng mẫu + bảng), "Đổi mẫu" mở hộp Chạy thử.
- **Cỡ chữ** chỉ dùng lớp theme (`text-xs` 12, `text-sm` 13, `text-base` 15; không `text-[Npx]`), theo Opus 16/12; đã sửa cả `list.tsx`, `chain.tsx`, `attention.tsx` của 13I-1 (13→`text-sm`, 15→`text-base`, 11→`text-xs`), độ đậm bản in `font-semibold` → `font-medium`.

### 13I-3 sửa theo ảnh (16/12/2026), quyết định khi code
- **Tên thật trong câu mô tả:** nguyên nhân "so với cột … ở …" là web đọc bảng Deals của cây bằng `GET /tables/:id` (404 với người không có bảng đó, kể cả Admin). Thêm lệnh `automation.automation.table_names` (server đọc tên bảng, cột, chỉ cho bảng được nhắc trong nháp hoặc bản đã phát hành của một automation người xem thấy; mã khác bỏ qua). `useLookups` dùng nó trước, rồi Datahub của người xem; list/mẫu/form/kết nối mà người xem không có quyền (403) ghi "một list", "một mẫu"… thay vì "…" mãi.
- **Mẫu câu:** trigger theo cột ngày: "Khi còn 3 ngày tới ngày dự kiến chốt", "Khi đã qua 1 ngày kể từ ngày bắt đầu", "Đúng ngày …" (+ ", lúc 08:30 và N mốc nữa" ở thẻ bước; chip chỉ thêm "(N mốc)"). Chế độ `brief` (chip và đoạn story): điều kiện một phép so sánh đọc "Giá trị từ 500 triệu" (từ/trên/dưới/tối đa/là…), số tròn từ 1 triệu đọc "500 triệu", "1,5 tỷ".
- **Chip danh sách:** trigger = câu brief; bước = tên người đặt nếu có (và không phải điều kiện), điều kiện luôn đọc điều kiện, còn lại câu brief; mũi tên "→" giữa trigger và bước, "·" giữa các bước; chip dài cắt kèm tooltip.
- **Đoạn "Luồng này làm gì" (`storyBrief`):** nhánh "Nếu không" dẫn tới điều kiện khác (thang điều kiện) gộp thành một câu: "Nếu một trong 3 điều kiện đúng thì …" khi các nhánh làm giống nhau, hoặc "Xét lần lượt N điều kiện: A (k nhánh); B", rồi "Nếu không điều kiện nào đúng, …". Thẻ rộng 260px, tối đa 6 dòng, "Xem thêm"/"Thu gọn". Canvas canh hình bên phải thẻ khi canvas rộng ≥ 292+560px (hẹp hơn thì thẻ đè như trước). Bỏ `storyOf`, `storyParagraph` và test của chúng (thay bằng test `storyBrief`).
- **Dòng đỏ trên thẻ bước:** thay chấm đỏ; chữ "<Tên trường> chưa điền" (tên theo `labelOf`) hoặc thông báo của server kèm tên trường; tooltip gộp mọi lỗi. Testid `node-issue` giữ.
- **Nhãn mặc định bằng mã bước** ("n1", "t1" ở mẫu và nháp mẫu của cây): `samples.ts`, `templates.ts` không đặt nhãn = mã nữa (nhãn rỗng, thẻ hiện tên loại bước); dữ liệu đã tạo còn nhãn = mã thì web coi như chưa đặt tên (`stepName`, chip).
- **Chưa làm:** "Khi có deal mới ở Deals" (chip biết bảng là bảng Deals để nói "deal"): để câu "Khi có dòng mới ở <bảng>"; hỏi Dương nếu cần.

### 13I-4 builder theo mockup (16/12/2026), quyết định khi code
- **Bố cục:** builder tràn mép (`-mx -my` như trình sửa form), canvas không khung viền, không lề; thẻ bước 280×88 + dải chân trong thẻ (dòng đỏ thiếu cấu hình, kết quả chạy thử) nên thẻ có dải cao hơn 32px, `ROW_GAP` 80. Menu "•••" luôn hiện; node chọn viền primary + ring; panel phải và danh sách bước phẳng, chỉ viền trái. Các tab khác của builder (Phiên bản, Lượt chạy, Cài đặt) bọc lề riêng. Chip "Đã lưu HH:mm" dùng chip lưu chung của top bar (tiền tố "Đã lưu"). Zoom một hàng "− 100% + ⤢" (`ZoomBar`, thay `Controls`). Nhánh chạy thử không đi nét đứt, nhánh đã đi xanh.
- **Bảng Deals của cây (Opus quyết):** nhận diện qua template Deals: bảng có `template_id` trỏ tới `dh_templates` có `role_set = 'deals'`, `kind = shared`, `scope = tree`. `automation.automation.table_names` thêm `deal_tree` (tên Manager chủ template, null với bảng khác). Web: `Lookups.dealTree`; trigger "dòng mới" của bảng đó đọc "Khi có dòng mới ở bảng Deals của cây <Manager>", chip/story "Khi có deal mới", tiêu đề thẻ "Có deal mới" (`stepName(node, catalog, lk)`).
- **Chạy thử, điều kiện:** bước `logic.condition` kiểu `rules` giờ ghi `input.condition` = điều kiện đã điền giá trị (một nơi ở `steps.ts`); web đọc ra dòng "Đúng: 820 triệu ≥ 500 triệu" / "Không đúng: 300 triệu, cần ≥ 500 triệu" (`comparisonOf` ở `trial.ts`); công thức hoặc nhiều luật giữ câu cũ "Đúng, đi nhánh Nếu đúng". Tab "Lượt chạy" nhấn "Xem" ở thẻ "Luồng này làm gì" lọc `status=failed`.
- **Chèn dữ liệu:** nhóm trigger lên đầu, rồi các bước gần nhất; ô tìm có chữ "Esc". "Khi bước này lỗi" chỉ hiện "Thử lại" khi bước thử lại được.
- **Không làm:** huy hiệu số việc ở mục Automation trên thanh trái đã có từ trước (`shell.tsx` `attnCount`), không đổi. Admin không đọc được dòng của bảng Deals nên không chọn dòng mẫu để chạy thử ở đó (hạn chế của quyền, chạy thử bằng webhook mẫu hoặc tài khoản Manager).

### 13I-5 tinh gọn trang chi tiết (17/12/2026, Dương), quyết định khi code
- **Tab chỉ còn Luồng và Lượt chạy.** Phiên bản và Cài đặt là `Modal` dùng chung (`fixedHeader`, cuộn trong hộp; Phiên bản `max-w-5xl`, Cài đặt `max-w-2xl`), mở từ menu "•••" (testid `menu-versions`, `menu-settings`) hoặc bấm dòng "Đang chạy bản N · có thay đổi chưa phát hành" (`auto-version-note`, nay là nút). Link cũ `?tab=versions|settings|phien-ban|cai-dat` mở tab Luồng kèm popup rồi xoá tham số tab. Gợi ý "Mở Cài đặt" trong panel mở popup. Khôi phục bản đóng popup và về tab Luồng. 375px: popup là tấm trượt từ đáy, tối đa 90% chiều cao (Modal dùng chung), giữ như vậy (Opus chốt 17/12, đúng kiểu app, không đổi phần dùng chung).
- **Hết nhảy màn hình:** nguyên nhân là `FilterCard` tự đưa dải lọc lên dải ngay dưới top bar (portal), nằm TRÊN thanh tab, nên tab Lượt chạy có thêm một dải. `FilterCard` thêm `inline`: dải lọc của tab Lượt chạy trong builder nằm ngay dưới thanh tab, trong vùng nội dung; thanh tab luôn ở y = 48 (đo ở Luồng, Lượt chạy có và không có lượt). Trang Lượt chạy chung của menu vẫn dùng dải portal. Trong `pages/automation` chỉ `run-list.tsx` và `list.tsx` dùng `FilterCard`; `list.tsx` không có tab con.
- **Trạng thái trống:** khi bộ lọc không ra dòng, `RunsList` hỏi thêm một lượt (limit 1, không lọc, gồm lượt không khớp): không có lượt nào → "Chưa có lượt chạy nào"; có lượt nhưng lọc loại hết → "Không có lượt chạy khớp." + "Xoá lọc".
- **Lỗi cấu hình tại ô (mục 5):** bỏ hộp lỗi đỏ ở đầu tab Thiết lập. `splitIssues` (`schema-form.tsx`, một nơi) chia lỗi của bước theo khoá đầu của `path`: gắn được vào ô thì ô viền đỏ (`Field flag`) và một dòng `text-xs` đỏ dưới ô, câu theo ô ("Chưa chọn bảng", "Chưa điền tiêu đề", "Chưa điền đủ điều kiện" khi lỗi nằm sâu trong ô); câu cụ thể của server giữ nguyên. Chỉ ô cấp cao nhất được tô (lỗi lồng nhau tô cả ô cha). Lỗi không có ô (không `path`, khoá không có trong schema, như "Bước ghi dữ liệu không tự thử lại") dồn vào tab Kiểm tra. Tab Thiết lập có chấm đỏ (`panel-setup-dot`) khi có ô lỗi; tab Kiểm tra có chấm khi bước lỗi hoặc có lỗi dồn sang. Breadcrumb trigger không đánh số: "Khi nào chạy › Có dòng mới". Server không đổi; câu theo ô tạo ở web từ `labelOf`.

### 13I-6 khối Điều kiện gọn lại (17/12/2026, Dương), quyết định khi code
- **Mỗi điều kiện một hàng:** `RulesInput` (`schema-form.tsx`) = [nút "Chọn dữ liệu"] [so sánh] ở hàng trên, ô giá trị ở dòng dưới với nút "{ }" nằm trong ô bên phải (`VarInput inlinePicker`). Ở khổ panel 380px ba ô trên một hàng chỉ còn khoảng 110px mỗi ô (chip bị cắt), nên giá trị xuống dòng dưới, cùng một khối điều kiện (lệch so với bản Opus chốt "một hàng"; nếu Dương muốn một hàng thì phải nới panel). Hàng thứ 2 trở đi có chữ "và"/"hoặc", nút xoá hiện khi rê (luôn hiện trên màn nhỏ). So sánh "trống/không trống" ẩn ô giá trị.
- **Nút "Chọn dữ liệu"** là `VarPicker variant="field"`: mở đúng hộp Chèn dữ liệu (có giá trị mẫu), chọn xong ghi `{id.đường_dẫn}` vào `left` và hiện chip biến (cùng nhãn `varLabel`). `VarPicker` có ba kiểu: `link` (cũ, nổi trên đầu ô), `icon` (trong ô), `field`. Không còn link "Chèn dữ liệu" nổi trong khối này; "Dùng công thức" là một dòng riêng bên phải dưới nhãn (bỏ `-mt-5` đè lên nhãn). Quét 5 automation dev, mọi bước: không có "{ } Chèn dữ liệu" chồng lên nhãn hay link nào ở panel 380px.
- **Lỗi theo hàng:** `splitIssues` nhận path đầy đủ `…rules.<i>.left|right` (thứ server trả, ví dụ `condition.rules.0.left`) vào `rows` (không còn vào ô cha): viền đỏ đúng ô (nút Chọn dữ liệu hoặc ô giá trị) + một dòng dưới ("Chưa chọn dữ liệu để so", "Chưa điền giá trị"); bỏ câu chung dưới "Thêm điều kiện". Tab Thiết lập vẫn có chấm đỏ. Server hiện chỉ báo lỗi ở ô "left"; ô giá trị trống được phép nên không có lỗi ở đó. Kiểu so sánh không còn viền đỏ (nguyên nhân cũ: `Field flag` tô mọi ô con).

## 13J builder kéo được (17/12/2026, Dương chốt; đổi quy định "không kéo tự do" của 13H)

### 13J-A kéo đổi chỗ và khay bước (Sonnet), quyết định khi code
- **Nguyên tắc (Opus):** bố cục vẫn do bộ xếp tự tính; không lưu toạ độ, không nối dây tay; dữ liệu flow không đổi dạng. Kéo thả là thao tác trên cây: "chuyển bước tới khe X" (khe = một nhánh của một bước, chính là chỗ vẽ nút "+").
- **Hàm thuần** (`pages/automation/model.ts`): `moveNode(flow, cat, id, slot, name)` trả `{ok, flow}` hoặc `{ok:false, reason}`; `validSlots` gọi đúng `moveNode` cho từng khe nên khe và lý do chặn chỉ có một nơi tính; `allSlots`; `insertFromPalette` (cùng `insertAt` với nút "+").
- **Chuyển bước thường** đi một mình, bước dưới nó nối lên chỗ cũ. **Chuyển bước có nhánh** (điều kiện, lặp) đi cùng mọi thứ dưới nó. Bước đang treo ở khe đích đi xuống dưới bước vừa chuyển: bước thường nối vào nhánh đầu; bước có nhánh nối vào nhánh trống cuối cùng ("Sau khi lặp xong" của lặp, "Nếu không" của điều kiện); không còn nhánh trống thì khe bị chặn ("Bước này đã đủ nhánh…"). Trigger không chuyển. Bước có nhánh không thả vào nhánh của chính nó. Khe đang ở (cả khe ngay dưới bước thường) bị chặn "Bước đang ở đúng chỗ này".
- **Chặn khe làm hỏng biến:** chỉ chặn tham chiếu đang đúng mà lần chuyển làm sai (biến trỏ tới bước không còn nằm trên bước dùng nó). Lỗi có sẵn từ trước không chặn. Câu: `"A" dùng dữ liệu của "B", nên bước đó phải đứng trước.`
- **Một hàm tìm tham chiếu:** `configReferences` (`packages/shared/src/automation.ts`, kèm `NO_VARIABLE_KEYS`) là bộ duyệt duy nhất; `publish-check.ts` và builder cùng gọi. Bộ biên dịch công thức bước (`compileFormula`, `formulaNodeIds`) chuyển từ `apps/api/.../expressions.ts` sang `packages/formula/src/step-refs.ts` (expressions.ts vẫn xuất lại) để web dùng được; `apps/web` thêm phụ thuộc workspace `@soe/formula`.
- **Kéo bằng pointer events tự viết, không thêm thư viện** (`drag.tsx`: một store nhỏ, `beginPointerDrag`, `beginPick`, `DragLayer`). Ngưỡng 6px; thẻ ma theo chuột; thẻ gốc (và nhánh đi cùng) mờ 40%; khe là vùng thả vẽ ngay trên cạnh (`data-slot-id`, viền đứt primary, khe gần chuột nhất tới 110px đậm lên); khe bị chặn mờ có biểu tượng cấm, tooltip lý do hiện cạnh chuột; thả ngoài khe thì huỷ; Esc huỷ; tự cuộn canvas khi chuột cách mép dưới 64px. Thẻ có `nopan` + `touch-none` khi sửa được nên kéo thẻ không kéo cả canvas.
- **Sửa được mới kéo:** `readOnly` (không có quyền, hoặc dưới 640px) và trang lượt chạy/phiên bản không có `onMoveTo` nên thẻ không kéo.
- **Sau khi thả:** `notify.ok("Đã chuyển <tên>", Hoàn tác)`, đi cùng `edit()` nên lưu nháp như mọi thay đổi khác. Hoàn tác (nút trên toast hoặc Ctrl/Cmd+Z ngoài ô nhập) chỉ chạy khi luồng chưa đổi gì sau lần chuyển (so `stable(flow)`); nếu đã đổi thì báo "Luồng đã đổi sau đó nên chưa hoàn tác được".
- **"Chuyển tới…"** ở menu "•••" của thẻ (`node-move`): các khe sáng lên, bấm một khe để đặt, banner "Bấm vào chỗ muốn đặt…" (Esc huỷ). Bàn phím và thiết bị không kéo được dùng đường này.
- **Khay bước** (`tray.tsx`, nút "Khay bước" cạnh thanh zoom, `tray-toggle`): dock bên trái canvas, dùng lại `StepList` (nhóm, ô tìm); kéo một loại vào khe thì `insert` như nút "+" rồi mở panel bước đó. Khay mở thì ẩn thẻ "Luồng này làm gì" (canvas hẹp), banner chạy thử dời sang trái. Bấm một loại trong khay không làm gì.
- **Không làm ở A (dành cho nửa B):** hiệu ứng, điều hướng, bản đồ thu nhỏ, gập nhánh, đổi đường nối.

### 13J-B canvas sống hơn (Sonnet), quyết định khi code
- **Hiệu ứng tự viết, không thêm thư viện:** `useSlide` (`canvas-motion.ts`) nội suy vị trí thẻ bằng rAF 200ms ease-out (nên đường nối đi theo thẻ vì React Flow tự vẽ lại từ vị trí thẻ); thẻ mới hiện dần, thẻ bị xoá thành `GhostCard` (chỉ tên và loại, nhớ từ lần vẽ trước) mờ dần. Lần vẽ đầu và khi người dùng bật giảm chuyển động thì không hiệu ứng. Hàm vừa khung/chọn bước dùng vị trí đích (không dùng vị trí đang trượt), bỏ thẻ đang mờ. Bố cục vẫn của `layoutFlow`, dữ liệu flow không đổi.
- **Điều hướng:** giữ `panOnScroll` (hai ngón/cuộn = di chuyển, kéo nền = di chuyển); thêm `zoomOnPinch` và Ctrl/Cmd + cuộn = phóng quanh con trỏ. Thanh zoom giữ.
- **Bản đồ thu nhỏ** `FlowMap` (MiniMap của @xyflow/react, góc dưới phải, kéo/cuộn được, màu theo token): chỉ hiện khi có phần luồng nằm ngoài khung nhìn (tính từ vị trí đích và khung hiện tại), nên vừa khung thì ẩn.
- **Gập nhánh:** nút chevron dưới thẻ có nhánh (điều kiện, lặp) mà có bước bên dưới; `layoutFlow` nhận `folded`, thay các nhánh bằng viên "N bước đã gập" (N = số bước trong cây con). Chỉ lưu tạm trên máy (localStorage theo automation, `useFolded`), không vào flow, không hoàn tác. Bước đang chọn hoặc đang nhảy tới mà nằm trong nhánh gập thì tự mở nhánh. Số thứ tự bước tính trên cả luồng (`stepNumbers`), không đổi khi gập. Kéo thả: khe trong nhánh gập không vẽ nên không thả vào được.
- **Đường nối:** bo góc 28; "+" ở giữa chỉ hiện khi rê vào đường (vùng bắt chuột 28px) hoặc vào chính nút, khi panel chọn bước đang mở cho khe đó, khi focus bàn phím, trên màn cảm ứng không rê được (`hover:none`). **Riêng đường dẫn vào "Kết thúc" luôn hiện "+"** (chỗ thêm bước tiếp theo, nhánh trống cần thấy ngay; lệch nhẹ khỏi "chỉ khi rê", Opus xem lại nếu muốn). Chạy thử: cạnh đã đi có chấm sáng chạy dọc (`animateMotion`), tắt khi giảm chuyển động.
- Test: `automation-fold.test.ts` (layout gập), e2e `automation-canvas.spec.ts` (bản đồ, gập và nhớ sau tải lại, rê hiện "+", cuộn/Ctrl+cuộn, chấm chạy, xoá bước trượt lên).

### 13I-7 ô Công thức có gợi ý (17/12/2026, Dương), quyết định khi code
- **Một bộ gợi ý:** phần giao diện của trình soạn công thức Datahub tách thành `components/formula-box.tsx` (`FormulaBox`: ô chữ tự cao, tô gạch lỗi, danh sách gợi ý có phím mũi tên/Enter/Tab/Esc, dòng cú pháp hàm theo vị trí con trỏ, câu lỗi dưới ô). Nó chỉ hiển thị; nơi dùng truyền vào `suggest(text, caret)`, `issues`, `fns`. Datahub (`pages/datahub/formula-editor.tsx`) dùng lại hộp này, giữ nguyên hành vi (nút Chèn hàm/cột/mẫu, xem trước 5 dòng, lỗi từ máy chủ); gợi ý hàm vẫn là `suggest` của `lib/datahub/formula-assist.ts` cho cả hai. `Suggestion.group` (tiêu đề nhóm) và `openBracket` được export cho nơi dùng.
- **Automation:** `pages/automation/formula-input.tsx` `FormulaInput` thay `VarInput bracket` cho ô `formula` (điều kiện chế độ công thức) và ô giá trị cột chế độ công thức. Gõ tên hàm → danh sách hàm (chữ ký, mô tả, ví dụ; từ `FUNCTION_CATALOG` của `packages/formula`, không gọi máy chủ); gõ `[` hoặc chữ → trường của các bước phía trên theo nhóm bước, kèm giá trị mẫu của lần chạy thử gần nhất (cùng nguồn hộp Chèn dữ liệu, `SampleContext`). Nút "{ }" nằm trong ô góc phải (`VarPicker variant="icon"`), không còn link nổi trên nhãn.
- **Lưu và hiện:** bản nháp vẫn lưu `[<mã bước>.<đường dẫn>]` (máy chủ biên dịch ra khoá bằng `compileFormula`/`toStoredFormula` như cũ, không đổi server); màn hình hiện `[Tên bước.Trường]`. Đổi qua lại ở web (`toDisplay/toStored`, tra theo tên không dấu); chữ không khớp trường nào giữ nguyên như gõ. Hai bước trùng tên thì bước sau ghi thêm "(2)".
- **Kiểm lỗi ngay ở web (không chờ lưu):** sau 450ms ngừng gõ, `formulaIssues` chạy `compileFormula` (cú pháp, câu tiếng Việt, vị trí) + `validateCalls` (hàm không có, sai số đối số) + tham chiếu không khớp trường nào ("Không tìm thấy … ở các bước phía trên"), gạch dưới đúng chỗ. Lỗi `formula_invalid`, `variable_unknown_node`, `variable_not_above` của máy chủ ở ô công thức không hiện lần nữa dưới ô cha (`splitIssues` bỏ); lỗi "không được để trống" vẫn hiện. Máy chủ vẫn là nơi kiểm cuối khi phát hành.
- **Chụp ảnh** dùng bản nháp "Báo deal lớn cho Manager" của DB dev; lỡ gõ thử làm tự lưu đổi bước Điều kiện thành công thức, đã đưa về chế độ bộ lọc với một dòng trống như ban đầu (thứ tự khoá JSON khác).

### 13J-C nội dung thẻ bước kiểu HubSpot, màu icon theo nhóm kiểu Make (Dương chốt 17/12), quyết định khi code
- **Thẻ** (`StepCard`, `canvas.tsx`): dòng trên chữ nhỏ xám viết hoa "LOẠI BƯỚC · SỐ" (tên loại lấy từ catalog); trigger giữ chip "KHI". Dòng tên đậm: tên người đặt; **chưa đặt thì tên thẻ là câu tóm tắt ngắn** (và không lặp dòng thứ ba); bước còn trống (không có câu) dùng tên loại. Dòng thứ ba (khi có tên, và với trigger): một dòng chữ thường, không chip, cắt "…", tooltip (`Tip`) là câu đầy đủ của `describeNode` thường. Chiều cao thẻ cố định `NODE_H`; dải đỏ thiếu cấu hình và dải kết quả chạy thử không đổi.
- **Một nơi ghép câu:** `describeNode(..., { card: true })` trong `describe.tsx` (không có hàm thứ hai). Card = brief + dấu so sánh (= ≠ > ≥ < ≤, "chứa", "có giá trị"…; `conditionSegs(..., card)`), tên trường chỉ lấy nhãn cuối và bỏ ghi chú trong ngoặc ("Mốc thứ mấy (từ 0)" thành "Mốc thứ mấy"; "(cũ)" và "(mới)" giữ), bỏ chữ "Nếu". Thông báo: "→ Leading của deal"; tạo việc: "tiêu đề · giao X · hạn …" (hạn theo công thức dạng `TODAY() + n` đọc là "hạn n ngày", công thức khác "hạn theo công thức"); thao tác dòng Datahub: tên bảng (+ cột ghi); HTTP: "METHOD host"; còn lại dùng câu brief. `CanvasApi.describe(id, card?)`. Chip vẫn dùng ở panel và "Luồng này làm gì".
- **Màu icon:** bảng duy nhất `GROUP_TONE` (`meta.tsx`), đã dùng chung cho thẻ, khay bước, bảng chọn "+", panel, ghost kéo. Chỉ đổi nhóm `code` (JavaScript) từ xám sang vàng (token `yellow`) để khác nhóm Điều kiện/lặp (xám).
- Test: e2e `automation-builder`, `automation-drag`, `automation-flows`, `automation-canvas` (22 pass), vitest `apps/web/test/automation*`; không đổi selector (`step-sentence`, `step-number` còn; thêm `step-kicker`, `step-title`).
- **13J-C (sửa thêm, 17/12):** dải đỏ trên thẻ dùng `splitIssues` (`schema-form.tsx`, nơi sinh câu theo trường của panel): dòng đầu + "(+N)" nếu nhiều lỗi, tooltip là mọi dòng. Điều kiện chưa điền: `conditionSegs` bỏ luật chưa chọn dữ liệu; còn trống thì thẻ ghi "Chưa chọn điều kiện" (Seg `dim`, xám nghiêng, tên thẻ giữ tên loại), story và danh sách ghi "(điều kiện chưa điền)".

### 13J-B sửa khung nhìn đầu (17/12), quyết định khi code
- Khung nhìn mở đầu và nút ⤢ dùng cùng một hàm (`place` trong `Inner`, `canvas.tsx`): zoom lớn nhất tới 100% (không dưới 80% để vừa cả luồng), trigger cách mép trên 32px (không căn giữa dọc), căn giữa theo cả canvas; chỉ khi thẻ "Luồng này làm gì" thật sự đè lên một bước (so hình chữ nhật trên màn hình, thẻ đánh dấu `data-flow-stage` ở builder) thì căn giữa theo phần còn lại bên phải thẻ. Luồng rộng hơn khung không bị cắt bên trái. Đổi cỡ cửa sổ (ResizeObserver, trễ 150ms), mở/đóng panel phải: giữ zoom và độ cao, chỉ căn lại ngang. Khung bao tính từ bố cục (kích thước đã biết), không từ kích thước đo của thẻ (lần mở đầu thẻ chưa đo nên lệch). Nút ⤢ không còn "vừa cả luồng" mà về khung đầu.

### 13I-8 sửa sau 13I-6/7 (17/12/2026), quyết định khi code
- **Lỗi "Chọn dữ liệu" đổi sang công thức:** nguyên nhân gốc: khối Điều kiện nằm trong `<label>` của `Field`; bấm vào một chỗ không phải điều khiển trong nhãn thì trình duyệt chuyển cú bấm cho nút đầu tiên của nhãn, chính là "Dùng công thức". `Field` thêm `group`: ô nhiều điều khiển (khối Điều kiện, danh sách, đối tượng) là `<div role="group">` thay nhãn; ô một điều khiển vẫn là nhãn. Test e2e `automation-builder` "khối Điều kiện…" (đã xác nhận đỏ khi bỏ sửa, xanh khi có): bấm Chọn dữ liệu mở hộp, chọn trường hiện chip trong nút, bấm ô giá trị và nút "{ }" không đổi chế độ, chỉ "Dùng công thức" mới đổi.
- **Không còn link "{ } Chèn dữ liệu" nổi trên đầu ô:** `VarInput` luôn đặt nút "{ }" trong ô góc phải (bỏ `VarPicker variant="link"`, bỏ prop `inlinePicker`), kể cả ô nhiều dòng và ô "Dùng biến" của Người nhận việc. Quét panel 380px cho 20 loại bước (điều kiện, vòng lặp, chờ, dữ liệu, deal, thanh toán, tạo việc…): không có nút "{ }" chồng lên nhãn, nút hay ô nào. Còn các loại webhook/HTTP/JavaScript/thông báo/trigger chưa quét được vì máy chủ dev tắt giữa chừng; chúng dùng cùng `VarInput` nên cùng cách đặt.
- **Bảng "Đầu vào" ở tab Kiểm tra và chi tiết lượt:** `IoTable kind="input"` dùng `inputRows` (`io-table.tsx`): khoá đổi thành tên như trong panel (`labelOf`), bảng/list/form/mẫu/kết nối/người đổi thành tên qua `Lookups`, `c_…` thành tên cột của bảng của bước, `values` trải ra; khoá nội bộ `labels` ẩn (vẫn có trong "Xem JSON"). Bảng "Đầu ra" giữ cách cũ. Test `automation-io.test.ts`.

### 13J-D hộp "Thêm bước" chọn ứng dụng trước (17/12/2026), quyết định khi code
- **Một thành phần:** `StepList` (`step-picker.tsx`) dùng chung cho panel "Thêm bước", "Đổi bước" và khay (`tray.tsx`, truyền `onPress` để kéo thao tác vào khe). Lưới ứng dụng (ô: icon màu `GROUP_TONE`, tên, số thao tác) → bấm ứng dụng thì "‹ Tên" kèm danh sách → ô tìm phẳng mọi ứng dụng, nhãn ứng dụng nằm trong dòng. Phím: mũi tên/Enter, Backspace ở ô tìm trống về lưới, Esc đóng. Trigger giữ danh sách phẳng một nhóm.
- **Gom ứng dụng ở một chỗ:** `apps.ts` `appsOf` / `searchApps` (thuần, có test `automation-apps.test.ts`). Ứng dụng = nhóm node (trừ trigger và "Thao tác khác"; `logic` đứng riêng trên lưới) + menu của lệnh registry; lệnh trùng tên với node cùng ứng dụng thì bỏ; ứng dụng rỗng không hiện. Server thêm `app`, `app_label` cho mỗi lệnh (`policy.ts` `operationApp`: deal, datahub/by_target thành Dữ liệu, workspace thành Workhub, notify; còn lại theo menu).
- **Chọn lệnh registry** tạo node `operation.call` với `config.operation` điền sẵn (`configOfPick`; `insertFromPalette`, `changeType` nhận config); thẻ và câu dùng tên lệnh như node riêng. Lệnh hai phần tên (`review.queue`) trước bị schema từ chối nên regex của `operation.call` đổi thành 2–4 phần.
- **Test e2e:** `automation-drag` thêm `still()` chờ thẻ đứng yên trước khi bấm (khung nhìn trượt về chỗ sau khi panel mở/đóng, 13J-B): trước đó test "thả ra ngoài khe" chập chờn khi chạy song song (1/4 lần), sau khi sửa 30/30.

### 13J-E danh sách thao tác cho automation (17/12/2026), quyết định khi code (Opus duyệt 17/12)
- **Một nơi:** `AUTOMATION_OPERATIONS` (`policy.ts`, mã lệnh -> nhãn tiếng Việt gọn) và `isOperationOfferedToAutomation` (luật cứng + nằm trong danh sách). Danh mục, `publish_check` và bước "Gọi thao tác" dùng đúng hàm này; thao tác ngoài danh sách báo "Thao tác này không còn dùng trong automation." (publish-check chặn, bước chặn lúc chạy, luồng cũ không bị xoá). Các node riêng (Thêm dòng, Tạo việc...) vẫn gọi lệnh của mình qua runner với luật cứng như cũ, không qua danh sách.
- **Giữ (29):** datahub.export.create, metrics.query, file.download.url, reminder.create, form.response.list, form.response.get, form.response.summary, form.response.submit, onboarding.plan.assign, onboarding.plan.stop, onboarding.progress.get, knowledge.article.search, knowledge.article.get, workspace.task.update, workspace.task.complete, workspace.task.cancel, workspace.task.reopen, workspace.task.watcher.add, workspace.task.watcher.remove, workspace.task.content.set, workspace.task.fields.set, workspace.task.tag.add, workspace.task.tag.remove, workspace.task.bulk_update, workspace.task.get, workspace.task.list, workspace.row.tasks, workspace.deal.tasks, workspace.comment.list.
- **Loại:** 339 lệnh còn lại (trên 368 lệnh hiện lọt vào): cấu hình/quản trị (datahub, bảng, cột, view, dashboard, metric, chia sẻ, list, thư mục, trường, mẫu, quy tắc nhắc hạn, workload), xoá cấu trúc, đọc cho giao diện (list, search, count, inbox, summary), Quản lý Deal chỉ còn các node riêng (snapshot, chốt kỳ, lịch thanh toán là phần engine giữ luật com, không lên automation); trùng node riêng (datahub.row.*, deal.upsert, payment.confirm/match_candidates, workspace.task.create/status.set, comment.create, template.apply_row), Feedback, AI Hub, thông báo (trừ nhắc hẹn), file upload, `system.*`/`auth.me`.

### 13I-9 gỡ điều kiện, chip gọn, công thức cùng dòng nhãn (17/12/2026, Dương)
- Mỗi hàng điều kiện có nút xoá luôn hiện (`rule-remove`). Điều kiện tuỳ chọn (trigger, bộ lọc): xoá hàng cuối thì bỏ cả khối (lưu là không có điều kiện, schema `.optional()`). Điều kiện bắt buộc (bước Điều kiện): hàng cuối chỉ "Xoá trắng" (về hàng rỗng).
- Nút "Chọn dữ liệu" chỉ hiện nhãn trường cuối, tooltip đủ "Bước › Trường". Chip trong ô giá trị (rộng) giữ nguyên.
- "Dùng công thức" nằm cùng dòng nhãn (`Field action`, do `ObjectFields` dựng cho union bộ lọc/công thức).

### 13I-10 đầu panel và cờ "đã khớp từ trước" (17/12/2026, Dương)
- **Đầu panel:** `node-header.ts` `crumbOf`: dòng nhỏ chỉ có nhóm (trigger: "Khi nào chạy"; bước: "Bước N · Nhóm"), thêm loại bước khi tên người đặt khác loại ("· Tạo việc"), dùng "·". Dòng tên luôn đậm, chữ chính, kể cả placeholder; `node.label` vẫn rỗng khi chưa đặt. Ô tên co theo chữ (`field-sizing`), cắt khi dài; bút chì là nút ngay sau tên, bấm focus vào ô tên; hàng căn giữa dọc.
- **Cờ `only_when_becomes_match`:** chỉ còn ở `trigger.row.updated` và `trigger.row.changed` (schema `rowTrigger(…, becomes)`); created/deleted bỏ khỏi schema, bản nháp cũ còn cờ vẫn lưu và phát hành được (Zod không strict, cờ bị bỏ khi đọc). Runner bỏ qua cờ với `row.created` và `row.deleted` (xoá không có changes nên "trước" = "sau", bật cờ thì không bao giờ chạy). Matcher `needsMatch` chỉ theo điều kiện. Giao diện: Segmented "Nếu dòng đã khớp từ trước": "Vẫn chạy" / "Không chạy lại", chỉ hiện ở hai trigger trên và khi có điều kiện; xoá hết điều kiện thì cờ bỏ. Không có câu ghép nào trong `describe.tsx` đọc cờ này. Test: `automation-runner.test.ts` (created/deleted cờ cũ vẫn chạy; updated đã khớp thì không chạy lại có từ trước), `automation-header.test.ts`.
- **Lỗi "Chưa chọn dữ liệu để so" còn sau khi chọn (ảnh i9):** do dữ liệu giả của script chụp (chặn phản hồi publish-check). E2e `automation-builder` chạy kiểm thật: chọn trường xong dòng đỏ mất.

## 13I-11 Khối Điều kiện dạng thẻ (Dương chốt 17/12)

- `RulesInput` (schema-form.tsx): mỗi điều kiện là một thẻ viền mảnh; chỉ một thẻ mở sửa (Chọn dữ liệu, so sánh, Giá trị xếp dọc), thẻ còn lại thu thành một câu từ `conditionSegs` của describe.tsx (chỉ import, không sửa). Lưu trữ (`match` all/any, `rules`) và hành vi chạy không đổi.
- Bỏ thanh "Tất cả/Một điều kiện đúng"; giữa hai thẻ có nút "và ▾"/"hoặc ▾" (menu hai mục), một kiểu cho cả khối.
- Thu thẻ: bấm ra ngoài khối, bấm thẻ khác, hoặc Esc (nghe ở document, pha capture, bỏ qua mục nằm trong portal; Esc không đóng panel). Popover/Select/lịch ở portal không tính là "ngoài".
- Không đỏ khi đang điền: thẻ đang mở và thẻ vừa thêm (`fresh`) không báo lỗi; thu thẻ thiếu dữ liệu thì viền đỏ và một dòng đỏ trong thẻ (thẻ trống chỉ đỏ viền, một dòng "Chưa chọn dữ liệu"). Câu lỗi của hàng trái đổi thành "Chưa chọn dữ liệu".
- Mở panel: mọi thẻ thu; khối bắt buộc còn trống thì thẻ đầu mở. Xoá hàng cuối giữ luật 13I-9. Chỉ xem: thẻ thu, không xoá, không mở.
- `ConfigForm` có `key={node.id}` để trạng thái mở/thu không rơi sang bước khác. Tên bước ở đầu panel dịch trái 5px (`-ml-[5px]`) cho thẳng mép.
- Test: `automation-rules.test.ts` (câu một điều kiện), e2e `automation-builder` (thẻ, và/hoặc, lỗi sau khi rời thẻ, Esc, lưu rồi tải lại). Chạy với DB `soe_hub_e2e_13i11`, cổng 3121/5291.

### 13I-11 sửa sau rà (Opus)

- Lỗi thẻ tính từ giá trị hiện tại: `ruleProblem(rule, server, stale)` trong schema-form.tsx. Thiếu (Chọn dữ liệu trống) báo ngay; ô Giá trị trống không bao giờ là lỗi (server: `right` là `z.string().optional()`, mọi phép so).
- Lỗi khác của server (cột không còn, sai dạng) hiện đúng lời server, chỉ khi hàng chưa đổi từ lần kiểm gần nhất. Sửa, xoá hoặc đổi hàng đánh dấu cũ; một lần kiểm mới (`rows` mới của `splitIssues`, trình biên dịch React giữ một object mỗi lần kiểm) xoá đánh dấu. `splitIssues` không còn gán cứng "Chưa chọn dữ liệu"/"Chưa điền giá trị" theo chỉ số hàng.
- Mở lại thẻ từng lỗi: viền đỏ và dòng lỗi ngay dưới ô Chọn dữ liệu; chỉ thẻ mới (`fresh`) im. Thẻ trống thu lại chỉ viền đỏ, không render span alert rỗng.
- Menu và/hoặc dùng `Menu align="start"` (có sẵn), nằm trong panel.

## 13K-A (17/12/2026): sửa lỗi ngày, ô giá trị, panel Tạo việc, điều kiện
- Ngày người dùng gõ đọc ở **một nơi**: `steps.ts` `dayOf` (Hạn Tạo việc, Ngày nhận tiền về) và `parseWhen` (Trì hoãn "until") dùng `parseLocaleDate`/`parseLocaleDateTime` của `packages/shared` (dd/mm/yyyy, yyyy-mm-dd, có giờ, ISO). Ngày không có giờ = đầu ngày giờ Việt Nam. Ngày sai vẫn báo `invalid_date`. Đã rà `new Date(` trong module: các chỗ còn lại đọc dữ liệu hệ thống (ISO), không đọc chữ người gõ.
- `expressions.ts` `compare` gt/gte/lt/lte: hai vế không phải số mà đều là ngày (`timeOf`: có dạng d/m/y hoặc y-m-d, đọc được) thì so theo thời điểm; còn lại giữ nguyên (số, rồi chữ). Một vế là ngày, vế kia không: so chữ như cũ.
- Web: `value-box.tsx` `ValueBox` là ô Cố định/Công thức duy nhất (Hạn, giá trị cột của Thêm/Sửa dòng, Biến): nhãn một lần, nút "fx" ở góc nhãn, bỏ dải Cố định/Công thức và ô "Giá trị". `DateVarInput`: ô nhập (nhận biến) + nút lịch (input date/datetime-local trong suốt phủ nút). Ngày chọn lưu `yyyy-mm-dd` (ngày giờ `yyyy-mm-ddThh:mm`), hiện dd/mm/yyyy; chữ gõ tay giữ nguyên, server đọc cả hai. Hàm thuần ở `date-text.ts` (`shownDate`, `pickerValue`), cũng dùng cho câu mô tả ở `describe.tsx` ("hạn 31/12/2026"). Ô ngày: `due_at`, `received_on` (ngày), `logic.delay.until` (ngày giờ), schema có `format` date/date-time, cột kiểu date/datetime. Bản nháp cũ (chuỗi trần) vẫn đọc như giá trị cố định.
- Tạo việc: "Bảng của dòng gắn" + "Mã dòng" gộp mục gập "Gắn với dòng (tuỳ chọn)" (`FoldGroup`, mở sẵn khi có giá trị hoặc lỗi). Nhãn "List" đã có sẵn (ảnh của Dương bị cuộn mất đầu).
- Điều kiện: không tái hiện được "thẻ mới nhảy lên trên" (thẻ mới luôn nằm dưới cùng). Điều có thật: thẻ trống bị thu lại thành thẻ đỏ chồng lên nhau. Nên bấm "Thêm điều kiện" khi thẻ cuối còn trống thì mở lại thẻ đó, không thêm thẻ trống nữa; thẻ mới cuộn vào tầm nhìn. Phép so sánh: chữ màu primary + mũi tên mở Menu (testid `rule-op`, `op-<mã>`), nằm cùng hàng với ô giá trị.

## 13K-B (17/12/2026): thẻ bước kiểu Base, nhãn nhánh, khung Lặp, cột Kích hoạt
- Thẻ bước 280x68: ô icon 40px, tên (đậm, một dòng), dưới là loại bước (nhãn catalog; trigger đặt tên trùng loại thì dưới là câu tóm tắt của nó, bước chưa cấu hình tên trùng loại thì không có dòng dưới). Câu tóm tắt đầy đủ và "Bước N" ở tooltip. Menu "..." chỉ hiện khi rê/focus/đang mở. Kết quả lượt chạy thật là dấu tròn bên phải (`node-mark`); kết quả chạy thử vẫn là dòng `node-trial` dưới thẻ (có chữ nên không đưa vào tooltip). Bỏ `step-kicker`, `step-number`, `step-sentence` (không spec nào dùng).
- Nhãn nhánh: viên nhỏ trên đường nối, cách đáy thẻ cha khoảng 32px, icon (đúng xanh, sai đỏ, xong lặp xám); nhánh `body` không vẽ nhãn vì khung "Lặp" đã nói. "+" của cạnh có nhãn nằm sát trên thẻ con (`low`), không chồng nhãn.
- Khung Lặp: `FRAME_PAD` 16 (lồng 3 tầng vẫn nhỏ hơn `COL_GAP` 56), `FRAME_TOP` 56 (chừa chỗ cho nhãn và đoạn ngang của cạnh). Thân rỗng thì khung bao viên "Kết thúc". Loop gập thì không có khung. Màu khung theo nhóm của node lặp (`GROUP_TONE.line`).
- Chấm nền canvas: màu `gray-dot` trộn 55% với `border`, cỡ 1.4.
- Danh sách: một hằng `COLS` (list.tsx) cho cả header và hàng, gap 24px; cột "Bật" chỉ có công tắc (aria-label "Bật/Tắt <tên>"); hàng nháp có công tắc mờ (bấm vào mở builder), không còn nút "Tiếp tục dựng"; chữ "Đang tạm dừng"/"Nháp · Còn N ô" nằm ở cột Tình hình.
- Cột Kích hoạt: nhãn loại và màu ở `meta.tsx` `TRIGGER_KIND` (một nơi; loại mới chưa có thì hiện "Khác"). Hàng cao cố định 68px ở máy tính.
- Trường tự do (khoá do bên gửi đặt: body webhook, trả lời JSON, đầu ra JavaScript) không có tên tiếng Việt: `varLabel` trả thêm `free`; ở chế độ ngắn (brief/card/danh sách) hiện "Tên bước › khoá" ("Có deal mới › gia_tri từ 500 triệu") thay vì khoá trần, để không bị nhầm là mã cột. Cột của bảng vẫn hiện tên cột (`lk.column`). Một nơi sửa: `describe.tsx` `fieldLabelOf`/`varLabel`. Test `automation-rules.test.ts`.
- Ô ngày làm lại (Dương: ô phải tự mở lịch, nút lịch bấm không được): bỏ nút lịch và `<input type="date">` trong suốt. `components/ui/date-picker.tsx`: `DatePickerPanel` (lưới tháng `MonthCalendar` của `time-range-picker.tsx`, nay export; Tháng trước/sau, "Hôm nay", với ngày giờ thêm `TimeSelect` và "Xong") và `DatePopover` (Radix Popover gắn vào ô bất kỳ qua Anchor, không cướp focus, Esc/bấm ngoài đóng, danh sách giờ trong portal không tính là "ngoài"). `DateVarInput` vẫn là `VarInput` (gõ dd/mm/yyyy, nút { }): focus hoặc bấm vào chính ô (không phải nút { }) thì mở lịch; chọn ngày thì ghi yyyy-mm-dd và đóng (ngày giờ: giữ mở tới khi "Xong" hoặc Esc); ngày chọn đè lên biến; gõ tay thì lưới nhảy tới tháng đó. Không đổi hành vi TimeRangePicker.
- Ô phụ thuộc: `schema-form.tsx` `SHOWN_WHEN` (khoá `type.key` → hàm trên giá trị các ô cùng cấp); Trì hoãn: Khoảng chờ/Đơn vị chỉ khi "Chờ một khoảng", Chạy tiếp lúc chỉ khi "Chờ tới một giờ". Dữ liệu lưu không đổi.
- Thẻ bước: tiêu đề = tên người đặt, không thì tên loại bước (`c.title`); dòng dưới = loại bước (bước có tên) hoặc câu mô tả ngắn (bước chưa tên, rỗng khi chưa đặt gì). Áp cả trigger.
- Không còn dải Segmented chọn nguồn giá trị trên một ô: `value-box.tsx` `FieldHead` (nhãn một lần + một nút góc: "fx" công thức; "{ }" dữ liệu bước trước; biểu tượng người để quay lại). Dùng cho `ValueBox` và `PersonOrVariable` (Người nhận việc). Giữ Segmented cho lựa chọn hành vi thật: "Nếu dòng đã khớp từ trước" (Vẫn chạy/Không chạy lại), "Khi bước này lỗi" (node-panel), "Báo lỗi" (cài đặt), "Phạm vi" (kết nối, tạo automation), bộ lọc/tab của danh sách và lượt chạy.

## 13K-D (17/12, chỉ web)

- Dải chạy thử là một viên nhỏ giữa trên canvas; canvas giữ đệm trên 56px khi đang xem kết quả để không che thẻ trigger. Thẻ "Luồng này làm gì" không còn dòng trạng thái chạy thử (viên đã nói).
- Nhãn khoá trong bảng Đầu vào lấy từ `labelOf`; khoá runner ghi khác khoá cấu hình (`due_at` thành `due_date`) thì thêm cùng nhãn vào LABELS. Giá trị ngày hiện dd/mm/yyyy bằng hàm của `packages/shared/src/format.ts`.
- Ô phụ thuộc chế độ khai ở một nơi, `apps/web/src/pages/automation/shown-when.ts`, theo hàm chạy ở server. Thêm node có chế độ kèm ô phụ thuộc thì thêm luật ở đó. Ô ẩn không xoá giá trị đã lưu. Mô hình union theo `mode`/`kind` (giá trị, điều kiện, người nhận) vẽ theo biến thể nên không cần luật.

## 13K-C (17/12/2026): thẻ bước kiểu ảnh mẫu 10, chiều cao theo nội dung, vòng lặp một trục
- Thẻ 280 rộng, cao theo nội dung: đầu (ô icon + tên tối đa 2 dòng), thân (0 đến 3 cặp nhãn/giá trị, "+N nữa"), chân (vạch mảnh, nhóm bước viết hoa bên trái, trạng thái bên phải). Nhãn nhóm lấy từ `catalog.groups`; trigger là "Khi nào chạy". Trạng thái: "Chưa thử", "Xong", "Lỗi", "Không chạy", hoặc dòng lỗi cấu hình đỏ (`node-issue`, câu của `splitIssues`). `node-trial` nay là chữ "Xong/Lỗi" ở chân (câu đầy đủ ở tooltip); `node-mark` là kết quả lượt chạy thật.
- Câu chữ thân thẻ một nơi: `describe.tsx` `cardRows(node, flow, lk)` trả `{label, segs}[]` (biến là seg `chip` "Bước › Trường", vẽ chữ trường đậm). Chỉ liệt kê ô đã điền; bước chưa cấu hình không có thân. Không in mã bước/cột/ngày ISO. Loại bước mới chưa có trong `switch` thì không có thân (thêm một `case`).
- Chiều cao: hàm thuần `model.ts` `cardHeight(rows, more, titleLines)` (hằng `CARD_*`); `layoutFlow(flow, cat, folded, heights)` nhận `Map id→cao`, mỗi `Placed` bước mang `h`; `boxOf` là kích thước một nơi cho khung, bản đồ thu nhỏ, vừa khung. `NODE_H` = thẻ không thân (mặc định khi không truyền chiều cao). Không đo DOM: thẻ đặt `height` cố định, giá trị cắt "…".
- Vòng lặp (Dương 17/12): khung viền đứt bao CHÍNH thẻ Lặp (trên cùng) và thân; thân xếp một cột ngay dưới thẻ Lặp, cùng trục luồng chính; nhánh `done` nằm ngay dưới khung, cùng trục, cạnh nối xuất phát từ đáy khung (`fromY` trong `PlusEdge`). Không còn nhãn nhánh cho `body`/`done` (chỉ còn "Nếu đúng/Nếu không"). Cuối thân là chấm nhỏ (`Placed.tail`, `TAIL` 8px) với "+" trong khung; cuối luồng sau vòng vẫn là viên "Kết thúc". Hai khe "+" tách bạch: (bước cuối thân, "") và (Lặp, `done`). Lồng nhau: khung trong khung, lùi `FRAME_PAD` 20. `FRAME_TOP` 30 chừa chỗ nhãn "Lặp". Độ rộng cột của vòng lặp = max(thân, done) vì xếp dọc.
- Gập vòng lặp: nút `ChevronsUp/Down` ở góc phải trên thẻ (`node-fold`); gập thì chỉ ẩn thân (`foldScope(flow,id)`), khung bao thẻ Lặp một mình, các bước sau vòng vẫn hiện; không có viên "N bước đã gập" cho vòng lặp. Thẻ Lặp có hai lớp viền mờ phía sau. Menu "…" của thẻ Lặp lùi sang trái nút gập.
- Kéo thả không đổi: khe vẫn là `{parent, slot}`, id cạnh `parent:slot`; `moveNode` giữ nguyên (bước đứng sau chỗ thả của một vòng lặp đi vào `done`, nhánh cuối còn trống).
- Spec `automation-canvas.spec.ts` "bản đồ thu nhỏ": thẻ cao hơn nên bấm "Thu nhỏ" tới khi nút tắt thay vì cố định 4 lần.
- Lỗi của một ô đơn (ví dụ "Chưa chọn lặp theo") là kết quả kiểm của bản nháp đã lưu, tới chậm sau khi sửa. `builder.tsx` giữ bản nháp lúc kiểm (`checked`, đặt sau khi lần kiểm sau lưu xong) và `liveIssues` bỏ lỗi của ô đơn đã đổi giá trị. Lỗi mới của ô đó (ví dụ "Nhập số lần lặp") tới cùng lần kiểm kế tiếp.


## 13K-E (17/12/2026): ô chọn theo kiểu giá trị, nhãn thay mã, lỗi "Mã dòng trống" của mẫu Deal đóng
- **Luật chung ở một nơi:** `apps/web/src/pages/automation/field-kinds.ts` (hàm thuần, test `automation-field-kinds.test.ts`): `kindOfColumn` (kiểu cột Datahub → text/number/date/datetime/boolean/person/choice; cột chọn đọc và ghi theo TÊN lựa chọn vì các bước gọi `labels: "true"`), `kindOfOutputType` (kiểu đầu ra của danh mục node), `opsOf`/`keepOp` (phép so sánh theo kiểu; phép cũ của nháp cũ vẫn hiện), `entryOf` (vế phải nhập bằng gì), `withCurrent` (giá trị cũ không còn trong danh sách vẫn hiện, ghi "không còn trong danh sách"), `FIXED_CHOICES` (trạng thái việc, nhãn lấy từ `STATUS_LABEL` của Workhub), `wantOfKey`/`fieldFits` (ô cần biến kiểu gì).
- **Kiểu cột đi theo biến:** `variables.tsx` `expand` gắn `kind` vào các trường cột của bảng (`row.<cột>`, `rows.<cột>`, `changes.<cột>.old|new`); `kindOfRef(items, nodeId, path)` trả kiểu của một biến. Cột lấy bằng `api.ts` `loadColumns`: `getTable`, nếu không mở được bảng (Admin xem bảng Deals của cây) thì lấy từ `automation.automation.table_names`, nay trả thêm `type` và `options` (tên lựa chọn).
- **Điều kiện** (`RulesInput`): chọn dữ liệu vế trái xong thì phép so sánh lọc theo kiểu, vế phải `TypedValue` (`value-box.tsx`): chọn một (dropdown), "nằm trong" (tick nhiều, lưu "A, B" cách nhau dấu phẩy: tên lựa chọn có dấu phẩy thì dùng "bằng"), người (`PersonPicker`), Có/Không (lưu `true`/`false`), số, ngày (lịch). Nút "{ }" nhỏ bên phải chuyển sang biến của bước trước, icon danh sách quay lại. Đổi vế trái sang kiểu khác thì phép và vế phải về mặc định; đổi phép làm đổi cách nhập thì xoá vế phải.
- **Thêm/Sửa dòng:** `ValuesInput` truyền `kind` của cột cho `ValueBox`; cột chọn, người, Có/Không, số dùng `TypedValue`; ngày giữ lịch.
- **Ô cần biến:** `VarSelect` (chỉ chọn, không gõ): "Danh sách" của Lặp (chỉ đầu ra kiểu list), mọi ô `row_id`, `task_id`, `payment_id`, `object_id` (kể cả trong `recipients` và `operation.call` input). `VarPicker want` lọc gợi ý, có "Hiện tất cả dữ liệu" để không bị kẹt. Ô ngày (`DateVarInput`) cũng đề xuất trường ngày trước. Nháp cũ gõ tay vẫn hiện nguyên văn.
- **Nhãn thay mã:** `describe.tsx` giữ `ENUM_LABELS` (chuyển từ `schema-form.tsx`), `enumLabel`, `namedValue` (tên bảng/list/người cho mã, tên thao tác, nhãn trạng thái): dùng ở tab Kiểm tra ("Bước này đã định làm", `io-table.tsx` `inputRows`), thẻ bước và câu mô tả. "Trạng thái" của "Đổi trạng thái việc" và "Chuyển sang" của "Việc đổi trạng thái" là dropdown nhãn Workhub ("Huỷ", "Đang làm"...), dữ liệu lưu vẫn là mã.
- **Mẫu "Deal đóng" báo "Mã dòng: trống" khi chạy thử:** hai nguyên nhân gốc. (1) `run-ops.ts` `KIND_OF` thiếu các trigger Deal, Form, Mốc ngày nên chạy thử coi như "manual", `richTriggerOutput` không dựng `deal_id`; nay map đủ như bộ khớp thật. (2) Hộp chạy thử không hỏi dòng mẫu cho trigger Deal (cấu hình không có `table_id`); `automation.automation.get` trả thêm `deals_table_id` (`matcher.ts` `dealsTableIdOf`) và hộp hiện "Dòng mẫu" lấy từ bảng Deals của cây. Mẫu trong `samples.ts` đúng, không phải sửa, nên cây cũ không cần cập nhật.
- **Việc chưa làm, hỏi Opus:** Admin không đọc được dòng của bảng Deals của cây nên hộp "Dòng mẫu" của Admin trống; muốn Admin chạy thử được cần chọn dòng mẫu theo quyền của chủ cây (đổi quyền xem dữ liệu), chưa làm.

## 13K-F (17/12/2026): nhịp dọc canvas, chân thẻ lỗi, test chập chờn, xác nhận khi tắt
- Nhịp dọc một nơi (`model.ts`): `ROW_GAP` 64 giữa hai thẻ liên tiếp ở mọi chỗ (luồng thường, trong khung lặp, giữa đáy khung và bước sau); `FRAME_TOP` 28 (chừa nhãn "Lặp" và hai lớp viền mờ), `FRAME_PAD` 20. Cuối thân lặp không còn chấm: `TAIL_GAP` 48 từ thẻ cuối tới đáy khung, "+" ở giữa; điểm cuối (`TAIL` 2px, vô hình) nằm đúng trên viền đáy nên `loopFrames` không cộng thêm đệm dưới nó. Khung của vòng lặp đã gập (chỉ thẻ) vẫn đệm `FRAME_PAD`.
- Chân thẻ có lỗi cấu hình: dòng lỗi chiếm cả chân (nhãn nhóm ẩn), `title` liệt kê mọi lỗi, "+N" là viên riêng không bị cắt.
- Test chập chờn `automation-drag`/`automation-canvas`: không phải lỗi mã. Log Vite có "page reload src/router.tsx" trùng lúc fail: file nguồn được lưu khi spec chạy làm trang tải lại, builder mất flow chưa lưu (tự lưu sau 700ms). Sửa ở gốc môi trường: `vite.config.ts` đặt `server.watch: null` khi có `E2E_WEB_URL` (chỉ `run.mjs`). Không tăng thời gian chờ.
- Tắt automation đang chạy (công tắc ở danh sách và ở builder) hỏi trước bằng `ConfirmDialog` (`confirm-pause.tsx`); bật thì không hỏi; huỷ/Esc giữ nguyên công tắc. Server khi tắt: không đổi các lượt; lượt xếp hàng hoặc đang chờ (bước Trì hoãn) bị huỷ ("Automation đang tạm dừng") lúc tới lượt, lượt đang chạy chạy nốt (`runner.ts executeRun` chỉ kiểm trạng thái lúc bắt đầu).

## 13K-G (17/12/2026): bảng của Admin hiện đúng tên, hộp chạy thử khi không đọc được, bộ chọn biến bám ô

- **"Mục đã bị xoá" ở ô Bảng:** nguyên nhân gốc là `TablePicker` chỉ biết bảng trong Datahub của người xem; bảng Deals của cây không nằm ở đó với Admin. Nay bảng không có trong danh sách thì hỏi `automation.automation.table_names` (`useTableNames`), có tên thì hiện tên; chỉ khi server cũng không biết mới hiện "Mục đã bị xoá". Không mở thêm quyền đọc.
- **Chạy thử khi không đọc được dòng:** `RowPicker` nhận lỗi 403/404 của server khi đọc dòng, hiện một câu trong hộp, nút Chạy thử tắt (`onBlocked`, testid `sample-blocked`). Web không đoán quyền.
- **Bộ chọn biến:** bỏ cách mở lệch sang trái canvas; mở ngay dưới ô (ô đầy: canh trái; nút { } : canh phải) bằng `Popover` chung.

## 13K-H (17/12/2026): thẻ bước gọn một dòng mỗi cặp; nhãn nhóm trigger "Kích hoạt"

- **Thẻ:** ô icon 32px (icon 16) canh giữa với tên; thân tối đa 2 cặp, mỗi cặp một dòng (nhãn xám cột 72px bên trái, giá trị bên phải cắt "…", chip biến vừa một dòng); bỏ dòng "+N nữa" (rê chuột đã có câu đầy đủ). Hằng số một nơi ở `model.ts`: `CARD_HEAD` 32, `CARD_ROW` 18, `CARD_ROW_GAP` 2, `CARD_BODY_TOP` 6, `CARD_PAD` 12 / `CARD_PAD_B` 8, `CARD_FOOT` 28, `CARD_MAX_ROWS` 2, `CARD_LABEL_W` 72. `cardHeight(rows, titleLines = 1)` (bỏ tham số `more`): 0 dòng thân 80px, 1 dòng 104px, 2 dòng 124px (trước: 3 cặp + "+N nữa" 197px). Thứ tự ưu tiên giữ ở `cardRows` (Tạo việc: Tiêu đề, Giao cho).
- **Nhãn nhóm trigger:** Dương chốt 17/12: "Khi nào chạy" đổi thành "Kích hoạt" ở mọi chỗ (nguồn `node-catalog.ts`; chân thẻ `canvas.tsx`, đầu panel, test). Không đụng `module7-dynamic-form.md` (chữ đó của Module 7, nghĩa khác). Các dòng cũ ở mục 13I/13K-C trên đây giữ nguyên chữ cũ vì là lịch sử.
