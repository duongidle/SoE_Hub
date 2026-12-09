# Tiến độ

Cập nhật: 09/12/2026

## Trạng thái

- **Phiên bản: v0.1 hoàn thiện (05/12/2026, Dương chốt)** — bản đầu tiên để dùng thử (MVP). Mọi test cả bộ pass trên mã `b5e9cfb` (bên dưới). Đã push `dev` và `main`.
- **Thiết kế:** Module 0–12 đã chốt. Module 10 (Workhub) chốt 09/12/2026 trên nền đề xuất của Khuê: `design/module10-workspace.md` (quyết định ở mục 0, ba đợt ở mục 16); các module bị đổi có ghi chú "Đổi bởi Module 10" ở đầu file; `update_v1.md` đã gỡ Web Push và bình luận theo dòng (kéo vào Stage 10), thêm mục Module 10. Menu "Workhub" vẫn là trang "đang phát triển" tới khi code. Automation hoãn.
- **Code:** Stage 0–9, 11, 12 xong (Stage 5–7 bản rút gọn; Stage 8–9 test tối giản). 12H (sửa giao diện sau dùng thử, 12H-1…12H-78, 28/11–04/12) xong; chi tiết từng mục ở `design/module12-quyet-dinh-khi-code.md`, thiết kế ở `design/module12-giao-dien.md` mục "Sửa sau dùng thử". Đợt 04/12 (12H-65…78): tiêu đề lưới, kéo thả thứ tự cột/bảng/dashboard, thứ tự bảng template Deal do chủ template đặt (migration 0041), hộp chia sẻ theo phạm vi, bộ chọn thời gian dùng chung, ghim dashboard được chia sẻ, thanh lọc dùng chung (FilterCard), URL gọn 22 ký tự (`packages/shared/src/short-id.ts`).
- **Quyết định 04/12 (Dương):** `replaces` của skill chỉ trỏ skill của chính tác giả; chuyển giao Module 1 không chuyển skill/bài Knowledge; chỉ chủ template đổi thứ tự bảng template Deal, thứ tự chung cho mọi người nhận; ghim được mọi dashboard mình xem được; URL dùng mã base62 22 ký tự, link cũ UUID chuyển hướng.
- **Mốc test cả bộ gần nhất (05/12, hồi quy trước v0.1), mã b5e9cfb:** vitest `DH_EQUIV_EDITS=2500 pnpm test`: 1470 pass / 0 fail / 10 skip (3 file skip: golden cần `examples/`). e2e desktop cả bộ `node apps/web/e2e/run.mjs --project=desktop`: 210 pass / 0 fail / 0 flaky / 3 skip, worker không còn lỗi "already exists". e2e phone `stage12e2`: 5 pass. Lỗi đã sửa đợt này: (1) tên view SQL trùng ("relation already exists"): hậu tố là 12 hex cuối của id thay vì 6 hex đầu (UUIDv7 = giờ), migration `0042`, khoá tuần tự; test `datahub-infra` (commit 73e1d92). (2) `stage3c2:334`, `stage3e:364`: Radix trả focus về nút menu bằng timer; máy bận thì timer chạy muộn, kéo focus khỏi hộp lọc vừa mở nên hộp đóng; `keepFocusIfMoved` trong `popover.tsx` (Popover, Menu); tái hiện bằng làm chậm timer trong `stage3c2`. (3) `stage2c3:220`: `focusLater` của ô công thức đặt con trỏ trong một frame chạy muộn, giữa lúc đang gõ nên chữ bị đảo ("=[Doanh thu] [Không có] *"); chỉ đặt khi ô còn đúng nội dung vừa đưa vào; test giữ frame trong `stage2c3` (commit b5e9cfb). Trước đó: `ViewAutosave` báo "đã lưu" sớm (c7b8ad5), spec 2c2 trả cột sai vị trí, `datahub-view-query` phụ thuộc ngày, đường dẫn `ban-do-code`, openapi, lint `gen-theme-images`, `openSelect` (ef06375). Chưa tái hiện lại, đã gác: `stage2c2` "bảng rất lớn" 1 lần "#LOADING", `stage4-7:102` toast 1 lần (không thấy trong lượt cuối). Không chạy hai lệnh vitest song song (chung DB); không chạy hai lượt e2e chồng nhau (chung cổng 5273/3100 và DB `soe_hub_e2e`).
- **Sửa 05/12 (danh sách phản hồi Dynamic Form):** tên người điền, ngày dd/mm/yyyy, Tải thêm, ẩn cột Kết quả khi không phải bài kiểm tra. Test: typecheck, lint, vitest `form-quiz` + `form` 44 pass, e2e desktop `stage7` + `stage12e2` 9 pass.
- **Sửa 05/12 (lỗi 500 danh sách phản hồi form >50 câu):** `dataSelect` (`rows-read.ts`) dùng một `jsonb_build_object` cho mọi cột chọn, Postgres giới hạn 100 đối số (50 cặp) nên form Work+ Advanced (~125 cột) lỗi; nay chia từng 50 cặp rồi nối `||`. Lỗi có từ trước 39a26a3. Test `form-quiz` (60 câu): `form-quiz` + `form` 45 pass, typecheck, lint sạch.
- **Việc dời:** thiết kế đã chốt nhưng dời → `design/update_v1.md`; giao diện → `design/stage12.md`.

## Đang làm: Stage 10 Workhub, đợt 1 (Dương chốt phạm vi 09/12)

Thiết kế: `design/module10-workspace.md` (mục 16 bảng bước con và ước token; mục 12.2 số đo). Mỗi bước con hai agent Sonnet (A server, B web) trừ khi ghi khác. Không làm bảng quyền tính sẵn ở đợt 1 (một hàm quyền xem dùng chung, UNION; cấm viết một điều kiện OR).

- [ ] 10A Lõi việc (server): **A1 xong (mã `6f4a61d`)**: bảng `ws_*` + migration `0043`, việc, việc con, Họp, trạng thái, tick, riêng tư, hàm quyền xem, Inbox, lịch sử trường, `workspace.task.create`. **A2 còn:** lệnh list (team/cá nhân), thư mục, nhóm, đội ngũ, công tắc "Thấy việc của người khác", chuyển giao (bàn giao ở mục "Bàn giao 10A1 → 10A2")
- [ ] 10B Luồng giao việc (server): duyệt một lượt + Trả lại + cài đặt ba cấp, xin dời hạn, việc lặp, nhận diện nhập nhanh, tag, đính kèm; thông báo, nhắc hạn (tổng quát engine Module 6), bản tin
- [ ] 10C1 Web lõi: Inbox, Hôm nay, Việc của tôi, Tôi giao, ngăn chi tiết, nhập nhanh, đính kèm, Nhân viên của tôi, 375px
- [ ] 10C2 Trang list; Danh sách, Kanban, Lịch kèm kéo thả
- [ ] 10D Dòng gắn, mục Việc ở ngăn chi tiết dòng, Việc theo deal, cột Việc tiếp theo (+ template, bù cột, view), bình luận chung
- [ ] 10E Onboarding thành lớp hiển thị (Module 9), cờ chỉ người thật tick, seed
- [ ] 10F Web Push, 6 tool MCP, OpenAPI, Bruno
- [ ] 10G Kiểm thử đợt 1

### Bàn giao 10A1 → 10A2 (09/12/2026)

- **Việc con theo riêng tư của việc cha (Opus chốt 09/12, mã sửa nằm ở commit sau `caf6d50`, `visibility.ts` `recomputePrivacy`).** **Test đã chạy:** `pnpm typecheck` sạch, `pnpm lint` sạch; `pnpm exec vitest run apps/api/test/workspace` 25 pass / 0 fail / 0 skip (sau sửa việc con); phần dùng chung đã sửa (`permissions.ts`, `ai-policy.ts`, `modules/index.ts`): `ai-connections`, `permissions`, `http`, `ai-policy`, `ban-do-code` 100% pass. `openapi.test.ts`: 1 đỏ có chủ ý (Bruno thiếu 14 endpoint `workspace`, sẽ gom Bruno ở 10F); file `docs/api/openapi.json` đã sinh lại. Không chạy cả bộ vitest, không chạy e2e (quy định 09/12).
- **Bảng** (`packages/db/src/schema/workspace.ts`, migration `0043_workspace.sql`, đã có index một phần và trigram tên): `ws_tasks`, `ws_task_contents`, `ws_task_watchers`, `ws_task_history`, `ws_lists` (`kind` team/personal, `tree_id` = Manager của cây, `owner_id`, `status`, `approval`, `folder_id`), `ws_list_members` (`role` manager|member|follower), `ws_list_permissions` (`permission` = `see_others`... , không có dòng = bật), `ws_sections`, `ws_folders`. Cột còn thiếu của list (icon, màu, mục tiêu, ghi chú, người duyệt mặc định, ưu tiên, dạng xem...) thêm bằng migration mới.
- **Lệnh/truy vấn đã có** (`apps/api/src/modules/workspace/index.ts`): `workspace.task.create|update|get|list|inbox|history|status.set|complete|cancel|wont_do|reopen|watcher.add|watcher.remove|content.set`. Quyền `workspace:task:read|write`. Chi tiết quyết định: `design/module10-quyet-dinh-khi-code.md`; chỗ gọi vào: `design/ban-do-code.md` mục Module 10.
- **Hàm quyền xem:** `taskVisibleSql(viewer, { ids? })` + `viewerOf(ctx)` + `recomputePrivacy(db, { ids | listId })` ở `workspace/visibility.ts`. 10A2 phải: (1) gọi `recomputePrivacy(db, { listId })` khi đổi loại list cá nhân ↔ team và khi đổi thành viên/công tắc không cần (công tắc không ảnh hưởng `is_private`); (2) mọi lệnh list ghi bảng `ws_lists`, `ws_list_members`, `ws_list_permissions`, `ws_folders`, `ws_sections` có dấu `/*scope...*/` (đã đăng ký bảng có chủ, chốt chặn bắt thiếu); (3) việc rời list khi list xoá mềm / người nhận rời đội ngũ về Inbox (`list_id = NULL` rồi `recomputePrivacy`); (4) `checkListForTask` (`tasks.ts`) đang đọc `ws_lists` + `ws_list_members`: list `done`/`archived` không nhận việc, list cá nhân chỉ giao cho chính chủ.
- **`workspace.task.create` dùng nội bộ:** `createTask(ctx, input)` ở `tasks.ts` (chạy trong giao dịch của ctx gọi; người giao khác người gọi chỉ khi actor là tài khoản hệ thống). Chưa nhận dòng gắn (10D) và chưa có nguồn nhắc hẹn/Onboarding (10B, 10E).
- **Chưa làm ở 10A1 (đã ghi):** sự kiện outbox/SSE của việc, `ws_content_versions`, chuyển giao (Module 1 mục 8) cho việc, duyệt (`review`), cờ `human_only` cho Onboarding (có cột và chặn AI, chưa có nơi đặt từ Onboarding). Hiệu năng chưa đo ở 500.000 việc (10G).
- **Còn hỏi Opus (nhỏ):** có cần nhánh "người giao việc cha thấy mọi việc con công" không (cuối `design/module10-quyet-dinh-khi-code.md`).

## Bước tiếp: v1 (update đầu tiên)

v1 = `design/update_v1.md` + Workhub (Module 10). Dương chốt 05/12/2026.

1. Module 10 (Workhub): thiết kế và phạm vi đợt 1 đã chốt 09/12 (mục "Đang làm" ở trên). Việc tiếp: giao 10A2 cho Sonnet (10A1 xong). Trước bước chạm engine chỉ số (mục 5.5) Opus tra `mt_sources` và đưa phương án; trước bước Onboarding (mục 5.2) tra code `apps/api/src/modules/onboarding/`. Số đo hiệu năng 09/12 ở mục 12.2 (DB thử đã xoá).
2. `design/update_v1.md`: rà phạm vi theo `design/kinh-nghiem-quyet-dinh.md`, Dương chốt thứ tự rồi làm.
3. Kết thúc v1 bằng một lượt kiểm thử cả bộ như v0.1.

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

- e2e phone `stage2c1` "menu Datahub, danh sách…" hết giờ ("Target page… closed"); có từ trước 12H-19 (tái hiện ở cc5e61d), không do 12H-19…25. Chưa tìm nguyên nhân.
- `stage2c1:109` phone: nút "Tạo datahub" nằm trong menu "Thao tác của trang" ở 375px (từ 12H-38).

## Câu hỏi còn mở (chờ Dương)

- Lỗi chưa rõ nguyên nhân (chập chờn chưa tái hiện): đã gác, ghi ở `design/chua-ro-nguyen-nhan.md`.
- Việc giao diện để sau: tab đang chọn ở Onboarding rỗng; nhãn cột lưới cắt không có "…".
- Bảng lệnh ⌘K (nhảy tới trang, datahub, form, dashboard): cần tìm kiếm xuyên module. Ước 6–10M token.
- Guest xem dashboard: cờ `guest_visible` theo dashboard có đúng ý Module 1 mục 5.2 không, hay cấp theo từng dashboard ở khung cấp dữ liệu? Nhật ký xem dashboard chỉ ghi lần mở.
- Grid và trình đọc màn hình: có bắt buộc bảng DOM song song không. Cột Mã dòng `#<số>` hay uuid ở export/API.
- Đối soát công thức: ngân sách 1.000.000 dòng/đêm, chờ 5 s là giá trị tự chọn.
- Deal: cây tạo trước 4.4 giữ `Đã thu` là cột thường; bảng Tiền về "chỉ Manager" làm bằng khoá phân chia theo cột `Người xem` luôn trống.
