# Tiến độ

Cập nhật: 10/12/2026

## Trạng thái

- **Phiên bản: v0.1 hoàn thiện (05/12/2026, Dương chốt)** — bản đầu tiên để dùng thử (MVP). Mọi test cả bộ pass trên mã `b5e9cfb` (bên dưới). Đã push `dev` và `main`.
- **Thiết kế:** Module 0–12 đã chốt. Module 10 (Workhub) chốt 09/12/2026 trên nền đề xuất của Khuê: `design/module10-workspace.md` (quyết định ở mục 0, ba đợt ở mục 16); các module bị đổi có ghi chú "Đổi bởi Module 10" ở đầu file; `update_v1.md` đã gỡ Web Push và bình luận theo dòng (kéo vào Stage 10), thêm mục Module 10. Automation hoãn.
- **Code:** Stage 0–9, 11, 12 xong (Stage 5–7 bản rút gọn; Stage 8–9 test tối giản). 12H (sửa giao diện sau dùng thử, 12H-1…12H-78, 28/11–04/12) xong; chi tiết từng mục ở `design/module12-quyet-dinh-khi-code.md`, thiết kế ở `design/module12-giao-dien.md` mục "Sửa sau dùng thử". Đợt 04/12 (12H-65…78): tiêu đề lưới, kéo thả thứ tự cột/bảng/dashboard, thứ tự bảng template Deal do chủ template đặt (migration 0041), hộp chia sẻ theo phạm vi, bộ chọn thời gian dùng chung, ghim dashboard được chia sẻ, thanh lọc dùng chung (FilterCard), URL gọn 22 ký tự (`packages/shared/src/short-id.ts`).
- **Quyết định 04/12 (Dương):** `replaces` của skill chỉ trỏ skill của chính tác giả; chuyển giao Module 1 không chuyển skill/bài Knowledge; chỉ chủ template đổi thứ tự bảng template Deal, thứ tự chung cho mọi người nhận; ghim được mọi dashboard mình xem được; URL dùng mã base62 22 ký tự, link cũ UUID chuyển hướng.
- **Mốc test cả bộ gần nhất (05/12, hồi quy trước v0.1), mã b5e9cfb:** vitest `DH_EQUIV_EDITS=2500 pnpm test`: 1470 pass / 0 fail / 10 skip (3 file skip: golden cần `examples/`). e2e desktop cả bộ `node apps/web/e2e/run.mjs --project=desktop`: 210 pass / 0 fail / 0 flaky / 3 skip, worker không còn lỗi "already exists". e2e phone `stage12e2`: 5 pass. Lỗi đã sửa đợt này: (1) tên view SQL trùng ("relation already exists"): hậu tố là 12 hex cuối của id thay vì 6 hex đầu (UUIDv7 = giờ), migration `0042`, khoá tuần tự; test `datahub-infra` (commit 73e1d92). (2) `stage3c2:334`, `stage3e:364`: Radix trả focus về nút menu bằng timer; máy bận thì timer chạy muộn, kéo focus khỏi hộp lọc vừa mở nên hộp đóng; `keepFocusIfMoved` trong `popover.tsx` (Popover, Menu); tái hiện bằng làm chậm timer trong `stage3c2`. (3) `stage2c3:220`: `focusLater` của ô công thức đặt con trỏ trong một frame chạy muộn, giữa lúc đang gõ nên chữ bị đảo ("=[Doanh thu] [Không có] *"); chỉ đặt khi ô còn đúng nội dung vừa đưa vào; test giữ frame trong `stage2c3` (commit b5e9cfb). Trước đó: `ViewAutosave` báo "đã lưu" sớm (c7b8ad5), spec 2c2 trả cột sai vị trí, `datahub-view-query` phụ thuộc ngày, đường dẫn `ban-do-code`, openapi, lint `gen-theme-images`, `openSelect` (ef06375). Chưa tái hiện lại, đã gác: `stage2c2` "bảng rất lớn" 1 lần "#LOADING", `stage4-7:102` toast 1 lần (không thấy trong lượt cuối). Không chạy hai lệnh vitest song song (chung DB); không chạy hai lượt e2e chồng nhau (chung cổng 5273/3100 và DB `soe_hub_e2e`).
- **Sửa 05/12 (lỗi 500 danh sách phản hồi form >50 câu):** `dataSelect` (`rows-read.ts`) dùng một `jsonb_build_object` cho mọi cột chọn, Postgres giới hạn 100 đối số (50 cặp) nên form Work+ Advanced (~125 cột) lỗi; nay chia từng 50 cặp rồi nối `||`. Lỗi có từ trước 39a26a3. Test `form-quiz` (60 câu): `form-quiz` + `form` 45 pass, typecheck, lint sạch.
- **Việc dời:** thiết kế đã chốt nhưng dời → `design/update_v1.md`; giao diện → `design/stage12.md`.

## Stage 10 Workhub, đợt 1: xong (10/12)

10A–10G xong, chi tiết từng bước ở `design/module10-quyet-dinh-khi-code.md` và git log. Load test 500k việc 21/21 đạt (p95 60 lượt, mã `4514ce3`, file quyết định mục 10G2). Đã push `dev`, `main` ở `5845fc8` (Dương 10/12). Còn treo: Web Push thật trên Chrome (Dương thử tay), e2e 375px, vitest và e2e cả bộ khi đóng v1.

## Đang làm: Stage 10 Workhub, đợt 2 (Dương 10/12: làm hết mục 16 đợt 2, không dời; xong tự sang đợt 3)

Mỗi bước con hai agent Sonnet (A server, B web). Test tối giản (CLAUDE.md). Ước token chưa đo.

- [~] 10H Custom field ba vùng (3.3). **10H-A (server) xong, mã `40b1f09`**; còn 10H-B (web: định nghĩa trường, ô nhập, trường bắt buộc chặn nút, bộ trường mặc định của cây, lọc/nhóm). 30–35M
- [ ] 10I Editor kiểu Notion dùng chung Knowledge (3.2), phiên bản nội dung (Mô tả, Kết quả, ghi chú list), comment theo đoạn, file đính kèm bình luận, ô ma trận "Sửa nhóm", "Sửa ghi chú". 40–45M
- [ ] 10J Chuỗi duyệt bốn hành động (3.5), mẫu list + áp mẫu vào deal + nhân bản list (2.7), chống trùng việc AI tạo theo nội dung. 30–35M
- [ ] 10K Dạng xem Bảng (dùng lại grid Datahub), Ma trận Eisenhower, Gantt kèm phụ thuộc theo mục 9.2 (9.2, 9.4). 30–35M
- [ ] 10L Bộ lọc nâng cao kèm chế độ biểu thức, view đã lưu, tag nhiều tầng (9.5); chọn nhiều, chuột phải, Xử lý Inbox, kéo thả các dạng còn lại; Ctrl+K, phím tắt (9.7). 35–40M
- [ ] 10M Focus, Sticky, cửa sổ nổi có ghim (9.6), Summary (9.7). 30–35M
- [ ] 10N Workload đầy đủ kèm trung vị giờ Focus (8.1), tab Workload, ca, nghỉ trưa khoá, kéo mép Lịch, giờ yên lặng Web Push. 30–35M
- [ ] 10O Trang Các list, cờ cần chú ý (2.6), nguồn chỉ số (5.5, Opus tra `mt_sources` trước), form tự Xong khi nộp (5.2), "Việc của người đã rời" (4.2), kỳ riêng ở Việc theo deal. 30–35M
- [ ] 10P Kiểm thử đợt 2: e2e đúng phần mới và bị ảnh hưởng, load test lại màn có custom field/bộ lọc. 15–20M

**Bàn giao 10H-A → 10H-B** (test 10H-A: `pnpm exec vitest run apps/api/test/workspace apps/api/test/openapi.test.ts packages/db/test/journal.test.ts` mã `40b1f09`: 15 file, 203 pass, 0 fail, 0 skip; typecheck, lint sạch; thêm onboarding-workhub + stage1-misc 17 pass). Quyết định: `design/module10-quyet-dinh-khi-code.md` mục 10H-A; bản đồ: `design/ban-do-code.md` mục Module 10 (bullet "Custom field ba vùng").
- Lệnh (`field-ops.ts`): `workspace.field.list {list_id?, include_hidden}` (bỏ `list_id` = bộ mặc định của cây) → `{list_id, items: FieldOut[]}`; `field.create {list_id?, region: description|result|review, type, name, hint?, required, default_value?, config?}`; `field.update {id, name?, hint?, required?, default_value?, config?, version?}`; `field.reorder {list_id?, ids}` (đủ mọi trường đang hiện); `field.hide {id, hidden}` ("xoá" = ẩn); `workspace.task.fields.set {id, values: {<mã|tên>: giá trị}}` → `{changed, fields}`; `workspace.task.field_groups {field_id, list_id?, status, assignee_id?}` → `{groups: [{value, label, count}]}`. `complete` và `approval.decide` nhận thêm `fields`.
- `FieldOut`: id, list_id, region, type, name, hint, required, default_value, config, position, hidden, version. `workspace.task.get` trả thêm `fields: FieldValueOut[]` (= FieldOut + `value` dạng lưu, `label` dạng đọc, `round`, `can_edit`) và `can.fill_description_fields|fill_result_fields|fill_review_fields`. `task.history` có `field_name`, `field_type` cho dòng `field:<id>` (vùng Duyệt `field:<id>:<lượt>`).
- Lỗi có cấu trúc: `validation_error` + `details.reason`: `required_fields_missing` (kèm `region`, `fields: [{id, name}]`; Báo xong = `result`, Duyệt/Trả lại = `review`), `field_value_invalid` (kèm `field_id`, `field`), `field_not_found`, `field_type_not_allowed`, `field_name_taken`, `default_not_supported`, `default_invalid_for_config`, `reorder_invalid`, `too_many_fields`, `attachment_invalid`, `person_not_allowed`; `forbidden` + `reason: field_forbidden` (kèm `field`, `region`); `conflict` khi `version` lệch.
- Lọc/sắp xếp theo trường trên `workspace.task.list`: tên cột `cf_<mã trường bỏ dấu gạch>` trong `filter` và `sort`; `fields=id,cf_...` trả giá trị. Giá trị lưu: chọn một = id lựa chọn, nhiều = mảng id, người = uuid, file = mảng id file, ngày = `YYYY-MM-DD`.
- Phía web dùng lại: ô nhập/hiển thị/phân tích theo kiểu cột `apps/web/src/lib/datahub/cells.ts` (`displayText`, `editText`, `parseCellText`, `optionsOf`; nhận đối tượng cột `{type, config}`), ô trong ngăn dòng `apps/web/src/pages/datahub/row-panel.tsx`, bộ chọn `pickers.tsx`, người `components/ui/people-field.tsx`, file `pages/datahub/attachment-field.tsx`, trình sửa cột `pages/datahub/column-editor.tsx` (`ColumnAdapter`, dùng cho màn định nghĩa trường), form công khai `pages/form/renderer.tsx` (ô nhập từng kiểu).
- Còn thiếu ở server (không chặn 10H-B): cột trường ở dạng xem Bảng (10K), phiếu duyệt cho "Duyệt và chuyển tiếp" (10J, gọi lại `setTaskFields`, `assertRequiredFilled`), đo load test lọc theo trường (10P).

Đợt 3 (sau 10P): mục 16 dòng Đợt 3 (phiên bản file + trích văn bản Module 0, Tài liệu của list, Form tạo việc, Google: Calendar chỉ đọc, Drive picker, "Gắn vào deal" cho họp Google; Google chạy chế độ thử với localhost, domain thật Dương lo).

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
- Bảng lệnh ⌘K (nhảy tới trang, datahub, form, dashboard): cần tìm kiếm xuyên module. Ước 6–10M token.
- Guest xem dashboard: cờ `guest_visible` theo dashboard có đúng ý Module 1 mục 5.2 không, hay cấp theo từng dashboard ở khung cấp dữ liệu? Nhật ký xem dashboard chỉ ghi lần mở.
- Grid và trình đọc màn hình: có bắt buộc bảng DOM song song không. Cột Mã dòng `#<số>` hay uuid ở export/API.
- Đối soát công thức: ngân sách 1.000.000 dòng/đêm, chờ 5 s là giá trị tự chọn.
- Deal: cây tạo trước 4.4 giữ `Đã thu` là cột thường; bảng Tiền về "chỉ Manager" làm bằng khoá phân chia theo cột `Người xem` luôn trống.