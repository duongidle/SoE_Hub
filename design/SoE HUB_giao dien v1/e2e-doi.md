# Giao diện v1: chữ, selector, cấu trúc đã đổi (tổng hợp từ báo cáo các agent, 12/12/2026)

Chi tiết từng bước: design/module12-quyet-dinh-khi-code.md mục ### V1-A … V1-G.

## V1-A (khuôn chung)
- "Org chart" → "Sơ đồ tổ chức" (stage1:69,79; helpers.ts SETTINGS_ONLY ~193; hộp "Thêm người vào org chart" → "Thêm người vào sơ đồ tổ chức" helpers.ts ~287).
- "Template Quản lý Deal" → "Mẫu Quản lý Deal"; "Tạo bảng template" → "Tạo bảng mẫu" (stage4-3: 114,115,142,143,276,277,294–296,373).
- "Bảng này đã có một cột tên này. Hãy đặt tên khác." → "Tên cột đã có trong bảng. Đặt tên khác." (stage2c3:135,157). Mọi câu "Hãy …" đã bỏ (web + thông điệp server).
- "Lộ trình & mẫu" → "Lộ trình và mẫu" (rồi V1-F đổi nút thành "Lộ trình").
- Giờ không còn giây; formatWhen ("2 giờ trước", "Hôm qua 09:30") ở thông báo chung, hàng duyệt, AI Hub, thẻ Google, chấm bài, đăng nhập gần nhất, token.
- "Dòng:" → "Mật độ:"; "Trường mặc định" → "Trường tuỳ chỉnh mặc định". FilterCard không còn khung thẻ.

## V1-B (Workhub lõi)
- "Chọn"/"Xong chọn" → "Chọn nhiều"/"Thôi chọn" (select-toggle).
- nav-lists, nav-tree-fields vào menu ⋯ (side-more) (workhub-lists). nav-workload|focus|sticky|summary|staff là nút icon (workhub-core nav-staff).
- Inbox: "Thiếu …"/TriageButton → inbox-cells (workhub-core).
- Ngăn chi tiết: task-dock cố định ≥1280px (dưới là Drawer); tick/tên ở task-head; Trạng thái trong lưới; bình luận ở comment-slot (workhub-core, -deal, -filters, -google, -editor).
- Hộp Thêm việc: aria Hạn, Ưu tiên, Người nhận, Deal, List, Tag, Lặp, Giờ ước, "Loại"; nút "Tạo việc" (aria "Thêm") (workhub-core, -deal, -filters, -palette, -templates).
- Huỷ việc: "Giữ lại" → "Không huỷ" (workhub-google). Xin dời hạn: nhãn "Ngày mới *" (workhub-core).
- Focus/Sticky nút icon aria "Bắt đầu Focus", "Sticky note" (workhub-focus).
- Bộ lọc nâng cao: Select "Cách ghép các điều kiện" → Segmented radio (workhub-filters).
- Ma trận quyền list: switch → checkbox trong bảng; testid see-others-*, edit_sections-*, edit_notes-* giữ (workhub-list).
- List mới: Select "Loại list" → hai thẻ radio (workhub-lists, -templates).
- Menu chuột phải: bỏ trang con "Ưu tiên", "Hạn" → hàng nút aria "Hạn: …", "Ưu tiên: …" (workhub-core, -palette).

## V1-C, V1-C2 (Workhub dạng xem)
- Bỏ testid template-edit → menu template-menu (Sửa việc mẫu, Áp vào deal, Xoá) + nút "Tạo list".
- lists-status: Select → Segmented, bỏ "mọi trạng thái"; lists-flag trong popover lists-filter.
- Tài liệu: Nguồn, Việc, Nhóm, ngày trong popover docs-filters (nút docs-filters-toggle).
- Tab trang list UnderlineTabs (tab-tq, tab-viec, tab-tl giữ); hàng lọc field-controls. "Cột" → "Cột hiển thị N". "Tách thành cửa sổ nổi" → "Cửa sổ nổi". Ô tháng Lịch hiện 2 việc.
- Nhân viên: staff-tab-*, staff-search. Workload: cột theo ngày làm việc, workload-counts là StatStrip; staff-workload-counts chỉ còn số ngày quá tải; "chưa ước giờ/chưa có hạn" trong khối mở ra; staff-shift chỉ khi mở hàng; staff-heat-cell data-tone (workhub-workload 129–137, 234).
- Summary: StatStrip, giá trị summary-*-value, summary-copy lên đầu.
- Việc theo deal: deal-apply, deal-add-task; Áp mẫu: apply-pick, apply-card, apply-target, apply-line, apply-submit.
- Menu ⋯ list: list-more (aria "Thêm thao tác"). Inbox: inbox-prefs-btn, inbox-prefs, inbox-name, inbox-prefs-save. nav-meetings. Chọn hạn: "Cuối tuần", due-month.
- Tag: chấm màu thay "#"; menu thêm "Đổi màu…"; side-tags luôn có; tag-manage, tag-manager, tag-manage-row, tag-new, tag-name, tag-create (workhub-filters 212–214, 269).
- Điện thoại <640px: phone-tabs (tab-today, tab-inbox, tab-week, tab-focus), các mục đó ẩn khỏi dải trên; fab-add dời; inbox-cells ẩn; bấm dòng Inbox mở sheet inbox-process; row-missing, task-done-pinned; DueChip chỉ từ 640px.
- Trạng thái: rows-skeleton role=status; "Không có kết quả phù hợp" → "Không có việc khớp bộ lọc" (TaskScreen); list không quyền dùng NoAccessState.
- Dòng việc: row-focus.

## V1-D (Tổng quan, Deal, Datahub lưới)
- Bỏ role tablist/tab cho bảng và dashboard: mục là link ở thanh trái (aria-current). Bỏ công tắc "Dữ liệu | Dashboard" và StripList; dashboard-tab, deal-dashboard-tab ở thanh trái. "Template" → "Mẫu" trong ⋯ (open-template-page). "Chuyển sang trái/phải" → "Chuyển lên/xuống".
- Menu dashboard ở thanh tiêu đề (dashboard-title; aria "Tuỳ chọn dashboard X"); bảng "Tuỳ chọn bảng X"; view "Tuỳ chọn view X"; tab view mở "Chọn view, đang ở X".
- Ẩn cột, Tô màu, Thời gian, Mật độ chỉ icon (title/aria giữ). Chữ "Mẫu" ở header → chấm. row-count ở chân bảng.
- Tổng quan: home-needs-action, home-action-row, home-action-all; nút "Ghim dashboard" (pin-dashboard), pin-option, pin-option-pinned; "Mở dashboard" → "Mở ở …" (home-open-dashboard).
- Thanh toán/Chốt kỳ: UnderlineTabs; StatusDot thay Badge (dot-status giữ); confirm-dot; review-item ẩn tới khi mở nhóm (review-group, review-count, review-more, review-process); close-period ở period-side; process-summary.
- Spec: stage12d1, stage12d2, stage2d, stage2e, stage3c1, stage4-3…4-7, workhub-lists; chưa kiểm stage2c*, stage4-1d, stage12h*, grid.ts, helpers.ts openMore.

## V1-E, V1-E2 (Datahub, Form)
- Nhập dữ liệu: bước là vòng số (chữ "1. Nguồn" sr-only); input file ẩn aria "Chọn file"; nguồn Tabs → Segmented role=tab (stage2d, stage2e, stage4-7).
- Chia sẻ datahub: share-summary; share-row quá 6 dòng bị cắt + "Xem thêm N người" (stage2c4, stage4-1d, stage12h47).
- Form list: "bảng X" → "Lưu vào bảng X"; chân "n phản hồi"; form-stats (stage12e1, stage7). Điểm TB "/100".
- Editor form: bước vòng số (tên "n. Tên", step-* giữ); publish "Đã xuất bản" (stage7, stage12e1:116, workhub-google).
- Phản hồi: mất tiêu đề "Kết quả phản hồi"; accept-toggle lên thanh bước; stat-pending; resp-tab-* giữ; "Qnn" → "Câu n" (stage7, stage12e2, stage12e1).
- Chia sẻ form: Menu chung; rotate-link, aria "Thêm tuỳ chọn cho link" giữ; "Đổi link" → "Tạo link mới"; "Sao chép" nút chính; filled-card, nudge, toggle-link, show-qr, team-members.

## V1-F (Onboarding, Knowledge, AI Hub)
- Nút "Lộ trình và mẫu" (onb-open-plans) → "Lộ trình"; onb-stat-soon = "Đã hoàn thành", số liệu là một dải; onb-row là <tr>, thêm onb-view, onb-nudge (stage9, stage12f1).
- Trình sửa lộ trình mặc định bảng tuần: ed-stage chỉ còn ed-stage-name ở cột phải; ed-week cột, ed-item thẻ (tên trong hộp: ed-item-name, ed-item-done, ed-item-delete); ed-item-more mất ở chế độ tuần; spec cũ thêm ?che=danh-sach.
- Knowledge/AI Hub: bỏ thẻ tiêu đề lớn (lib-count mất); placeholder "Tìm bài viết hoặc gõ #thẻ", "Tìm skill hoặc gõ #thẻ"; "Bài của tôi" là kn-tree-mine; /knowledge/cua-toi → /knowledge?muc=cua-toi; install-cmd khối mã tối, không còn CodeFrame "description"; xuất bản xong về /knowledge?muc=cua-toi (stage8, stage12f2).

## V1-G (Thông báo, Cài đặt, Sơ đồ, Ctrl K)
- /nhac-hen chuyển hướng /thong-bao; "Nhắc mới" → nút "Thêm" (aria giữ); Xong hiện khi rê; Hoãn và Xoá trong ⋯ (stage6, stage12d1).
- Trang Thông báo: tab mặc định Cần xử lý; "Đánh dấu tất cả đã đọc" → "Đánh dấu đã đọc hết"; "Mọi nhóm" → "Mọi module" (stage6).
- Tài khoản: "Tài khoản của tôi" → "Tài khoản"; "Bảo mật" → "Đăng nhập"; thẻ Google "Lịch Google"; "Hủy" → "Huỷ"; bỏ hàng link (workhub-palette).
- Cài đặt thông báo: group-app-*, group-push-*; dòng từng loại chỉ khi mở nhóm (workhub-push, stage6, workhub-workload).
- Sơ đồ: "Bảng"/"Dạng cây" → "Danh sách"/"Cây", mặc định Cây; thao tác vào ⋯ (stage1, stage12f2).
- Menu Cài đặt: "Kết nối AI" (admin) → "Duyệt kết nối AI"; "Kết nối AI" cá nhân /tai-khoan/token (helpers.ts, stage1).
- Vai trò "User" → "Nhân viên" (nhãn): "Mọi User" → "Mọi nhân viên"; addMember helpers.ts checkbox { name: "User" } sẽ đỏ.
- Ctrl K: placeholder "Tìm deal, việc, bài viết, người, trang hay lệnh"; hàng chip lọc, chân phím (workhub-palette, workhub-docs).
