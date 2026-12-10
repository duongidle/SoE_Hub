# Tiến độ

Cập nhật: 10/12/2026

## Trạng thái

- **Phiên bản: v0.1 hoàn thiện (05/12/2026, Dương chốt)** — bản đầu tiên để dùng thử (MVP). Mọi test cả bộ pass trên mã `b5e9cfb` (bên dưới). Đã push `dev` và `main`.
- **Thiết kế:** Module 0–12 đã chốt. Module 10 (Workhub) chốt 09/12/2026 trên nền đề xuất của Khuê: `design/module10-workspace.md` (quyết định ở mục 0, ba đợt ở mục 16); các module bị đổi có ghi chú "Đổi bởi Module 10" ở đầu file; `update_v1.md` đã gỡ Web Push và bình luận theo dòng (kéo vào Stage 10), thêm mục Module 10. Menu "Workhub" vẫn là trang "đang phát triển" tới khi code. Automation hoãn.
- **Code:** Stage 0–9, 11, 12 xong (Stage 5–7 bản rút gọn; Stage 8–9 test tối giản). 12H (sửa giao diện sau dùng thử, 12H-1…12H-78, 28/11–04/12) xong; chi tiết từng mục ở `design/module12-quyet-dinh-khi-code.md`, thiết kế ở `design/module12-giao-dien.md` mục "Sửa sau dùng thử". Đợt 04/12 (12H-65…78): tiêu đề lưới, kéo thả thứ tự cột/bảng/dashboard, thứ tự bảng template Deal do chủ template đặt (migration 0041), hộp chia sẻ theo phạm vi, bộ chọn thời gian dùng chung, ghim dashboard được chia sẻ, thanh lọc dùng chung (FilterCard), URL gọn 22 ký tự (`packages/shared/src/short-id.ts`).
- **Quyết định 04/12 (Dương):** `replaces` của skill chỉ trỏ skill của chính tác giả; chuyển giao Module 1 không chuyển skill/bài Knowledge; chỉ chủ template đổi thứ tự bảng template Deal, thứ tự chung cho mọi người nhận; ghim được mọi dashboard mình xem được; URL dùng mã base62 22 ký tự, link cũ UUID chuyển hướng.
- **Mốc test cả bộ gần nhất (05/12, hồi quy trước v0.1), mã b5e9cfb:** vitest `DH_EQUIV_EDITS=2500 pnpm test`: 1470 pass / 0 fail / 10 skip (3 file skip: golden cần `examples/`). e2e desktop cả bộ `node apps/web/e2e/run.mjs --project=desktop`: 210 pass / 0 fail / 0 flaky / 3 skip, worker không còn lỗi "already exists". e2e phone `stage12e2`: 5 pass. Lỗi đã sửa đợt này: (1) tên view SQL trùng ("relation already exists"): hậu tố là 12 hex cuối của id thay vì 6 hex đầu (UUIDv7 = giờ), migration `0042`, khoá tuần tự; test `datahub-infra` (commit 73e1d92). (2) `stage3c2:334`, `stage3e:364`: Radix trả focus về nút menu bằng timer; máy bận thì timer chạy muộn, kéo focus khỏi hộp lọc vừa mở nên hộp đóng; `keepFocusIfMoved` trong `popover.tsx` (Popover, Menu); tái hiện bằng làm chậm timer trong `stage3c2`. (3) `stage2c3:220`: `focusLater` của ô công thức đặt con trỏ trong một frame chạy muộn, giữa lúc đang gõ nên chữ bị đảo ("=[Doanh thu] [Không có] *"); chỉ đặt khi ô còn đúng nội dung vừa đưa vào; test giữ frame trong `stage2c3` (commit b5e9cfb). Trước đó: `ViewAutosave` báo "đã lưu" sớm (c7b8ad5), spec 2c2 trả cột sai vị trí, `datahub-view-query` phụ thuộc ngày, đường dẫn `ban-do-code`, openapi, lint `gen-theme-images`, `openSelect` (ef06375). Chưa tái hiện lại, đã gác: `stage2c2` "bảng rất lớn" 1 lần "#LOADING", `stage4-7:102` toast 1 lần (không thấy trong lượt cuối). Không chạy hai lệnh vitest song song (chung DB); không chạy hai lượt e2e chồng nhau (chung cổng 5273/3100 và DB `soe_hub_e2e`).
- **Sửa 05/12 (lỗi 500 danh sách phản hồi form >50 câu):** `dataSelect` (`rows-read.ts`) dùng một `jsonb_build_object` cho mọi cột chọn, Postgres giới hạn 100 đối số (50 cặp) nên form Work+ Advanced (~125 cột) lỗi; nay chia từng 50 cặp rồi nối `||`. Lỗi có từ trước 39a26a3. Test `form-quiz` (60 câu): `form-quiz` + `form` 45 pass, typecheck, lint sạch.
- **Việc dời:** thiết kế đã chốt nhưng dời → `design/update_v1.md`; giao diện → `design/stage12.md`.

## Đang làm: Stage 10 Workhub, đợt 1 (Dương chốt phạm vi 09/12)

Thiết kế: `design/module10-workspace.md` (mục 16 bảng bước con và ước token; mục 12.2 số đo). Mỗi bước con hai agent Sonnet (A server, B web) trừ khi ghi khác. Không làm bảng quyền tính sẵn ở đợt 1 (một hàm quyền xem dùng chung, UNION; cấm viết một điều kiện OR).

- [x] 10A Lõi việc (server): **A1 xong (`6f4a61d`, `dc38d76`), A2 xong (mã code `2b42104`, bản đồ sửa ở commit sau)**: list team/cá nhân, đội ngũ, công tắc "Thấy việc của người khác", thư mục, nhóm, ghim, sự kiện outbox, chuyển giao, nhánh quyền việc con. Opus rà A2 rồi mới đánh dấu "Đã xong" ở CLAUDE.md
- [x] 10B Luồng giao việc (server): **10B1 xong** (duyệt, dời hạn, lặp, nhập nhanh, tag, đính kèm, tự rời list; migration 0045). **10B2 xong (mã code `ed7934a`)**: 13 loại thông báo `workspace.*`, nhắc hạn việc trên engine chung `notification/due-engine.ts` (Deal dùng lại, hành vi giữ), nhắc theo giờ, bản tin có phần Workhub, lệnh `workspace.due_rules.get|set`; migration 0046. Opus rà 10B2
- [x] 10C1 Web lõi (mã code `7f65fd3`): khung Workhub, nhập nhanh, Inbox, Hôm nay, Việc của tôi, Tôi giao, ngăn chi tiết (duyệt, dời hạn, lặp, tag, đính kèm, việc con, lịch sử), Nhân viên của tôi, thông báo `workhub`, 375px. Test: typecheck, lint sạch; `vitest run apps/web/test/workhub-model.test.ts` 11 pass; spec `workhub-core.spec.ts` viết sẵn chưa chạy. Opus rà 10C1
- [ ] 10C2 Trang list; Danh sách, Kanban, Lịch kèm kéo thả. **10C2A xong (mã code `5da64d4`)**: `workspace.staff.overview|tasks` (một nơi tính Nhân viên của tôi), `version` ở `children` của `task.get`, "7 ngày tới", thư mục trong thanh bên. Test: typecheck, lint sạch; `vitest run apps/api/test/workspace apps/web/test/workhub-model.test.ts` 144 pass (8 file, kèm `workspace-staff.test.ts` 3 test). Chưa làm, chờ Opus: Xử lý Inbox, chọn nhiều, "Việc của người đã rời" (câu 7 ở file quyết định). **10C2B xong (mã code `503c821`)**: trang list (`?list=&tab=&xem=`), Tổng quan, cài đặt list (thông tin, đội ngũ, duyệt và công tắc "thấy việc của người khác", nhóm), Danh sách/Kanban/Lịch kèm kéo thả, tạo list/thư mục ở thanh bên, 375px. Test: typecheck, lint sạch; `vitest run apps/web/test/workhub-list.test.ts workhub-model.test.ts` 29 pass; spec `workhub-list.spec.ts` viết sẵn chưa chạy; tự chụp ảnh desktop và 375px, kéo thả thử tay (Kanban nhóm/trạng thái, khay vào Lịch) chạy đúng. Câu hỏi 8, 9 ở file quyết định. Opus rà 10C2B
- [ ] 10D Dòng gắn, mục Việc ở ngăn chi tiết dòng, Việc theo deal, cột Việc tiếp theo (+ template, bù cột, view), bình luận chung, thứ tự riêng. **10DA (server) xong**: dòng gắn (mã code `9394521`), cột Việc tiếp theo + bù cột + view (`c45fb38`), bình luận + dòng bản tin 08:00 + dọn khi xoá hẳn dòng, bảng, datahub (`123c03c`), sửa theo Opus 10/12: bù một lần, SSE bình luận, dọn khi xoá bảng/datahub (mã code ở lượt commit cuối). Migration 0047 (`ws_task_order`, `comments`, `comment_versions`). Test: typecheck, lint sạch; `vitest run apps/api/test/workspace apps/api/test/notify apps/api/test/registry.test.ts datahub-infra datahub-rows mcp deal-defaults` 18 file 251 pass (kèm 29 test mới ở `workspace-rows`, `workspace-next-task`, `workspace-comments`); `deal-flexible-layout datahub-field-modified datahub-columns datahub-template datahub-import deal-com-columns` 106 pass. `openapi.test.ts` đỏ có chủ ý (Bruno ở 10F). Câu hỏi 10-17 ở file quyết định. **10DB (web) xong** (xem bàn giao 10DB → 10E); câu hỏi 18-20 ở file quyết định; Opus rà 10DB.
- [x] 10E Onboarding thành lớp hiển thị (Module 9): server `717fced`, web + tài liệu cùng đợt; Opus rà 10E, câu hỏi 21-24 ở file quyết định
- [x] 10F Web Push, 6 tool MCP, mentionable, bỏ tick onboarding, OpenAPI, Bruno (xong; Opus rà, câu 25-28)
- [ ] 10G Kiểm thử đợt 1: 10G2 xong theo Opus câu 32. Load test: 21/21 đạt ở 60 lượt; ở 20 lượt (p95 = lượt chậm nhất) mỗi lần chạy trượt 0-3 phép do một lượt lẻ, chờ Opus câu 33 (cách đo) và ghi chú journal 0049/0050; xong thì đánh dấu 10G

### 10G kiểm thử đợt 1 (10/12/2026, Sonnet; chi tiết ở `design/module10-quyet-dinh-khi-code.md` mục 10G)

- **Xong:** (1) huỷ phiên (đổi mật khẩu, khoá, đặt lại, Admin thu hồi, chuyển giao) gỡ mọi thiết bị Web Push, `revokeUserSessions` (`d3e8764`; `vitest notify-push auth org` 46 pass). (2) e2e desktop, mỗi spec chạy tới khi pass: `workhub-core` 10, `workhub-list` 6 (2 lần liền), `workhub-deal` 7, `workhub-push` 3; spec cũ `stage9 stage12f1 stage6 stage2d stage2c1 stage12e2` 32 pass 0 fail. Chỉ sửa **spec** (7 chỗ viết sai/thiếu đồng bộ, liệt kê ở file quyết định), không sửa code. (3) xoá `onb_occurrences.done_at, done_by` (migration 0050, `40c4a57`), gỡ nơi đọc/ghi và script `onboarding:migrate-tasks`; `vitest onboarding onboarding-workhub ban-do-code notify` 67 pass, e2e `stage9 stage12f1` 5 pass. (5) MCP: `apps/api/test/workspace-mcp-minutes.test.ts` 3 test pass (biên bản tự viết qua `/mcp`: ws_find, tasks_save + request_id, gửi lại không trùng, câu mơ hồ phải hỏi, `human_only` bị chặn, xin dời hạn).
- **TRƯỢT (4) load test, chờ Opus quyết:** `pnpm --filter @soe/api load-test:workhub` (script `load-test-workhub.ts` + `load-test-pg.sh`; Postgres riêng cổng 5544, shared_buffers 1GB, work_mem 4MB, không song song; 500k việc, 20k deal, 100 người, 1.000 list). Ghi/Việc theo deal/mở việc **đạt**; **12/21 màn chính và 4/4 tìm kiếm trượt** (Việc của tôi 287 ms, Tôi giao 520, Nhân viên của tôi 610–1.150, Tìm 0,4–1,3 s). Nguyên nhân: mọi lệnh đọc bọc `t.id IN (UNION quyền xem)` nên mỗi truy vấn dựng cả tập việc người đó thấy (~45k) bằng seq scan `ws_tasks`. EXPLAIN và đề xuất ở file quyết định. Chưa sửa code.
- **10G2 (mã `1cc1dac` + commit kế):** `typecheck`, `lint` sạch; `vitest run apps/api/test/workspace apps/api/test/onboarding-workhub apps/api/test/notify apps/api/test/mcp` 18 file 242 pass; e2e `workhub-core workhub-list workhub-deal` (desktop) 22 pass sau khi sửa gợi ý @ (đã thấy 1 fail rồi sửa, không chạy lặp). Load test lần 3: 17/21 đạt, bảng trước/sau và EXPLAIN ở file quyết định mục 10G2.
- **10G2 vòng 2:** vitest (workspace, onboarding-workhub, notify, mcp) 18 file 242 pass; e2e desktop workhub-core/list/deal 23 pass; typecheck, lint sạch. Load test (p95 ms, 500k việc): Việc của tôi 7, Tôi giao 25, Nhân viên tổng quan Manager 80 (lần 1: 1.225), tìm "giá" Manager 127 (1.459), "báo cáo tuần" Leader 114 (1.226), ghi tối đa 18 (ngưỡng 20); chi tiết ở file quyết định mục 10G2 vòng 2.
- **Còn treo:** Web Push thật trên Chrome (Dương thử tay), `test-system-b`, e2e 375px và `vitest`/e2e cả bộ (đóng v1), câu hỏi 29–31 ở file quyết định.

## Bước tiếp: v1 (update đầu tiên)

v1 = `design/update_v1.md` + Workhub (Module 10). Dương chốt 05/12/2026.

1. Module 10 (Workhub): thiết kế và phạm vi đợt 1 đã chốt 09/12 (mục "Đang làm" ở trên). Việc tiếp: Opus rà 10A2, rồi giao 10B (server) cho Sonnet. Trước bước chạm engine chỉ số (mục 5.5) Opus tra `mt_sources` và đưa phương án; trước bước Onboarding (mục 5.2) tra code `apps/api/src/modules/onboarding/`. Số đo hiệu năng 09/12 ở mục 12.2 (DB thử đã xoá).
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