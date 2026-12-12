# Tiến độ

Cập nhật: 12/12/2026

## Trạng thái

- **Phiên bản: v0.1 hoàn thiện (05/12/2026, Dương chốt)** — bản đầu tiên để dùng thử (MVP). Mọi test cả bộ pass trên mã `b5e9cfb` (bên dưới). Đã push `dev` và `main`.
- **Thiết kế:** Module 0–12 đã chốt. Module 10 (Workhub) chốt 09/12/2026 trên nền đề xuất của Khuê: `design/module10-workspace.md` (quyết định ở mục 0, ba đợt ở mục 16); các module bị đổi có ghi chú "Đổi bởi Module 10" ở đầu file; `update_v1.md` đã gỡ Web Push và bình luận theo dòng (kéo vào Stage 10), thêm mục Module 10. Automation hoãn.
- **Code:** Stage 0–9, 11, 12 xong (Stage 5–7 bản rút gọn; Stage 8–9 test tối giản). 12H (sửa giao diện sau dùng thử, 12H-1…12H-78, 28/11–04/12) xong; chi tiết từng mục ở `design/module12-quyet-dinh-khi-code.md`, thiết kế ở `design/module12-giao-dien.md` mục "Sửa sau dùng thử". Đợt 04/12 (12H-65…78): tiêu đề lưới, kéo thả thứ tự cột/bảng/dashboard, thứ tự bảng template Deal do chủ template đặt (migration 0041), hộp chia sẻ theo phạm vi, bộ chọn thời gian dùng chung, ghim dashboard được chia sẻ, thanh lọc dùng chung (FilterCard), URL gọn 22 ký tự (`packages/shared/src/short-id.ts`).
- **Quyết định 04/12 (Dương):** `replaces` của skill chỉ trỏ skill của chính tác giả; chuyển giao Module 1 không chuyển skill/bài Knowledge; chỉ chủ template đổi thứ tự bảng template Deal, thứ tự chung cho mọi người nhận; ghim được mọi dashboard mình xem được; URL dùng mã base62 22 ký tự, link cũ UUID chuyển hướng.
- **Mốc test cả bộ gần nhất (05/12, hồi quy trước v0.1), mã b5e9cfb:** vitest `DH_EQUIV_EDITS=2500 pnpm test`: 1470 pass / 0 fail / 10 skip (3 file skip: golden cần `examples/`). e2e desktop cả bộ `node apps/web/e2e/run.mjs --project=desktop`: 210 pass / 0 fail / 0 flaky / 3 skip, worker không còn lỗi "already exists". e2e phone `stage12e2`: 5 pass. Lỗi đã sửa đợt này: (1) tên view SQL trùng ("relation already exists"): hậu tố là 12 hex cuối của id thay vì 6 hex đầu (UUIDv7 = giờ), migration `0042`, khoá tuần tự; test `datahub-infra` (commit 73e1d92). (2) `stage3c2:334`, `stage3e:364`: Radix trả focus về nút menu bằng timer; máy bận thì timer chạy muộn, kéo focus khỏi hộp lọc vừa mở nên hộp đóng; `keepFocusIfMoved` trong `popover.tsx` (Popover, Menu); tái hiện bằng làm chậm timer trong `stage3c2`. (3) `stage2c3:220`: `focusLater` của ô công thức đặt con trỏ trong một frame chạy muộn, giữa lúc đang gõ nên chữ bị đảo ("=[Doanh thu] [Không có] *"); chỉ đặt khi ô còn đúng nội dung vừa đưa vào; test giữ frame trong `stage2c3` (commit b5e9cfb). Trước đó: `ViewAutosave` báo "đã lưu" sớm (c7b8ad5), spec 2c2 trả cột sai vị trí, `datahub-view-query` phụ thuộc ngày, đường dẫn `ban-do-code`, openapi, lint `gen-theme-images`, `openSelect` (ef06375). Chưa tái hiện lại, đã gác: `stage2c2` "bảng rất lớn" 1 lần "#LOADING", `stage4-7:102` toast 1 lần (không thấy trong lượt cuối). Không chạy hai lệnh vitest song song (chung DB); không chạy hai lượt e2e chồng nhau (chung cổng 5273/3100 và DB `soe_hub_e2e`).
- **Sửa 05/12 (lỗi 500 danh sách phản hồi form >50 câu):** `dataSelect` (`rows-read.ts`) dùng một `jsonb_build_object` cho mọi cột chọn, Postgres giới hạn 100 đối số (50 cặp) nên form Work+ Advanced (~125 cột) lỗi; nay chia từng 50 cặp rồi nối `||`. Lỗi có từ trước 39a26a3. Test `form-quiz` (60 câu): `form-quiz` + `form` 45 pass, typecheck, lint sạch.
- **Việc dời:** thiết kế đã chốt nhưng dời → `design/update_v1.md`; giao diện → `design/stage12.md`.

## Stage 13 Automation (nhánh `automation`, worktree `../SoE_hub_automation`): đang làm

Thiết kế: `design/module13-automation.md` (chốt 12/12). Làm song song với V1 trên `dev`: chỉ commit trên nhánh `automation`; vitest dùng DB test riêng `TEST_DB_NAME=soe_hub_test_auto`; **không** chạy migration lên DB dev. Migration mới đánh số tiếp theo (đổi số khi gộp về `dev` nếu trùng). Test tối giản (CLAUDE.md).

- [x] 13A-1 server xong 12/12 (mã: xem commit "13A-1" trên nhánh `automation`). Bảng + migration `0066_automation`, actor `chainDepth`/`runId` (tuỳ chọn, qua `toActorRef`), quyền cây/cá nhân, 14 lệnh `automation.*`, danh mục node 39 loại, bộ giải biến/công thức, `TEST_DB_NAME`. Test: `pnpm typecheck`, `pnpm lint` sạch; `TEST_DB_NAME=soe_hub_test_auto pnpm exec vitest run` `automation-model` 27 pass, `automation-expressions` 15 pass, `ai-connections` 12 pass, `journal` pass, 15 file module dùng actor/outbox (auth, org, feedback, files, notify, workspace-*, onboarding-workhub, permissions, tokens…) 329 pass / 0 fail / 0 skip. Còn đỏ nhưng **không phải của 13A-1**: `ban-do-code` (dòng 654 `components/ui/v2.tsx` do V1-A trên `dev`), `openapi` "Bruno covers every endpoint" (thiếu Bruno của V1-S1/S2 trên `dev` và 14 lệnh `automation.*`: để 13E / V1-T). OpenAPI `docs/api/openapi.json` đã sinh lại. Quyết định: `design/module13-quyet-dinh-khi-code.md` mục 13A-1. Bản đồ: `design/ban-do-code.md` mục Module 13.

  **Bàn giao cho 13A-2** (đọc `### 13A-1` ở file quyết định và mục Module 13 ở bản đồ trước):
  - Bảng đã có, chưa lệnh nào ghi: `automation_runs` (UNIQUE `(automation_id, trigger_key)`, `chain_depth`, `next_node`, `state`), `automation_run_steps`, `automation_connections`, `automation_webhooks` (`packages/db/src/schema/automation.ts`). `automations.published_version_id` → `automation_versions.flow` (luồng bất biến, ghim vào lượt).
  - Luồng: `packages/shared/src/automation.ts` `FlowSchema` (`nodes[{id,type,label,config,on_error?}]`, `edges[{source,target,handle}]`, `handle` null | true | false | body | done). Hình cây, một trigger; `checkFlow` (`modules/automation/publish-check.ts`) đã đảm bảo: một trigger, mỗi node tối đa một cha, không vòng/mồ côi, biến chỉ trỏ lên trên. Bộ chạy có thể dựng `children` từ `edges` và đi theo handle.
  - Danh mục node: `modules/automation/node-catalog.ts` `nodeDef(type)` → `config` (zod), `handles`, `retryable`, `onError`, `outputSchema(config)`. Khai đủ 15 trigger + 24 bước; **chưa có hàm chạy**: 13A-2 thêm bảng `type → executor` riêng, đừng nhét vào danh mục.
  - **Quyền gọi thao tác:** `isOperationAllowedForAutomation(op)` ở `modules/automation/policy.ts`: bộ chạy PHẢI gọi lại trước mỗi `operation.call`; `human_only` của việc Workhub do executor chặn khi chạy (**lỗ hổng cần vá ở 13A-2:** `isConnectionActor` ở `core/ai-gate.ts` chỉ là `via === "mcp"` hoặc token cá nhân, nên actor `via: "automation"` KHÔNG bị chặn bởi `human_only` ở `workspace/tasks.ts` dòng 189, `form-complete.ts`, `onboarding/shared.ts`; thêm `via === "automation"` vào đúng chỗ cần, kiểm từng nơi gọi, vì `isConnectionActor` cũng dùng ở `executor.ts` `checkAccess` để áp menu/mức).
  - Biến/công thức: `modules/automation/expressions.ts`: `resolveTemplate/resolveDeep(value, data, skipKeys=NO_VARIABLE_KEYS)` (`data` = `{[nodeId]: output}`), `resolveValue(ValueSpec, data)`, `evaluateCondition(ConditionSpec, data)`, `evaluateFormula`. Lỗi công thức trả `{ok:false,error:{code,message}}`.
  - Actor: đặt `via: "automation"`, `automationId`, `runId`, `chainDepth` (= lượt + 1 khi bước gây sự kiện) rồi gọi executor; `toActorRef` đã mang vào outbox `actor` (`runId`, `chainDepth` tuỳ chọn, đọc `?? 0`); audit có cột `run_id`. **Chưa ai đặt `writeAudit` `runId`**: cột đọc từ `actor.runId` tự động.
  - Sự kiện vòng đời để nạp lại chỉ mục trigger: `automation.automation.published|status_changed|deleted` (payload `automation_id, kind, owner_user_id, tree_manager_id, version_id?, status?`); đã `emit` trong lệnh, chưa ai nghe.
  - Chủ cây = `automations.tree_manager_id`; "chạy bằng quyền Manager của cây" nghĩa là actor `userId = tree_manager_id`; cá nhân: `owner_user_id`. Tên cài đặt luồng: `AutomationSettingsSchema` (`rerun_same_record`, `ignore_own_changes`, `include_bulk_import`, `hourly_cap`, `notify_on_error`), đã lưu ở `automations.settings`.
  - Chỗ dở/để ý: (1) menu AI `automation` mới, web chưa thêm (`CONNECTION_MENUS` ở `account.tsx`) và nhãn thông báo `automation` ở `notify/inbox.tsx` `CATEGORY_LABEL`, `notify/settings.tsx`: việc của 13C. (2) `publish_check` không kiểm `input` của `operation.call` theo zod của thao tác (ô có thể là biến). (3) Số migration `0066` có thể trùng `dev` khi gộp.
- [x] 13A-2 server xong 12/12 (mã `795f6eb`, trước đó điểm lưu 4b0a97e). Bộ khớp outbox (chỉ mục trigger trong bộ nhớ), hàng đợi bằng bảng `automation_runs`, bộ chạy (tối đa 4 lượt cùng lúc, tuần tự theo automation và bản ghi, ghi từng bước đã che và cắt 16 KB, Khi lỗi, khôi phục lượt dở), trần giờ + tự tạm dừng, chống vòng 3, dọn đêm; trigger dòng/lịch/thủ công; 16 node (logic, dữ liệu, thông báo, gọi thao tác, việc, bình luận); lệnh `automation.run.list|get|retry|cancel|dismiss`, `automation.attention.list`, `automation.automation.run_manual`, `automation.draft.test` (rollback); vá lỗ `human_only` (`isHumanOnlyBlockedActor`). Migration `0067_automation_runner`. Test: `pnpm typecheck` (api) và `pnpm lint` sạch; `TEST_DB_NAME=soe_hub_test_auto pnpm exec vitest run` cho automation*, ai-connections, ban-do-code, openapi, journal, datahub-import, form*, notify*, onboarding*, permissions, tokens, files, workspace-* = 51 file, 769 pass / 2 fail / 2 skip. Hai đỏ đã biết, không phải của 13A-2: `ban-do-code` (dòng 654 `components/ui/v2.tsx` của V1-A) và `openapi` Bruno thiếu (lệnh V1 trên `dev` + lệnh `automation.*`, để 13E). Một "Unhandled error: Không tìm thấy form" chỉ thấy khi chạy gộp nhiều file, chạy riêng form/notify/onboarding thì sạch (127 pass): chưa rõ nguồn, cần Opus xem nếu lặp lại. Quyết định và các mục **[xem lại]**: `design/module13-quyet-dinh-khi-code.md` mục 13A-2; bản đồ: mục Module 13.
  **Bàn giao cho 13B/13C:**
  - Lệnh: `automation.run.list {automation_id?, status?, include_no_match?, cursor, limit}` → `items[{id, automation_id, status, reason, chain_depth, trigger, created_at,…}]`; `run.get {id}` → lượt + `steps[{node_id, status, input, output, error, iteration}]`; `run.retry` (aiAllowed false), `run.cancel`, `run.dismiss`; `attention.list` → lượt lỗi chưa gạt; `automation.run_manual {id, row_ids≤1000}`; `draft.test {id, sample?, node_id?}` → `{status, rolled_back:true, steps[]}`.
  - Thêm node ở 13B: viết hàm vào `STEP_FUNCTIONS` (`steps.ts`, kiểu `StepFn(env, node, config) → {output, handle?}`, ném `StepError` khi lỗi); node chạy thử nhận thay thế ở `runFlow` (`runner.ts`: http trả `response_sample`, Trì hoãn bỏ qua). Thêm trigger: `matcher.ts` (chỉ mục + `makeRuns`, khoá `trigger_key`) và `triggerStart` ở `runner.ts` (dựng đầu ra trigger). Webhook vào chỉ cần INSERT `automation_runs` với `record_key`/`trigger_key`.
  - Trì hoãn/Lặp: lượt dở dùng `state.out` và `available_at`; Trì hoãn nên đặt `status=queued, available_at=…` rồi thoát, lần sau đi lại cây dùng kết quả đã lưu.
  - Chỗ dở: nhánh Deal của automation cây chưa test (13B khi có `deal.upsert`); bài kiểm tra qua automation chỉ test mức hàm; web chưa thêm menu AI `automation`, nhãn thông báo ba loại `automation.*` (13C).
- [ ] 13B server: webhook vào, HTTP + Kết nối + chặn địa chỉ nội bộ, JS (QuickJS), Trì hoãn, Lặp; Deal (`ma_ngoai`, `deal.upsert`, `deal.status.changed`), Form, Workhub, mốc theo cột ngày; automation mẫu + chuyển nhắc hạn.
- [ ] 13C web: menu, danh sách, builder canvas, panel cấu hình, chèn biến, chạy thử, phát hành, phiên bản, cài đặt.
- [ ] 13D web: lượt chạy, chi tiết lượt, Cần xử lý, Kết nối, webhook, mẫu; tài liệu Apps Script.
- [ ] 13E kiểm thử: e2e automation, load test hàng đợi, Bruno.

## Giao diện v1 (Dương chốt 12/12/2026): đang làm

Nguồn: `design/SoE HUB_giao dien v1/BAN-GIAO.md` + `mockups/`. Quyết định: `design/module12-quyet-dinh-khi-code.md` mục "V1". Mockup là concept: chỗ bất tiện hay thiếu tính năng được tinh chỉnh, ghi lại. Không dời gì, trừ phần **khoan làm**: Thanh toán và com thao tác hàng loạt (xác nhận, dời hạn, hoàn tác nhiều đợt) và dải 4 chỉ số Thanh toán (Dương 12/12: mai xử lý lại).

Test: mỗi bước chỉ typecheck, lint, unit test của server mới; không e2e. Cuối: một lượt e2e (V1-T), sửa spec theo chữ và bố cục mới; dự kiến đỏ nhiều vì đổi bố cục, không phải lỗi code. Agent chạy song song cùng cây: chỉ `git add` file của mình; không hai lượt vitest server hay e2e cùng lúc. Opus ghi `progress.md`.

- [x] V1-S1 server (b6e4b6a, 1a8c3d6): thông báo Cần xử lý (`tab=action|done`, `/notifications/action/done|snooze|reopen`, tự Xong qua `resolveOn`), `home.search` (`GET /search`). Test mới `notify-actions` 8, `home-search` 9 + 12 file liên quan pass. Bruno còn thiếu (V1-T). Chi tiết `### V1-S1`.
- [x] V1-S2 server (41aa5b6): chỉ số form + `form.response.audience`, `form.form.nudge`, `form.form.set_link`; `onboarding.plan.nudge_mentor` (người nhận = Leader trực tiếp/Manager); `knowledge.article.feedback|feedback_get|counts`; `workspace.inbox.get|set` (`ws_inbox_prefs`, `inboxWhere`); `focus_minutes`. Test `v1-s2` 11 pass + file module chạm pass. Bruno 13 lệnh còn thiếu (V1-T). Chi tiết `### V1-S2`.
- [x] V1-A web khuôn chung (d6bb4a1): `PageTitle items` tự tràn ⋯, thành phần v2 `components/ui/v2.tsx`, `formatWhen`, wording. Typecheck, eslint, vitest phần mới pass. Các màn cũ chưa dùng thành phần v2 (V1-B…G làm). Chi tiết mục `### V1-A`.

- [x] V1-B Workhub lõi (0978c41, ca3fad0, 32b9bc3): 3 cột (`task-dock` ≥1280px), thanh mới, dòng 40px, chi tiết, Inbox, Xử lý Inbox, Thêm việc, menu, hộp thoại `TaskDialog`, cài đặt list, List mới. Typecheck, eslint sạch. Phần còn lại giao V1-C. Chi tiết `### V1-B`.
- [x] V1-C Workhub dạng xem (đến 64cec5a): Kanban, Lịch, Gantt, Ma trận, trang list, Tài liệu, Các list, mẫu/Áp mẫu, Việc theo deal, Nhân viên, Workload, Focus, Summary, Sticky, Họp, Inbox tên + tiêu chí, phím tắt. Bảng việc giữ lưới Datahub (Opus đồng ý). Typecheck, eslint sạch.
- [ ] (đang chạy) V1-C2: giờ Focus trên dòng, trạng thái, quản lý tag cây, bảng nhiệt Workload (thêm `days` ở `workspace.workload.staff`), điện thoại.
- [ ] V1-D Tổng quan (Cần bạn xử lý), Deal và thanh trái Bảng/Dashboard chung với Datahub, Thanh toán (chỉ giao diện), Chốt kỳ + xử lý lần lượt.
- [ ] V1-E Datahub (danh sách, nhập, chia sẻ), Form (danh sách, phản hồi, chia sẻ).
- [ ] V1-F Onboarding (tổng quan, sửa lộ trình theo tuần), Knowledge, AI Hub.
- [ ] V1-G Thông báo (gộp Nhắc hẹn), Cài đặt, Sơ đồ tổ chức, Tìm nhanh Ctrl K.
- [ ] V1-T e2e một lượt, sửa spec.

## Stage 10 Workhub, đợt 1: xong (10/12)

10A–10G xong, chi tiết từng bước ở `design/module10-quyet-dinh-khi-code.md` và git log. Load test 500k việc 21/21 đạt (p95 60 lượt, mã `4514ce3`, file quyết định mục 10G2). Đã push `dev`, `main` ở `5845fc8` (Dương 10/12). Web Push thật trên Chrome: Dương thử tay chạy (11/12). Còn treo: vitest và e2e cả bộ khi đóng v1.

## Stage 10 Workhub, đợt 2: xong (11/12)

10H–10P xong, chi tiết từng bước và quyết định ở `design/module10-quyet-dinh-khi-code.md`. E2e cuối đợt (desktop): `stage9` 2 pass; `workhub-core, -deal, -editor, -templates, -push, -views, -list` 44 pass; `workhub-filters` 13, `workhub-lists` 8 pass (10P-A). Load test 500k việc (DB 5544, mã `f29897b`): đạt trừ các phép chấp nhận ở thiết kế mục 12.2. Web Push thật: Dương thử tay chạy (11/12). Còn treo (Dương thử tay): cửa sổ nổi PiP/`window.open` của Focus. Điện thoại thật: Dương 11/12 chưa cần, không kiểm.

- 12/12 Bỏ thẻ "Nền sau app" ở Cài đặt → Giao diện cùng backdrop/ảnh/script; schema đọc bản cũ có `backdrop` (typecheck, vitest appearance 27 + home 21, e2e stage12h47 pass).
- 12/12 Sửa giao diện: bỏ nền ngoài, app tràn mép (`shell.tsx`, token `*-frame` xoá); typecheck sạch phần sửa, ảnh desktop đã xem.

## Stage 10 Workhub, đợt 3: chức năng xong (12/12), chờ giao diện mới của Dương

- [x] 10T Ghi việc vào Google Calendar theo lựa chọn, nối hai chiều, Riêng tư/Mặc định (Dương chốt 12/12, mục 8.2) + ô "Ghi chú riêng" ở sticky gắn việc (9.6) + sticky báo lỗi tải/lưu. **10T-A server xong** (lệnh `workspace.task.gcal.get/write/visibility/remove`, chi tiết ở file quyết định mục 10T-A). **10T-B web cơ bản xong 12/12**: khối Google Calendar ở ngăn việc và mục "Ghi vào Google Calendar…" ở menu việc (`workhub/gcal.tsx`), thẻ Google báo "Nối lại để ghi việc vào lịch", hộp ngắt kết nối nói sự kiện còn trên Google; server: thông báo `workspace.google.time_refused` (mỗi việc mỗi ngày một lần), sticky gắn việc nhận `content` làm Ghi chú riêng; web: tự lưu sau 800 ms, báo "Chưa lưu được" giữ chữ, cửa sổ nổi hiện "Không tải được, thử lại". Không e2e (spec `workhub-focus` thêm một đoạn Ghi chú riêng, chưa chạy). Test: typecheck, lint sạch; vitest `workspace-google` + `workspace-focus` 33 pass, `apps/web/test` + `openapi` + `ban-do-code` + `journal` pass (openapi.json sinh lại). Ảnh sticky có Ghi chú riêng đã xem; khối Google chưa chụp được (cần tài khoản đã nối Google thật). Mã: xem git log "10T-B". **Dương thử tay:** nối lại Google một lần (quyền `calendar.events`; thêm redirect URI nếu chưa), ghi một Họp vào lịch, đổi Riêng tư/Mặc định, kéo giờ trên Google, Gỡ.

Mỗi bước con hai agent Sonnet (A server, B web). Test tối giản. Google chạy chế độ thử với localhost; cần Google Cloud project của công ty (Dương tạo, ứng dụng Internal) để thử thật.

- [x] 10Q Phiên bản file + trích văn bản (Module 0), Tài liệu của list (2.5). **10Q-A server xong 11/12** (mã ad45afa; 37 file, 433 pass / 0 fail / 0 skip). **10Q-B web xong 11/12** (mã 62da831): tab Tài liệu, xem trước, phiên bản, hộp quyền, đính kèm của việc, Ctrl+K, lệnh `workspace.doc.text.retry`. Test: `pnpm typecheck`, `pnpm lint` sạch; `pnpm exec vitest run apps/web/test` 27 file, 291 pass / 0 fail; server `workspace-docs openapi ban-do-code workspace-mcp journal` 5 file, 32 pass; e2e desktop `workhub-docs` 6 pass, `workhub-core` 10 pass (ảnh `apps/web/e2e/screenshots/desktop-docs-*.png`, gồm 375px). Chưa chạy e2e điện thoại (ưu tiên thấp).

### Việc Dương thử tay với Google thật (cần Google Cloud project của công ty, `design/ha-tang.md` mục 4b)

Nối Lịch + Drive ở Cài đặt → Tài khoản của tôi; chọn lịch, họp [M] ở Lịch và Workload; "Gắn vào deal"; "Chọn từ Google Drive" ở việc và Tài liệu; dán link Drive; Ngắt kết nối. Spec e2e viết sẵn: `apps/web/e2e/workhub-google.spec.ts`.

- [x] 10R Form tạo việc (5.3); Google (3.10, 8.2). **10R-A server xong 12/12** (447 pass). **10R-B web xong 12/12** (mã ở commit "10R-B"): thẻ Google (Tài khoản của tôi), form tạo việc (Cài đặt form + dòng việc ở tab Cá nhân), khối [M] + Gắn vào deal ở Lịch, nhắc nối lịch ở Workload, Picker + dán link ở việc/Tài liệu/editor. Test: `pnpm typecheck`, `pnpm lint` sạch; `pnpm exec vitest run apps/web/test` 28 file, 301 pass / 0 fail; e2e desktop `workhub-google` 4 pass (viết spec và tự chạy; lần cuối trùng một lượt e2e khác dùng chung DB nên chạy lại sau). Chưa chạy 375px ngoài ảnh trong spec.
- [x] Sửa cửa sổ nổi PiP + 400 sticky (Dương thử tay, 12/12): `requestWindow`/`window.open` gọi đồng bộ trong click (`preopen` ở `floating.tsx`), thông báo lỗi tiếng Việt, `fitGeo` cho PATCH sticky, thanh Focus chuyển xuống góc dưới phải. Test: typecheck sạch; lint chỉ còn lỗi `form/settings.tsx` (việc của agent khác); vitest `apps/web/test/sticky-geo.test.ts` 1 pass; e2e desktop `workhub-focus` 6 pass. Mã commit: xem git log "Sửa cửa sổ nổi". Thử lại 12/12 (Dương: PiP mở nhưng không bấm được): chưa tái hiện được; thêm e2e PiP thật của Chromium với chuột gửi thẳng vào cửa sổ PiP (CDP) và popup thật, bấm và gõ đều chạy; `workhub-focus` 9 pass.
- [x] 10S Chức năng còn thiếu của đợt 3 (12/12, không e2e vì Dương vẽ lại giao diện): CSP Google Picker (`http/csp.ts`), `drive` trong `workspace.task.get`, phân trang Tài liệu bằng cursor, load test Tài liệu 50.000 (17/17 đạt, `--docs-only`). Test: typecheck, lint sạch (trừ 2 lỗi `workhub-focus.spec.ts` của agent khác, chưa commit); vitest `csp` 2, `workspace-docs` + `workspace-google` 29, `openapi ban-do-code journal workspace-tasks workspace-mcp`, `apps/web/test/workhub-docs`: pass. Mã: xem git log "10S". Còn lại: chờ giao diện mới của Dương rồi chạy e2e Workhub một lượt (`workhub-docs`, `-google`, `-workload`, `-views`), rà `update_v1.md`.

## Dữ liệu hệ thống test trên DB dev (29/11)

- Yêu cầu: `design/du-lieu-he-thong-test.md`. Một lệnh dựng lại: `pnpm --filter @soe/api test-system:all` (khoảng 26 phút khi worker chạy). Từng phần: `test-system:reset [--yes]` (mặc định chỉ xem trước), `test-system:seed --reset` (`--plan-only`, `--verify`, `--finish`), `test-system:b` (20 giây). Mã `apps/api/src/scripts/test-system-*`, `test-system-b/`.
- Ngoài repo: `../SoE_hub_seed/` (người, chính sách com, từ vựng, nội dung Knowledge/skill/onboarding), `../SoE_hub_backups/dev-2026-11-29*.sql`, mật khẩu 5 tài khoản ở `../SoE_hub_tai-khoan-dev.txt`.
- Nội dung: 10 người, 5.339 deal 01/2024–29/11/2026 (đã hiệu chỉnh theo file thật; đối chiếu độc lập khớp 100%), Sổ com 2.416 dòng, 34 kỳ chốt; onboarding xong cho Dương/Linh/Phúc; form, 3 datahub khác, 6 dashboard Manager + "Việc của tôi"; 23 bài Knowledge, 20 skill, 223 thông báo, 41 nhắc hẹn.
- Dashboard Deals của ha.tang đã chỉnh tay (bản cũ: scratchpad `deals-dashboard-backup.txt`): chạy lại seed B sẽ mất. Seed B đã bỏ các đường né lỗi nhưng chưa chạy lại; dữ liệu dev vẫn đúng.
- `period.close` làm tròn `Com cố định` về đồng (`module4-quyet-dinh-khi-code.md`; test `deal-period-rounding`).
- `audit_log` mang giờ chạy seed, không theo mốc dữ liệu.

## Còn nợ (lỗi và nợ kỹ thuật ngắn hạn)

- Form: nhãn lựa chọn của form cho 200 ký tự, tên lựa chọn cột Datahub chỉ 100 → `form.question.create_columns` lỗi với lựa chọn dài; tên cột tối đa 100 ký tự nên câu dài bị cắt tên cột. Chuỗi NFD từ file ngoài làm lỗi `option_missing` khi publish: nên chuẩn hoá NFC ở engine.
- `ensureTreeTemplates` không hoàn thiện cây dựng dở (`module4-quyet-dinh-khi-code.md` cuối file).
- Deal: việc tính lại nền xếp sau việc người dùng, chưa chống đói; đổi cây của một người tính lại 3,6 s; Manager chưa đặt được mốc cohort mặc định; Index của team chưa đọc từ `Doanh thu theo người`; ô lọc theo cột của biểu đồ chưa có nhóm Vai trò.
- Guest (4.7A): nhiều team cùng cấp thì cột theo người đọc để trống; dòng Guest đọc vẫn có created_by/updated_by (id); `com_split` gửi tay chưa kiểm trần; chưa có khoá ghép nhiều cột cho upsert.
- Dashboard: người xem qua chia sẻ không tự tải lại khi dữ liệu đổi.
- Onboarding: thông báo checkpoint đạt chỉ phát từ job quét 10 phút; tick của tuần bị dời bởi `week_break` giữ ngày cũ.
- Module 2 mục 11 chưa ghi giới hạn 150 cột cho bảng có form.
- Chưa thử thật: chuyển cả cây bằng giao diện, Google Sheet, `docker-compose.yml`, đăng nhập Google (`design/ha-tang.md` mục 4).
- Dữ liệu demo: bài test Work+ dùng đáp án tạm; có đáp án thật thì thêm `k` vào `../SoE_hub_demo-test.json` rồi `pnpm --filter @soe/api demo:seed --reset-onboarding`.
- Hộp chia sẻ: hàng Chủ sở hữu để trống dòng email nên cao hơn các hàng khác (12H-77).
- Rải rác 1/30 lượt: `stage2c1:261` đọc ô % ngay sau gõ khi chạy chung (12H-47B).

## Lỗi điện thoại để sau (Dương 04/12: không kiểm điện thoại lúc này)
- Ngăn chi tiết dòng ở 375px: chip `#1` xuống dòng, chip tên deal rỗng (10DB thấy, chưa rõ có từ trước).

- e2e phone `stage2c1` "menu Datahub, danh sách…" hết giờ ("Target page… closed"); có từ trước 12H-19 (tái hiện ở cc5e61d), không do 12H-19…25. Chưa tìm nguyên nhân.
- `stage2c1:109` phone: nút "Tạo datahub" nằm trong menu "Thao tác của trang" ở 375px (từ 12H-38).

## Câu hỏi còn mở (chờ Dương)

- Lỗi chưa rõ nguyên nhân (chập chờn chưa tái hiện): đã gác, ghi ở `design/chua-ro-nguyen-nhan.md`.
- Việc giao diện để sau: tab đang chọn ở Onboarding rỗng; nhãn cột lưới cắt không có "…".
- Bảng lệnh ⌘K: đã có trang + Workhub (10L-C); nguồn datahub, form, dashboard chưa có (thêm bằng `useSource`, cần tìm kiếm xuyên module). Ước 4–6M token.
- Guest xem dashboard: cờ `guest_visible` theo dashboard có đúng ý Module 1 mục 5.2 không, hay cấp theo từng dashboard ở khung cấp dữ liệu? Nhật ký xem dashboard chỉ ghi lần mở.
- Grid và trình đọc màn hình: có bắt buộc bảng DOM song song không. Cột Mã dòng `#<số>` hay uuid ở export/API.
- Đối soát công thức: ngân sách 1.000.000 dòng/đêm, chờ 5 s là giá trị tự chọn.
- Deal: cây tạo trước 4.4 giữ `Đã thu` là cột thường; bảng Tiền về "chỉ Manager" làm bằng khoá phân chia theo cột `Người xem` luôn trống.