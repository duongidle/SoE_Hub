# Tiến độ

Cập nhật: 09/12/2026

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
- [ ] 10C1 Web lõi: Inbox, Hôm nay, Việc của tôi, Tôi giao, ngăn chi tiết, nhập nhanh, đính kèm, Nhân viên của tôi, 375px
- [ ] 10C2 Trang list; Danh sách, Kanban, Lịch kèm kéo thả
- [ ] 10D Dòng gắn, mục Việc ở ngăn chi tiết dòng, Việc theo deal, cột Việc tiếp theo (+ template, bù cột, view), bình luận chung
- [ ] 10E Onboarding thành lớp hiển thị (Module 9), cờ chỉ người thật tick, seed
- [ ] 10F Web Push, 6 tool MCP, OpenAPI, Bruno
- [ ] 10G Kiểm thử đợt 1

### Bàn giao 10B2 → 10C1 (09/12/2026)

- **Test đã chạy** (mã `ed7934a`): `pnpm typecheck`, `pnpm lint` sạch; `vitest run apps/api/test/workspace` (6 file, gồm `workspace-notify` 14 test mới) + `notify` (3 file: Deal nhắc hạn/bản tin y như cũ) + worker, ban-do-code, mcp, permissions, http, stage1-misc, registry, onboarding, feedback, knowledge, form-quiz, datahub-template: sau chỉnh theo Opus: workspace + notify 9 file 162 pass, 0 fail (trước đó 22 file 466 pass); `source_module`/`source_ref` bị `validation_error` ở API/MCP. `openapi.test.ts` đỏ có chủ ý (16 endpoint Workhub chờ Bruno ở 10F). Không chạy cả bộ, không e2e.
- **Web cần làm theo thông báo:** link `/workhub?viec=<mã ngắn>` (mở ngăn chi tiết việc) và `/workhub?list=<mã ngắn>`; thêm nhóm `workhub` vào `GROUPS` (`pages/notify/settings.tsx`) và `CATEGORY_LABEL` (`pages/notify/inbox.tsx`); loại thông báo mới tự hiện ở Cài đặt thông báo (loại bắt buộc khoá).
- **Lệnh theo màn** (tất cả `workspace.*`, quyền `workspace:task:read|write`; mã lỗi `details.reason` ở `design/module10-quyet-dinh-khi-code.md`):
  - *Inbox*: `task.inbox` (list, phân trang keyset). *Hôm nay*, *Việc của tôi*: `task.list` với `assignee_id` = tôi, `status` (`open` mặc định), `due_from`/`due_to`. *Tôi giao*: `task.list` `assigner_id` = tôi. *Chờ tôi duyệt*: `task.list` `approver_id` = tôi. Lọc: `tag_id`, `list_id`, `kind`, `parent_id`.
  - *Chi tiết việc*: `task.get` (kèm `can`, `approval_info`), `task.history`, `task.update` (cần `version`), `task.status.set|complete|cancel (reason bắt buộc, recurrence continue|stop)|wont_do|reopen`, `task.content.set` (Mô tả/Kết quả), `task.watcher.add|remove`, `task.approval.set|decide|get`, `task.due_request.create (due_date, due_time?, reason)|decide|withdraw|list`, `task.recurrence.set|skip|get`, `task.tag.add|remove`, `task.attachment.add|remove|url` (tải file bằng `file.upload.init|complete` trước).
  - *Nhập nhanh*: `quick.parse` (GET, trả phần đã nhận diện + ứng viên người/tag/list) rồi `task.create`. Tag: `tag.create|update|delete|list`. Cài đặt nhắc hạn của Manager: `due_rules.get|set`.
  - *List*: `list.list|get|names|create|update|kind.set|delete|restore|pin|leave|personal_folder.set`, `list.member.set|remove` (nhận `id`, `user_id`, `role`), `list.permission.set`, `folder.create|update|delete|reorder|list`, `section.create|update|delete|reorder`.
- **SSE/làm mới trực tiếp:** các sự kiện `ws.task.*`, `ws.list.changed`, `ws.folder.changed` đã có người nhận tín hiệu (`audience`); web chỉ cần gọi lại truy vấn khi nhận.
- **Chưa có ở server** (đợt sau): bình luận (10D), việc theo dòng deal (10D), `ws_settings`, Workload, Web Push (10F). Câu hỏi còn mở cho Opus: mục 10B2 và "Câu hỏi cho Opus" ở `module10-quyet-dinh-khi-code.md`.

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