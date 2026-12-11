# Tiến độ

Cập nhật: 11/12/2026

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

## Stage 10 Workhub, đợt 2: xong (11/12)

10H–10P xong, chi tiết từng bước và quyết định ở `design/module10-quyet-dinh-khi-code.md`. E2e cuối đợt (desktop): `stage9` 2 pass; `workhub-core, -deal, -editor, -templates, -push, -views, -list` 44 pass; `workhub-filters` 13, `workhub-lists` 8 pass (10P-A). Load test 500k việc (DB 5544, mã `f29897b`): đạt trừ các phép chấp nhận ở thiết kế mục 12.2. Còn treo (Dương thử tay): Web Push thật trên Chrome, cửa sổ nổi PiP/`window.open` của Focus, nhấn giữ trên điện thoại thật.

## Đang làm: Stage 10 Workhub, đợt 3 (mục 16 dòng Đợt 3)

Mỗi bước con hai agent Sonnet (A server, B web). Test tối giản. Google chạy chế độ thử với localhost; cần Google Cloud project của công ty (Dương tạo, ứng dụng Internal) để thử thật.

- [ ] 10Q Phiên bản file + trích văn bản (Module 0), Tài liệu của list (2.5). **10Q-A server xong 11/12** (mã ad45afa; test: `pnpm exec vitest run apps/api/test/workspace apps/api/test/files apps/api/test/knowledge apps/api/test/feedback apps/api/test/aihub apps/api/test/mcp apps/api/test/datahub-columns apps/api/test/onboarding-workhub apps/api/test/openapi.test.ts apps/api/test/ban-do-code.test.ts apps/api/test/text-extract.test.ts packages/db/test/journal.test.ts`: 37 file, 433 pass / 0 fail / 0 skip sau khi sửa kỳ vọng `workspace.search` thêm `docs`; typecheck, lint sạch). **10Q-B web: chưa làm** (màn Tài liệu, hộp quyền, xem trước, Ctrl+K nguồn tài liệu, e2e viết sẵn chưa chạy).

### Bàn giao 10Q-A → 10Q-B

- Chi tiết quyết định: `design/module10-quyet-dinh-khi-code.md` mục 10Q-A; bản đồ: `design/ban-do-code.md` mục Module 10 (10Q-A). Tất cả lệnh `workspace.doc.*` có trong OpenAPI và Bruno.
- Quy trình file: `file.upload.init` + PUT + `file.upload.complete` (Module 0) rồi `workspace.doc.create {list_id, file_id, name?, note?}` (phiên bản 1) hoặc `workspace.doc.version.add {id, file_id, note?}`. Link Drive: `workspace.doc.link.create {list_id, url, name, note?}` (chỉ drive.google.com, docs.google.com; tên người gõ, chưa đọc từ Google).
- Đọc: `workspace.doc.list {list_id, kind?, source? task|upload, uploader_id?, task_id?, section_id?, from?, to?, limit, offset}` trả `{items, total}`; `workspace.doc.get {id}` thêm `versions[]` và `perms` (chỉ người tải, Quản lý list); mỗi tài liệu có `can {edit, download, new_version, delete, set_perms}`, `text {status pending|done|skipped|failed, truncated}`, `task {id,name,status}` (null nếu không xem được việc), `version`, `version_count`, `block_download`.
- Quyền: `workspace.doc.perms.set {id, block_download?, hidden?[], viewers?[], editors?[]}` (danh sách gửi lên thay cả danh sách cũ; thiếu thì giữ). Lỗi cần hiện: `doc_edit_forbidden, doc_version_forbidden, doc_delete_forbidden, doc_perms_forbidden, upload_forbidden, cannot_hide, person_twice, person_not_allowed, personal_list, current_version, already_current, not_drive_link, drive_no_versions, drive_no_download, download_blocked`.
- Xem trước và tải: `workspace.doc.view {id, version_no?}` trả `mode inline|text|link|none` (`inline`: `url` ảnh/PDF 120 giây; `text`: văn bản đã trích, `text_status` pending thì hỏi lại sau; `link`: `url` Drive), `can_download`. `workspace.doc.download {id, version_no?}` trả `{url, filename, version}`, bị chặn thì lỗi `download_blocked` (ẩn nút tải theo `can.download`).
- Đính kèm của việc (`workspace.task.get` → `attachments[]`) có thêm `doc_id, version, download_blocked`; tên/size/loại là của phiên bản hiện hành; tải qua `workspace.task.attachment.url` như cũ. Tài liệu bị ẩn với người xem thì không có trong `attachments`.
- Tìm: `workspace.doc.search {q, list_id?, limit}` trả `items[]` có `match name|note|task|content` và `snippet` (từ khoá trong « »). Ctrl+K: `workspace.search` có nhóm `docs` ([{id, name, list_id, list_name, kind, filename, version, match, snippet}]); mở tài liệu bằng `workspace.doc.get` (đường web chưa có, B đặt).
- Sự kiện làm mới: `ws.list.changed` với `change = documents_changed` (payload `list_id`).
- Trích văn bản chạy ở `worker.ts` (vòng `startTextExtractLoop`); trong dev phải bật worker thì `text.status` mới chuyển từ pending sang done. Nợ: không có nút "thử lại" cho `failed`; chưa có tìm "sai chính tả nặng"; load test 5.000 đo 11–46 ms, load test lớn để 10S.
- [ ] 10R Form tạo việc (5.3); Google: nối tài khoản (Calendar chỉ đọc, Drive), bộ đệm lịch, họp trừ sức chứa Workload, "Gắn vào deal", Drive Picker, dán link Drive thành tên (3.10, 8.2). 10R-A server, 10R-B web.
- [ ] 10S Kiểm thử đợt 3 (e2e phần mới + bị ảnh hưởng). Sau đó: đóng Module 10, rà `update_v1.md` với Dương.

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