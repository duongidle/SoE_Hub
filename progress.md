# Tiến độ

Cập nhật: 19/12/2026. Lịch sử từng bước nằm ở git log và `design/*-quyet-dinh-khi-code.md`; file này giữ trạng thái và việc tiếp.

## Đã push

- 19/12/2026: `dev` và `main` trên origin ở `c0fd56c4` (gồm cả đợt 7S). Trước push: typecheck, lint sạch; vitest form, openapi, registry, ban-do-code, web 797 pass. Chưa chạy cả bộ vitest và e2e (làm khi đóng v1.2).
- DB dev đã chạy migration tới 0086. Máy khác kéo code về thì chạy `pnpm db:migrate`.
- Việc nhỏ còn lại của 7S: trang điền của form không nhận phản hồi vẫn hiện "Đang điền" và "0/2 câu", nên ẩn; chụp kiểm bảng Tham số của API bên ngoài sau khi nới cột.

- 19/12/2026 (chưa push) Sửa lỗi bấm liên tục Trạng thái/Ưu tiên ở chi tiết việc gây "Gọi quá nhanh" (Sonnet): hook `useCoalesced` gộp lần bấm, bộ gộp tín hiệu SSE (cửa sổ 2 giây), tải lại theo nhóm khoá (`ws-scopes.ts`), 429 ở truy vấn đọc tự chờ, ngăn việc giữ dữ liệu khi lỗi tải nền; trang điền form chỉ tra cứu ẩn "Đang điền" và thanh tiến độ. Số request e2e 60 lần bấm: trước 764 (513 cái 429, đứng ở lần bấm 20), sau 66, không 429. Test: typecheck, lint, vitest web 640 pass, e2e desktop workhub-tap-burst, workhub-core, workhub-list, form-sources, form-table-later pass. Chưa kiểm: nhiều người cùng sửa một việc (chỉ có unit test của lỗi version), việc cha/con khi chi tiết con đang mở.

## Đang làm: đợt 7S Nguồn dữ liệu cho Dynamic Form (Module 7 mục cuối)

- [x] 7S-1 hàng nhiều cột. [x] 7S-2 nguồn dữ liệu, phần máy chủ. [x] 7S-3 nguồn dữ liệu, phần web.
- [x] 7S-4A API bên ngoài, máy chủ (key mã hoá, SSRF, bộ đệm, giới hạn, "Gọi thử").
- [x] 7S-5A tạo form không cần bảng, chọn nơi lưu sau (`form.form.set_table`), máy chủ.
- [x] **7S-4B API bên ngoài, web, và sửa sau 7S-3 (19/12, Sonnet, không migration):**
  - Sửa 7S-3: ghost kéo trường bám con trỏ (lỗi gốc: chỉ khối mới đọc con trỏ); bảng kết quả thẳng hàng; hộp xác nhận viết đủ nghĩa; màu nhãn lựa chọn từ máy chủ; nội dung bài Knowledge ở ngăn chi tiết (làm sạch, ảnh vỡ ẩn); nút "Tự điền" chỉ hiện khi có câu tự điền từ nguồn (`canPick`); bỏ công tắc "Chỉ để tra cứu" (7S-5 làm "Lưu vào bảng"); báo thiếu khối kết quả kèm nút thêm.
  - Hộp nguồn: "Lọc theo câu trả lời" và "Bộ lọc cố định" cùng bảng thẳng hàng (`FilterEditor compact`); "Trường hiển thị" thành ô chọn nhiều có tìm (`ui/multi-select.tsx`); nút đoạn ôm vừa lựa chọn (`Segmented` `w-fit`, chỗ cần đầy thì `fill`).
  - API bên ngoài: GET/POST dropdown cạnh địa chỉ, gõ "{" chèn câu hỏi, bảng tham số, dán "?a=1&b=2" tự tách, key (không vào bản nháp, không localStorage), "Gọi thử" hai tầng (Kết nối thành công/thất bại + mã + thời gian, rồi dữ liệu dùng được không; "Phản hồi" gập, chữ thuần, key thay bằng ••••), gợi ý trường mã, trên 10 trường dùng ô chọn nhiều, `key_needed` sau nhập JSON; Admin có công tắc API bên ngoài và từng API nội bộ (Cài đặt hệ thống).
  - Máy chủ: `options` màu lựa chọn (`sources.ts`, `source-ops.ts`, `fill.ts`), trường `body` bài Knowledge (`internal-apis.ts`, tối đa 80.000 byte/bài, 1.000.000/lượt); `form.source.probe` trả thêm `called, http_status, duration_ms, content_type, body_kind, body_preview, data`; JSON qua `text/plain` được nhận; object đơn là một kết quả; danh sách rỗng nhận ra; API trả lại key thì key bị thay ở mẫu và kết quả.
  - Trang điền khi nguồn lỗi: "Không tải được dữ liệu" + "Thử lại", không lộ chi tiết.
  - Test: `pnpm typecheck`, `pnpm lint` sạch; vitest form-sources, form-external, form, form-rows, openapi, registry, ban-do-code, web test: 77 file, 739 test pass sau khi sinh lại `docs/api/openapi.json`; e2e desktop `form-sources` 18/18, `stage7`, `stage12e2` pass.
- [x] **7S-5B web: form không cần bảng, nơi lưu chọn ở trình soạn (19/12, Sonnet, không migration)**: tạo form chỉ cần tên; chip "Chọn nơi lưu", hộp Tạo bảng mới / Dùng bảng có sẵn, danh sách câu chưa ghép; "Lưu vào bảng"; hộp xuất bản "Câu trả lời sẽ không được lưu" và "Tạo cột và xuất bản"; trang điền không nút Gửi khi `accepts_responses` false. Sửa 7S-4B: ô chọn nhiều không bị cắt, cột "Lấy từ" rộng hơn, bộ lọc cố định cùng kiểu, thẻ Admin có trạng thái tải, "Ẩn khi trống" vào menu "•••", `io.ts`. Chi tiết: `module7-quyet-dinh-khi-code.md` mục 7S-5B. Test: typecheck, lint sạch; vitest web 625 pass, api form-table-later/form-sources/form-quiz 79 pass; e2e desktop (DB `soe_hub_e2e_7s5`) `form-table-later` 4/4, `stage7`, `form-sources`, `form-rows`, `form-watch`, `stage12e1`, `stage12e2` pass. Ca `form-rows` "tay nắm của hàng" chưa tái hiện được lỗi (nguyên nhân chưa xác nhận), đã thêm chờ menu đóng.
- Lệch thiết kế 7S-4B: Sonnet sửa thêm `source-ops.ts`, `fill.ts` (chỉ output zod `options`), `external.ts`, `external-ops.ts`, `external-request.ts` (theo lệnh Opus).

## Xong gần đây

- 19/12 Ma trận Eisenhower ở Việc của tôi và ở dashboard; game đếm câu trả lời cùng lúc (`ctx.afterCommit`); Lịch buổi tối, stage9, theo dõi Onboarding; Form bỏ số câu.
- 18/12 v1.2: màn quản lý lộ trình đọc và bộ skill; thông báo phản hồi mới của Form (0082); node Google Sheet cho Automation (13K-S1, S2, 0083); đồng bộ Workhub vào Google Calendar; menu Lịch 10U (A1–H, đã thử với Google thật).
- 17–18/12 Stage 14 đợt 1 (Gamification) xong, chờ Dương thử; game nội bộ và công khai 14J (0084).
- 17/12 Automation 13K-A…L (sửa sau Dương thử, chờ Dương thử tay).
- Stage 0–13 xong, v0.1 và v1 đã đóng (CLAUDE.md mục Phiên bản).

## Còn lại của v1.2

- Index cá nhân đọc Doanh thu theo người (đang làm), sau đó kiểm thử cả bộ và đóng v1.2. Phần v1.2 dời nằm ở `design/update_v1.2.md`.

## Việc Dương thử tay

- Google thật: nối Lịch + Drive, họp [M], "Gắn vào deal", Google Picker, Google Sheet trong Automation. Spec: `apps/web/e2e/workhub-google.spec.ts`.
- Gọi API bên ngoài thật (máy test không gọi ra ngoài; e2e giả lập "Gọi thử" ở trình duyệt, key đặt và xoá thật).

## Nợ kỹ thuật

- Deal: việc tính lại nền xếp sau việc người dùng, chưa chống đói; đổi cây của một người tính lại 3,6 s; ô lọc theo cột của biểu đồ chưa có nhóm Vai trò.
- Onboarding: thông báo checkpoint đạt chỉ phát từ job quét 10 phút.
- Chưa thử thật: chuyển cả cây bằng giao diện, `docker-compose.yml`, đăng nhập Google (`design/ha-tang.md` mục 4).
- Dữ liệu demo: bài test Work+ dùng đáp án tạm (`../SoE_hub_demo-test.json`, `pnpm --filter @soe/api demo:seed --reset-onboarding`).
- Dữ liệu test hệ thống trên DB dev: `design/du-lieu-he-thong-test.md`; dựng lại bằng `pnpm --filter @soe/api test-system:all` (khoảng 26 phút); dashboard Deals của ha.tang chỉnh tay sẽ mất nếu chạy lại seed B.
- Lỗi điện thoại để sau (Dương 04/12): ngăn chi tiết dòng 375px (chip `#1` xuống dòng); `stage2c1` phone hết giờ (có từ trước 12H-19); `stage2c1:109` nút "Tạo datahub" nằm trong menu ở 375px.
- Lỗi chưa rõ nguyên nhân (đã gác): `design/chua-ro-nguyen-nhan.md`.

## Câu hỏi còn mở (chờ Dương)

- Stage 14 đợt 1, việc tự quyết (`design/module14-quyet-dinh-khi-code.md` mục 14E): (1) đồng tổ chức ở trình soạn Dynamic Form thấy Thiết kế + thẻ Đồng tổ chức, ẩn Thiết lập, Phản hồi, trạng thái, Ai điền được, link, Ghi vào cột; (2) biệt danh nhớ theo PIN bằng sessionStorage; (3) câu lựa chọn trên điện thoại chỉ hiện ô đáp án; (4) bỏ xưng hô và chú thích của mockup.
- Guest xem dashboard: cờ `guest_visible` theo dashboard có đúng ý Module 1 mục 5.2 không? Nhật ký xem dashboard chỉ ghi lần mở.
- Grid và trình đọc màn hình: có bắt buộc bảng DOM song song không. Cột Mã dòng `#<số>` hay uuid ở export/API.
- Đối soát công thức: ngân sách 1.000.000 dòng/đêm, chờ 5 s là giá trị tự chọn.
- Deal: cây tạo trước 4.4 giữ `Đã thu` là cột thường; bảng Tiền về "chỉ Manager" làm bằng khoá phân chia theo cột `Người xem` luôn trống.
- Việc giao diện để sau: tab đang chọn ở Onboarding rỗng; nhãn cột lưới cắt không có "…".
