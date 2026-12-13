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

## Giao diện v1 (Dương chốt 12/12/2026): đang làm

Nguồn: `design/SoE HUB_giao dien v1/BAN-GIAO.md` + `mockups/`. Quyết định: `design/module12-quyet-dinh-khi-code.md` mục "V1". Mockup là concept: chỗ bất tiện hay thiếu tính năng được tinh chỉnh, ghi lại. Không dời gì, trừ phần **khoan làm**: Thanh toán và com thao tác hàng loạt (xác nhận, dời hạn, hoàn tác nhiều đợt) và dải 4 chỉ số Thanh toán (Dương 12/12: mai xử lý lại).

Test: mỗi bước chỉ typecheck, lint, unit test của server mới; không e2e. Cuối: một lượt e2e (V1-T), sửa spec theo chữ và bố cục mới; dự kiến đỏ nhiều vì đổi bố cục, không phải lỗi code. Agent chạy song song cùng cây: chỉ `git add` file của mình; không hai lượt vitest server hay e2e cùng lúc. Opus ghi `progress.md`.

- [x] V1-S1 server (b6e4b6a, 1a8c3d6): thông báo Cần xử lý (`tab=action|done`, `/notifications/action/done|snooze|reopen`, tự Xong qua `resolveOn`), `home.search` (`GET /search`). Test mới `notify-actions` 8, `home-search` 9 + 12 file liên quan pass. Bruno còn thiếu (V1-T). Chi tiết `### V1-S1`.
- [x] V1-S2 server (41aa5b6): chỉ số form + `form.response.audience`, `form.form.nudge`, `form.form.set_link`; `onboarding.plan.nudge_mentor` (người nhận = Leader trực tiếp/Manager); `knowledge.article.feedback|feedback_get|counts`; `workspace.inbox.get|set` (`ws_inbox_prefs`, `inboxWhere`); `focus_minutes`. Test `v1-s2` 11 pass + file module chạm pass. Bruno 13 lệnh còn thiếu (V1-T). Chi tiết `### V1-S2`.
- [x] V1-A web khuôn chung (d6bb4a1): `PageTitle items` tự tràn ⋯, thành phần v2 `components/ui/v2.tsx`, `formatWhen`, wording. Typecheck, eslint, vitest phần mới pass. Các màn cũ chưa dùng thành phần v2 (V1-B…G làm). Chi tiết mục `### V1-A`.

- [x] V1-B Workhub lõi (0978c41, ca3fad0, 32b9bc3): 3 cột (`task-dock` ≥1280px), thanh mới, dòng 40px, chi tiết, Inbox, Xử lý Inbox, Thêm việc, menu, hộp thoại `TaskDialog`, cài đặt list, List mới. Typecheck, eslint sạch. Phần còn lại giao V1-C. Chi tiết `### V1-B`.
- [x] V1-C Workhub dạng xem (đến 64cec5a): Kanban, Lịch, Gantt, Ma trận, trang list, Tài liệu, Các list, mẫu/Áp mẫu, Việc theo deal, Nhân viên, Workload, Focus, Summary, Sticky, Họp, Inbox tên + tiêu chí, phím tắt. Bảng việc giữ lưới Datahub (Opus đồng ý). Typecheck, eslint sạch.
- [x] V1-C2 (9412bd9 … 29f8a73): giờ Focus trên dòng, trạng thái Workhub, hộp quản lý tag cây (`tag-manager.tsx`), bảng nhiệt Workload (`workspace.workload.staff` trả `days`), điện thoại dưới 640px. Vitest `workspace-workload` 21, `workhub-workload` 13 pass.
- [x] V1-D (1f19525, 2fa0de3, 51b1fbd): Tổng quan (Cần bạn xử lý, dải chỉ số, hộp ghim), thanh trái chung `datahub/side-nav.tsx`, toolbar lưới, dashboard, Thanh toán (chỉ giao diện), Chốt kỳ checklist + `period-process.tsx`. Sửa 339d322: màn xử lý lần lượt theo mặc định hộp Ghép tiền về (shortfall split, chỉ tự chọn khi một ứng viên, tóm tắt trước khi gửi).

- [x] V1-E (e1e8821): danh sách Datahub, Nhập dữ liệu kéo thả, Chia sẻ (đếm, Xem thêm, đã có quyền), danh sách Form (dải chỉ số, thẻ), Phản hồi, Chia sẻ form (Ai đã điền, Nhắc, Tắt link, QR `qrcode-generator`). Typecheck, eslint phần mình sạch.
- [x] V1-E2 (8f51dda): `form.form.list` trả `stats` (mọi form trong phạm vi, Điểm TB gộp theo phiếu thang 100); web chỉ đọc. Vitest `v1-s2 form form-quiz home` 79 pass.
- [x] V1-F (đến f262b4e): Onboarding Tổng quan (Nhắc Leader), Sửa lộ trình theo tuần (`?che=danh-sach` về form cũ), Knowledge cây + đếm + góp ý, đọc bài 720px; sửa gốc bảng markdown (`publish/tiptap.ts` đọc bảng GFM; bài cũ đã lưu vẫn là chữ), `/knowledge/viet`; AI Hub; rỗng Góp ý/Bài làm. Opus quyết: giữ trang "Lộ trình" (có Nhân bản, Gắn, Xoá mockup không vẽ). Vitest `publish-tiptap` 4, `plan-board-move` 5 pass.
- [x] V1-G (84e9e95): Thông báo (Cần xử lý mặc định, Xong/Hoàn tác, Nhắc lại sau, cột Sắp tới = Nhắc hẹn, `/nhac-hen` chuyển hướng), Cài đặt menu trái nhóm Quản trị khoá, Tài khoản, Giao diện, Cài đặt thông báo theo module, Sơ đồ tổ chức Cây/Danh sách, nhãn "Nhân viên", Tìm nhanh Ctrl K gộp `home.search`. Vitest `notify-model`, `palette` 13 pass.
- [x] V1-T1 (0204909, 5b15ee3): typecheck, lint sạch; bản đồ code, Bruno 13 lệnh. Vitest cả bộ `DH_EQUIV_EDITS=2500 pnpm test` ở 0204909: 2081 pass / 2 fail / 10 skip (~22 phút); 2 fail là test cũ (`datahub-names` câu bỏ "Hãy"; `metrics-share-3c2` đọc audit_log lẫn dòng của `home-search`), đã sửa, chạy lại 2 file 31 pass.
- [x] V1-T2a (5f3d891): 9/15 spec `workhub-*` sửa theo v1 (chưa chạy); `triage.tsx` `TriageButton` không còn nơi gọi.
- [x] V1-T2b (3450f68 … c9af735): spec `stage*` + helpers (`sideNav`, `sideLink`, `rowCount`, `openMore` bỏ `page-more`, `addMember` theo "Danh sách"). tsc e2e, eslint sạch; chưa chạy.
- [x] V1-T2c (ba3268c, 9261df4): e2e desktop cả bộ một lượt trên ba3268c: 200 pass, 23 fail, 3 skip. Cả 23 đã sửa, chạy lại đúng spec đỏ đều pass (không chạy lại cả bộ). Lỗi code thật đã sửa: Google card gọi API khi không có quyền Workhub (403 với Admin), `next` sau đăng nhập tranh nhau giữa shell và form (`lib/next-path.ts` dùng chung), breadcrumb trùng key, `<p>` lồng ở AI Hub, tràn chữ SettingsRow/thẻ Knowledge, nhãn nhóm list lặp, Workload tràn 375px. Chập chờn sửa gốc: helper `login` chờ rời trang đăng nhập, `workhub-lists` chờ lưu xong, `clickAddRow` tránh toast. Chi tiết `### V1-T2c`.
- [x] **V1-R: làm lại cho giống mockup** (Dương 13/12: Workhub "không giống mockup tí nào", từ màu, icon, padding tới sắp xếp). Nguyên nhân: mockup thiếu `support.js` nên không xem được ảnh, các bước V1-A…G làm theo đọc mã và không so ảnh. Opus viết bộ dựng `mockups/support.js` + `chup-mockup.mjs`, `chup-app.mjs` (cùng thư mục mockup). Mỗi màn: chụp mockup và app 1440px, sửa tới khi khớp bố cục, thứ tự, khoảng cách, cỡ chữ, icon, màu. Bốn agent song song: R1 Workhub lõi, R2 Workhub dạng xem, R3 khuôn chung + Tổng quan/Thông báo/Tìm/Cài đặt/Datahub/Deal, R4 Form/Onboarding/Knowledge/AI Hub/Sơ đồ/điện thoại. Chỉ typecheck + lint; e2e một lượt sau R. Xong 13/12: R1 (a93b185…fb4954c, server `open_count` + test), R2 (c8ff5ae…d32553e, server `deal_counts` + test ẩn cột), R3 (43da453…2515448), R4 (2e3a975…61a7fde). Opus đã xem ảnh Hôm nay, Inbox, trang list, Kanban, Form, Onboarding, Knowledge. Lệch có lý do ghi ở `### V1-R1…R4`. Chưa làm (hỏi Dương cùng Thanh toán): 3 số tiền cột phải Chốt kỳ + kiểm "Deal Won thiếu Leading"; sparkline (server chưa có chuỗi theo ngày).
- [x] V1-T3: e2e desktop cả bộ ở dda1263: 230 pass, 19 fail, 3 skip. Sửa 3 lỗi code thật (ef303c9: id trùng trường tuỳ chỉnh, dải ngày Workload tràn ở 1280px, tên tác giả Knowledge tràn) + spec theo giao diện v1 (06ba78d), quyết định e09618c (`### V1-T3`). Chạy lại 18 file từng đỏ: 134 pass, 0 fail; vitest apps/web/test 320 pass; workspace-lists/rows 31 pass. Theo dõi: stage9 (Leader tick việc có form) chưa tái hiện được, đã đổi chọn dòng theo id lộ trình; còn đỏ thì xem chỗ này trước.
- [x] V1-S (Dương 13/12 sau khi xem ảnh so sánh): S1 ngăn chi tiết việc + nhãn Lịch sử (82439a8); Việc theo deal trả mọi deal trong lựa chọn, phân trang theo deal, deal chưa có việc hiện đầu nhóm (959cdf7; workspace-rows 15/15). S2 Tổng quan "Cần bạn xử lý" thành thẻ đếm theo nhóm (query `notification.action_summary`, test quyền) + tiền KPI ghi gọn (`formatCompact` money) + thống nhất viền/bo/bóng, quy tắc ở `chuan-giao-dien.md` (cb996bf, 5915181). E2e spec bị chạm (16 spec desktop) pass sau sửa stage4-6 (249c54a). Chưa thử: trường bắt buộc, việc người khác giao, xin dời hạn ở ngăn chi tiết. 4 thẻ theo loại (đợt thanh toán quá hạn, bài chờ chấm…) cần server đếm riêng: chưa làm.
- [ ] Còn lại trước khi đóng v1: Bruno cho lệnh mới V1-S1/S2 (nếu T1 chưa đủ), vitest cả bộ + e2e cả bộ (desktop, điện thoại luồng form) một lượt khi đóng v1. Khoan làm: Thanh toán thao tác hàng loạt + 4 chỉ số (Dương xử lý lại).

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