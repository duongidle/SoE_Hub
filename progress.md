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

- [x] 10H Custom field ba vùng (3.3): 10H-A (server) `40b1f09`; 10H-B (web: tab Trường kèm bộ mặc định của cây cho Manager, ô nhập, Phiếu duyệt, hộp trường bắt buộc, nhóm/lọc/sắp xếp/Kanban theo trường). Test 10H-B: `pnpm typecheck`, `pnpm lint` sạch; `pnpm exec vitest run apps/web/test/workhub apps/api/test/workspace apps/api/test/openapi.test.ts apps/api/test/ban-do-code.test.ts packages/db/test/journal.test.ts`: 20 file, 253 pass, 0 fail, 0 skip (mã `e66407e`, tài liệu sau đó không đổi code); e2e `workhub-fields` desktop 5 pass (chạy để chụp ảnh, xem 10P).
- [ ] 10I (10I-A server xong; 10I-B web chưa) Editor kiểu Notion dùng chung Knowledge (3.2), phiên bản nội dung (Mô tả, Kết quả, ghi chú list), comment theo đoạn, file đính kèm bình luận, ô ma trận "Sửa nhóm", "Sửa ghi chú". 40–45M
  Test 10I-A: `pnpm typecheck`, `pnpm lint` sạch; `pnpm exec vitest run apps/api/test/workspace- apps/api/test/onboarding-workhub.test.ts apps/api/test/worker.test.ts apps/api/test/openapi.test.ts apps/api/test/ban-do-code.test.ts packages/db/test/journal.test.ts apps/api/test/files.test.ts`: 0 lỗi (workspace-content 10 test mới; mã `0167732`, tài liệu sau đó không đổi code).
- [ ] 10J Chuỗi duyệt bốn hành động (3.5), mẫu list + áp mẫu vào deal + nhân bản list (2.7), chống trùng việc AI tạo theo nội dung. 30–35M
- [ ] 10K Dạng xem Bảng (dùng lại grid Datahub), Ma trận Eisenhower, Gantt kèm phụ thuộc theo mục 9.2 (9.2, 9.4). 30–35M
- [ ] 10L Bộ lọc nâng cao kèm chế độ biểu thức, view đã lưu, tag nhiều tầng (9.5); chọn nhiều, chuột phải, Xử lý Inbox, kéo thả các dạng còn lại; Ctrl+K, phím tắt (9.7). 35–40M
- [ ] 10M Focus, Sticky, cửa sổ nổi có ghim (9.6), Summary (9.7). 30–35M
- [ ] 10N Workload đầy đủ kèm trung vị giờ Focus (8.1), tab Workload, ca, nghỉ trưa khoá, kéo mép Lịch, giờ yên lặng Web Push. 30–35M
- [ ] 10O Trang Các list, cờ cần chú ý (2.6), nguồn chỉ số (5.5, Opus tra `mt_sources` trước), form tự Xong khi nộp (5.2), "Việc của người đã rời" (4.2), kỳ riêng ở Việc theo deal. 30–35M
- [ ] 10P Kiểm thử đợt 2: e2e đúng phần mới và bị ảnh hưởng, load test lại màn có custom field/bộ lọc. 15–20M

**Bàn giao 10I-A → 10I-B** (server xong; lệnh test + mã commit ở dòng 10I). Chi tiết quyết định: `design/module10-quyet-dinh-khi-code.md` mục 10I-A; bản đồ: `design/ban-do-code.md` mục Module 10.
- **Phiên bản:** `workspace.content.version.list` {object_type `task|list`, object_id, region `description|result|note`} (mới nhất trước, có `saved_by_name`, `saved_at`, `restored_from`), `.get` {id} (đủ `content`, `text`, để so sánh hai bản ở web), `.restore` {id, `version` hiện hành: của nội dung với Mô tả/Kết quả, của list với ghi chú}. Gộp 10 phút làm ở server; web không cần làm gì.
- **Ghi chú list:** lệnh mới `PUT /workspace/lists/:id/note` (`workspace.list.note.set` {id, version của list, note JSON, goal?}); quyền theo ô `edit_notes` (`workspace.list.get` đã trả `edit_notes` trong `can`). Web chuyển ghi chú từ `list.update` sang lệnh này; `edit_sections`, `edit_notes` đặt bằng `workspace.list.permission.set` (đã có, thêm hai ô vào tab Phân quyền nếu chưa hiện).
- **Neo trong Tiptap:** mark `commentAnchor` (`attrs: { id }`, nên khai `excludes: ""` để chồng được nhiều neo; id chuỗi 8–64 ký tự `[A-Za-z0-9_-]`, dùng uuid). Dạng JSON: `{ type: "text", text, marks: [{ type: "commentAnchor", attrs: { id } }] }`. Web phải LƯU nội dung (có mark) rồi mới gọi `workspace.comment.create` {object_type task|list, object_id, body, anchor: { region, mark_id, quote }, file_ids?}; chưa lưu thì lỗi `anchor_mark_missing`. Trả lời không có `anchor`. `workspace.comment.list` trả thêm `anchor_state` (`ok|changed|removed`), `anchor_current`, `resolved`, `files` [{file_id, filename, content_type, size_bytes}]. `workspace.comment.resolve` {id, resolved}. Đoạn `removed`: hiện "đoạn đã bị xoá" kèm `anchor.quote`; `changed`: "đoạn gốc đã đổi".
- **File bình luận:** tải bằng `file.upload.init/complete` rồi `file_ids` (tối đa 5) ở `comment.create`/`comment.update` (update gửi đủ bộ mới); link tải `GET /workspace/comments/:id/files/:file_id/download-url`.
- **Web (10I-B) cần làm:** tách editor dùng chung từ `RichField` (`apps/web/src/pages/workhub/panel-parts.tsx`) và `apps/web/src/pages/knowledge/editor.tsx`, `list-overview.tsx` (ghi chú list); menu `/`, khối, markdown, tô neo (mark `commentAnchor`) và lề bình luận; tab Lịch sử phiên bản (xem, so sánh, khôi phục); `comments.tsx` theo đoạn + file + giải quyết. Không làm mất chỗ chờ `writes` của nút Báo xong/Duyệt (`task-panel.tsx`).
- **Cho 10J/10K (từ 10H):** `RegionFields region="review"`, `RequiredFieldsDialog`, `setTaskFields`, `assertRequiredFilled`; `useFieldDefs`, `useFieldValues`, `FieldInput`; `workspace.field.values` (tối đa 5000 việc/list). Chưa làm ở 10H: giá trị trường trên hàng việc, sửa hàng loạt, e2e `workhub-fields` chạy lại ở 10P, load test lọc theo trường (10P).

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