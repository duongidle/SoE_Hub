# Tiến độ

Cập nhật: 04/12/2026

## Trạng thái

- **Thiết kế:** Module 0–9, 11, 12 đã chốt. Module 10 (Workspace) là đề xuất của Khuê, chờ Dương duyệt; menu "Workhub" là trang "đang phát triển". Automation hoãn.
- **Code:** Stage 0–9, 11, 12 xong (Stage 5–7 bản rút gọn; Stage 8–9 test tối giản). 12H (sửa giao diện sau dùng thử, 12H-1…12H-64, 28/11–04/12) xong và Opus đã rà; chi tiết từng mục: `design/module12-quyet-dinh-khi-code.md`, thiết kế: `design/module12-giao-dien.md` mục "Sửa sau dùng thử".
- **12H-78 (04/12):** URL gọn: id trên đường dẫn web là mã base62 22 ký tự (`packages/shared/src/short-id.ts`), bảng `/datahub/bang/<mã>`, dashboard `/datahub/dashboard/<mã>`, link cũ UUID chuyển hướng; chi tiết file quyết định Module 12.
- **12H-77 (04/12):** hộp Chia sẻ Datahub: ô "Phạm vi:" có icon; Cả datahub liệt kê từng bảng với "Khoá phân chia: Bật/Tắt" (bấm chuyển sang bảng); mục Phân quyền theo dòng mở sẵn ở phạm vi bảng; e2e `stage2c4` + `stage4-1d` pass.
- **12H-73 (04/12):** ghim được dashboard được chia sẻ ở Tổng quan (`pin_not_visible`, `PinPicker` thêm nhóm "Được chia sẻ"); vitest `home.test.ts` 19 pass, e2e `stage12d1` desktop 5 pass; chi tiết file quyết định Module 12.
- **12H-71 (04/12):** hàng công cụ dashboard (phễu, ↗, ghim, •••) cùng nút 28px, icon 16, màu `text-foreground`, cùng tâm dọc với ô thời gian (`TOOL_ICON`).
- **12H-70 (04/12):** dải tab dashboard Datahub gọn: bỏ đường kẻ và chip "n biểu đồ", "+" sát tab cuối, kéo thả đổi thứ tự (tab và dropdown), Nhập JSON + Thùng rác vào menu "•••"; chi tiết file quyết định Module 12.
- **12H-69 (04/12):** hộp Chia sẻ Datahub làm lại quanh một ô phạm vi (Cả datahub / từng bảng); hộp dashboard dùng chung khung `ShareFrame`; chi tiết file quyết định Module 12.
- **12H-72 (04/12):** bộ chọn thời gian dùng chung `ui/time-range-picker.tsx` (nút ‹ › + popover mốc nhanh | Tháng/Quý/Năm/Khoảng ngày) thay mọi chỗ chọn thời gian (thanh lọc dashboard, cấu hình biểu đồ, nút Thời gian của bảng, nút kỳ Deal); typecheck, vitest time-ui, e2e stage2c2/3c2/4-5/12d2/4-6 phần liên quan pass; chi tiết file quyết định Module 12.
- **12H-68 (04/12):** nút lọc của thanh dashboard chỉ còn icon (cả ba nơi dùng `FilterBar`).
- **12H-67 (04/12):** popover chuông ghim đầu và chân, chỉ danh sách cuộn.
- **12H-66 (04/12):** nền tiêu đề lưới xám trung tính (6%), dải tab Deal giống Datahub (kéo thả, không giật), thứ tự bảng template Deal do chủ template đặt (`dh_templates.position`, lệnh `datahub.template.reorder`); chi tiết file quyết định Module 12 và Module 4.
- **12H-65 (04/12):** tiêu đề lưới đậm/rõ hơn và nền theo màu nhấn, bỏ đường kẻ dưới tab bảng, kéo thả thứ tự cột (popover) và bảng (dải tab, dropdown); chi tiết trong file quyết định.
- **Quyết định 04/12 (Dương):** `replaces` của skill chỉ trỏ skill của chính tác giả (server chặn cả lúc check và lúc xuất bản); chuyển giao Module 1 không chuyển skill/bài Knowledge (`module8-knowledge-aihub.md`).
- **Mốc test cả bộ gần nhất (04–05/12, hồi quy trước v0.1):** vitest `DH_EQUIV_EDITS=2500 pnpm test` mã c7b8ad5: 1469 pass / 0 fail / 10 skip (3 file skip, cùng mốc 29/11: golden cần `examples/`). e2e desktop cả bộ `node apps/web/e2e/run.mjs --project=desktop` mã ef06375 (sau đó không đổi code): 198 pass / 3 fail / 0 flaky / 3 skip; 3 fail là `stage2c3:220` (công thức, alert "Không có cột" không hiện trong 10 s), `stage3c2:334` và `stage3e:364` (hộp lọc của dashboard chia sẻ: `filter-field` biến mất sau khi đã hiện); cả ba chỉ fail khi chạy cả bộ (lượt 3 và 4), chạy riêng pass (2c3 10/10, 3c2 7/7, 3e 1 lượt), chưa tìm được nguyên nhân gốc. Lượt cả bộ 1 (trước sửa) có 1 fail 2c2; lượt 2 có 2 fail (2c2 "người Xem", 4-7 toast) đều đã xử lý/không tái hiện (xem dưới). e2e phone `stage12e2`: 2 pass / 1 skip. Lỗi đã sửa: (1) `stage2c2` "cột của view" chập chờn ~35%: chip lưu vẫn báo "đã lưu" trong 400 ms chờ gửi nên `waitSaved` qua sớm rồi `reload` huỷ PATCH (frozen mất / ERR_ABORTED); sửa ở `ViewAutosave` (trạng thái "saving" từ lúc có thay đổi), test `view-config.test.ts`, 16/16 lượt pass, commit c7b8ad5. (2) `stage2c2` "người Xem" fail chắc chắn khi (1) hết chập chờn: bước hoàn tác của test trả cột Doanh thu về vị trí 2 thay vì 3 nên các test sau đọc sai cột; sửa spec, commit 96f116f. (3) `datahub-view-query.test.ts` phụ thuộc ngày: dòng "đầu tháng" lọt vào cửa sổ 6 ngày khi hôm nay là ngày 1–6; sửa test. (4) `ban-do-code.test.ts` 9 đường dẫn viết tắt: ghi đủ đường dẫn trong `design/ban-do-code.md`. (5) `docs/api/openapi.json` cũ: sinh lại. (6) lint 4 lỗi `gen-theme-images.mjs`. (7) e2e `openSelect` tìm lại nút khi bị render lại (commit ef06375, có thể chưa đủ cho 3c2/3e). Còn treo: 3 test trên chỉ fail ở cả bộ; `stage2c2` "bảng rất lớn" 1 lần "#LOADING" 5 s và "cột của view" 1 lần fail 4,3 s chưa tái hiện lại (28 lượt riêng pass); `stage4-7:102` toast 1 lần (7 lượt riêng pass). Worker e2e ghi 104 lỗi "relation ... already exists" từ `soe_dh_regenerate_view` (tên view cắt 54 ký tự + hậu tố 6 hex đầu của UUIDv7 = cùng nhau cho các bảng tạo cùng giờ, nên ba bảng cùng tiền tố dài thì bảng thứ ba trùng tên); chưa sửa vì cần migration hàm SQL. Không chạy hai lệnh vitest song song (chung DB); không chạy hai lượt e2e chồng nhau (chung cổng 5273/3100 và DB `soe_hub_e2e`).
- **Git:** `main` và `dev` push 04/12 (sau 12H-64).
- **Việc dời:** thiết kế đã chốt nhưng dời → `design/update_v1.md`; giao diện → `design/stage12.md`.

## Bước tiếp

1. **Kiểm thử hồi quy trước khi gọi là version 1** (đề xuất Opus 04/12, chờ Dương): một lượt `pnpm test` (vitest cả bộ) và cả bộ e2e desktop trên `main`, theo `design/kiem-thu.md`; ghi mã commit và số pass/fail/skip vào đây. Lý do: 12H đổi hơn 60 màn chỉ với e2e từng phần.
2. Module 10 (Workspace): chờ Dương duyệt đề xuất; code thì gắn vào menu "Workhub".
3. `design/update_v1.md`: update đầu tiên sau phiên bản đầu.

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
- 12H-76 (04/12): FilterCard/FilterDivider/FilterSearch (`components/ui/filter-bar.tsx`) cho Onboarding, Datahub, Form; tiêu đề bảng gọn 12px; typecheck, lint sạch, stage2e (danh sách) pass, test 10.000 dòng fail lỗi console chưa rõ.
- 12H-75 (04/12): thanh lọc Theo dõi Onboarding một hàng theo mockup, Select thêm prop `leading`; typecheck, lint sạch; chưa có ảnh (tài khoản demo khoá).
- 12H-74 (04/12): chữ nút công cụ bảng Datahub font-normal (TOOL_BTN); typecheck, lint sạch; chưa có ảnh vì tài khoản demo khoá.
