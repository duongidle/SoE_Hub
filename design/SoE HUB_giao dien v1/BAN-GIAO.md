# Bàn giao giao diện SoE Hub: Workhub kiểu TickTick và khuôn chung cho mọi màn

Tài liệu này dành cho Claude Code. Mockup gốc ở canvas Claude Design: https://claude.ai/artifact/CebknHzoPyHRrZiJgb4Mzn (Dương mở được; Claude Code đọc mockup trong thư mục `mockups/`).

## Cách dùng

- Mỗi mockup là một file `.dc.html`: markup và style viết thẳng trong file, dữ liệu mẫu nằm ở khối `<script data-dc-script>` cuối file. Đọc file để lấy bố cục, khoảng cách, cỡ chữ, màu; không chép markup vào code. Code dùng token trong `apps/web/src/index.css` và thành phần chung trong `apps/web/src/components/ui`.
- Dữ liệu trong mockup là giả. Chức năng, quyền, dữ liệu theo thiết kế module đã chốt (`design/`); mockup chỉ quyết định cách trình bày.
- Mỗi quyết định trái với `design/module12-giao-dien.md` hoặc `design/chuan-giao-dien.md` thì ghi vào `design/module12-quyet-dinh-khi-code.md`, kèm câu "Dương chốt 12/12/2026 qua mockup".

## Thứ tự làm đề xuất

1. Khuôn chung (phần A) và nguyên tắc UX (phần A2, gồm Tìm nhanh Ctrl K): top bar, thanh lọc, thẻ KPI, thẻ thư viện, dòng có thao tác, trạng thái rỗng. Làm ở thành phần chung trước, các màn sẽ đổi theo.
2. Workhub (phần B).
3. Các màn khác (phần C), theo module: Tổng quan và Deal → Datahub và Form → Onboarding, Knowledge, AI Hub → Thông báo và Cài đặt.
4. Wording chung (phần D) làm cùng lúc với màn chứa chữ đó.
Sau mỗi bước: typecheck, lint, e2e của phần bị ảnh hưởng. Chữ trên nút đổi thì sửa spec e2e cùng lúc (ví dụ "Org chart", "Nhắc mới", "Chọn"); không coi là lỗi code.

## Danh sách mockup

**Workhub**

- `mockups/Main.dc.html` · Hôm nay · danh sách + chi tiết
- `mockups/Inbox.dc.html` · Inbox · phân loại ngay trên dòng
- `mockups/Lich.dc.html` · Lịch · kéo việc vào giờ làm
- `mockups/Mobile.dc.html` · Điện thoại · Hôm nay
- `mockups/Kanban.dc.html` · Trang list · Kanban theo trạng thái
- `mockups/Bang.dc.html` · Trang list · Bảng có trường tuỳ chỉnh
- `mockups/Timeline.dc.html` · Trang list · Timeline (Gantt)
- `mockups/MaTran.dc.html` · Ma trận Eisenhower
- `mockups/Focus.dc.html` · Focus · Pomodoro và cửa sổ nổi
- `mockups/Summary.dc.html` · Summary · báo cáo tuần
- `mockups/Menu.dc.html` · Menu chuột phải · Ctrl+K
- `mockups/ChoDuyet.dc.html` · Chi tiết · việc chờ bạn duyệt
- `mockups/ListTongQuan.dc.html` · Trang list · Tổng quan
- `mockups/TaiLieu.dc.html` · Trang list · Tài liệu
- `mockups/CacList.dc.html` · Các list
- `mockups/ViecTheoDeal.dc.html` · Việc theo deal
- `mockups/Workload.dc.html` · Nhân viên của tôi · Workload
- `mockups/XuLyInbox.dc.html` · Xử lý Inbox

**Khuôn chung**

- `mockups/KhuonChung.dc.html` · Khuôn trang chung
- `mockups/KhuonChungV2.dc.html` · Khuôn chung v2 · thành phần
- `mockups/TimNhanh.dc.html` · Tìm nhanh (Ctrl K) · mọi màn

**Workhub**

- `mockups/ThemViec.dc.html` · Thêm việc · gõ nhanh và chi tiết
- `mockups/TaoList.dc.html` · List mới · Thư mục mới
- `mockups/CaiDatList.dc.html` · Cài đặt list · Duyệt và quyền
- `mockups/HopThoaiViec.dc.html` · Xin dời hạn · Trả lại · Huỷ việc
- `mockups/BoLoc.dc.html` · Bộ lọc nâng cao
- `mockups/ApMau.dc.html` · Áp mẫu vào deal
- `mockups/ChiTiet.dc.html` · Chi tiết việc đầy đủ (việc Họp)
- `mockups/LichSuDoiHan.dc.html` · Tab Lịch sử · duyệt xin dời hạn
- `mockups/HopThoai2.dc.html` · Lặp lại · việc con · chuyển tiếp duyệt
- `mockups/MauList.dc.html` · Mẫu list
- `mockups/LichThang.dc.html` · Lịch tháng
- `mockups/DongDeal.dc.html` · Deal · mục Việc trong ngăn chi tiết dòng
- `mockups/MobileKhac.dc.html` · Điện thoại · Inbox và chi tiết việc
- `mockups/WorkloadCaNhan.dc.html` · Workload cá nhân
- `mockups/NhanVienViec.dc.html` · Nhân viên của tôi · tab Việc
- `mockups/TrangThai.dc.html` · Trạng thái rỗng, tải, lỗi
- `mockups/StickyNote.dc.html` · Sticky note
- `mockups/PhimTatTag.dc.html` · Phím tắt · quản lý tag (chưa có trong app)

**Tổng quan và Deal**

- `mockups/TongQuan.dc.html` · Tổng quan
- `mockups/TongQuanGhim.dc.html` · Tổng quan · Được chia sẻ (trống) và ghim dashboard
- `mockups/DealDashboard.dc.html` · Quản lý Deal · Dashboard
- `mockups/DealGrid.dc.html` · Quản lý Deal · Dữ liệu (lưới kiểu Lark)
- `mockups/DealGridThaoTac.dc.html` · Quản lý Deal · Dữ liệu: thanh trái thu gọn, menu, chọn nhiều
- `mockups/ThanhToan.dc.html` · Thanh toán và com
- `mockups/ChotKy.dc.html` · Chốt kỳ và dự báo
- `mockups/ChotKyXuLy.dc.html` · Chốt kỳ · xử lý lần lượt từng đợt

**Datahub và Form**

- `mockups/DatahubList.dc.html` · Datahub · danh sách
- `mockups/DatahubGrid.dc.html` · Datahub · Dữ liệu (lưới kiểu Lark)
- `mockups/DatahubDashboard.dc.html` · Datahub · Dashboard
- `mockups/NhapDuLieu.dc.html` · Datahub · Nhập dữ liệu
- `mockups/ChiaSe.dc.html` · Datahub · Chia sẻ, đang mời
- `mockups/ChiaSeQuyen.dc.html` · Datahub · Chia sẻ, đổi quyền
- `mockups/ChiaSeBang.dc.html` · Datahub · Chia sẻ một bảng, khoá phân chia
- `mockups/FormList.dc.html` · Dynamic Form · danh sách
- `mockups/FormPhanHoi.dc.html` · Dynamic Form · Phản hồi
- `mockups/FormChiaSe.dc.html` · Dynamic Form · Chia sẻ

**Onboarding, Knowledge, AI Hub**

- `mockups/Onboarding.dc.html` · Onboarding · Tổng quan
- `mockups/LoTrinhEditor.dc.html` · Onboarding · Sửa lộ trình
- `mockups/Knowledge.dc.html` · Knowledge · thư viện
- `mockups/KnowledgeBai.dc.html` · Knowledge · đọc bài
- `mockups/AiHub.dc.html` · AI Hub · chi tiết skill

**Thông báo và Cài đặt**

- `mockups/ThongBao.dc.html` · Thông báo + Nhắc hẹn
- `mockups/CaiDatTaiKhoan.dc.html` · Cài đặt · Tài khoản
- `mockups/CaiDatThongBao.dc.html` · Cài đặt · Thông báo
- `mockups/GiaoDien.dc.html` · Cài đặt · Giao diện
- `mockups/OrgChart.dc.html` · Sơ đồ tổ chức

## A. Khuôn chung

Khuôn chung cho mọi màn (Claude Code áp trước, rồi mới sửa từng màn)

0. App tràn sát mép (đã bỏ khung trắng nổi và quầng nền): thanh icon trái, top bar 48px trắng, vùng làm việc #f8f9fc; thẻ trắng bo 16px chỉ nằm bên trong vùng làm việc.
1. Top bar 48px: breadcrumb trái; phải là tối đa 2 nút Phụ/Chữ + đúng 1 nút Chính; rồi tìm, trợ giúp, chuông, tài khoản. Nút Xoá, Thùng rác, Nhân bản không nằm trên top bar: vào menu ⋯.
2. Thân trang tràn hết bề ngang vùng làm việc, lề 24px. Bỏ khung giữa màn max ~1000px (Datahub, Form, Onboarding, Nhắc hẹn, Lộ trình, Bài viết của tôi đang bị). Chỉ trang đọc dài (bài Knowledge) giới hạn 720px chữ.
3. Thứ tự từ trên xuống: hàng KPI (nếu có) → thanh lọc → khối "Mở gần đây" (nếu có) → nội dung. Không trang nào đổi thứ tự.
4. Thanh lọc một hàng, không bọc thẻ trắng: nút phân đoạn có số · ô tìm 240px · Lọc · Sắp xếp · khoảng trống · đổi dạng xem. Bộ lọc nhiều hơn 2 dropdown thì gom vào nút Lọc.
5. Một thẻ KPI duy nhất: nhãn 12 · số 24/600 · dòng phụ 12. Bỏ ô icon màu trong thẻ KPI (Tổng quan, Onboarding, Bài viết của tôi đang có 3 kiểu khác nhau).
6. Một thẻ thư viện duy nhất cho Datahub, Form, Knowledge, AI Hub: icon 32 · tiêu đề 14/600 tối đa 2 dòng · meta 12 · chân có chip trạng thái và số liệu.
7. Dòng danh sách có thao tác: tối đa 1 nút Phụ hiện sẵn + menu ⋯. Không để 3–4 nút chữ trên mỗi dòng (Nhắc hẹn, Lộ trình & mẫu, Bài viết của tôi, Org chart đang bị).
8. Tiêu đề khối: 15/600 + số đếm xám. Bỏ nhãn CHỮ HOA có vạch màu bên trái ("TRUY CẬP NHANH ... GẦN ĐÂY").
9. Không lặp tên trang: top bar đã có "Knowledge" thì không có thẻ tiêu đề lớn "Kho tri thức..." nữa; câu mô tả 1 dòng đặt dưới ô tìm nếu thật cần.
10. Trạng thái rỗng: icon · 1 dòng tiêu đề · 1 dòng gợi ý · 1 nút Chính.
11. Màu chip theo nghĩa như bảng bên trái; số tiền, ngày theo vi-VN, không hiện giây (đang có "30/11/2026 08:30:00").

12. Bản v2 (bảng thành phần ngay dưới): một nút Chính mỗi màn; nút Phụ nền trắng viền trong 1px; số dùng font số Roboto, căn phải trong bảng; dải chỉ số là MỘT mặt nền chia bằng vạch mảnh, không phải 4 thẻ rời; trạng thái trong bảng là chấm + chữ, chip chỉ dùng cho nhãn; dialog bo 20, ngăn kéo phủ nền tối 32%.
14. Module có cả Dữ liệu và Dashboard (Quản lý Deal, Datahub): chuyển giữa bảng và dashboard ở thanh trái (nhóm Bảng, nhóm Dashboard); top bar của hai trang giống hệt nhau. Dải chỉ số và biểu đồ dùng chung thành phần với Tổng quan.
15. Lưới dữ liệu (chỉ Quản lý Deal và Datahub) dùng pill màu cho ô chọn giá trị và có kẻ cột, vì đây là chỗ sửa từng ô. Danh sách chỉ đọc ở mọi màn khác (Thanh toán và com, Onboarding, Chốt kỳ…) vẫn dùng chấm + chữ như ý 12.
13. Mọi tên người, số tiền, số liệu trong mockup là mẫu. Giữ dữ liệu và tính năng thật của app; nếu app có thứ mockup không vẽ thì đặt vào bố cục mới, không bỏ.

Không đổi chức năng, quyền, dữ liệu.

## A2. Nguyên tắc UX

1. Việc cần làm đến với người dùng: mỗi module đẩy việc đang chờ vào "Cần bạn xử lý" ở Tổng quan và tab "Cần xử lý" ở Thông báo.
2. Hành động đặt đúng chỗ phát hiện vấn đề: nút ngay trên dòng/ thông báo, không bắt mở trang khác.
3. Danh sách dài phải chọn nhiều được và có thanh thao tác hàng loạt; thao tác hàng loạt luôn có Hoàn tác.
4. Hàng chục mục giống nhau thì có chế độ xử lý lần lượt (danh sách + chi tiết + phím tắt), không mở từng trang.
5. Ngăn chi tiết có ↑↓ chuyển bản ghi và Esc đóng.
6. Nút bị khoá luôn ghi lý do ngay cạnh.
7. Không chép phần "tự dựng bảng, tự dựng giao diện" của Lark/Airtable: SoE Hub là công cụ đúng việc, giữ ít lựa chọn.

**Tìm nhanh, Ctrl K / Cmd K (MỚI, dùng ở mọi màn)** (`TimNhanh.dc.html`)

UX (Airtable có phím chuyển bảng nhanh; app hiện chỉ có icon kính lúp): bấm kính lúp trên top bar hoặc Ctrl K mở hộp này. Tìm không dấu qua deal, việc, bài viết, datahub, người; nhóm theo loại, có lọc nhanh theo loại. Nhóm "Thao tác" cho làm việc ngay (tạo việc gắn sẵn deal, xác nhận tiền về). Khi chưa gõ: hiện 5 mục mở gần đây. Chỉ trả kết quả người dùng có quyền xem.

## B. Workhub

Workhub: đổi gì so với app đang chạy (cho Claude Code)

Chung
- Bố cục 3 cột cố định: thanh Workhub 236px · danh sách · chi tiết việc 400px. Chi tiết không còn là ngăn kéo phủ mờ; bấm dòng khác thì chi tiết đổi theo, ↑↓ đi qua các việc. Dưới 1280px chi tiết quay về ngăn kéo.
- Thanh Workhub: chỉ còn danh sách thông minh, Task list, Tag, Bộ lọc. Workload, Focus, Sticky note, Summary, Nhân viên của tôi thành hàng icon trên cùng. Các list vào nút ⋯ cạnh LIST; Trường mặc định vào cài đặt.
- Trên danh sách chỉ còn: tiêu đề, nút đổi dạng xem, một nút sắp xếp/lọc, ô thêm nhanh. Ô tìm, dropdown ưu tiên, trạng thái, Bộ lọc nâng cao, Chọn gom vào một hàng; bỏ thẻ trắng bọc thanh lọc.
- Mỗi việc một dòng 40px: ô tick màu ưu tiên · tên · chip · giờ Focus · nơi chứa · hạn · người nhận. Không còn dòng phụ.
- Ô thêm nhanh tô màu cụm nhận diện ngay khi gõ. Nút Họp thành nút phân đoạn Việc / Họp trong hộp Thêm việc.

Từng màn: xem mục B1 ngay dưới.

Wording Workhub
- "Giờ mặc định cho việc trong list (phút)" → "Giờ ước mặc định cho mỗi việc (phút)".
- "Trường mặc định" → "Trường tuỳ chỉnh mặc định".
- "Chọn / Xong chọn" → "Chọn nhiều / Thôi chọn".
- "Thoả tất cả các điều kiện sau" giữ, nhưng nút "tất cả / một trong" là nút phân đoạn.
- "Không cần duyệt, việc Họp" → "Việc Họp không cần duyệt".
- Sticky: nút "Nổi" → "Cửa sổ nổi"; "1/30" → "1 / 30 note".
- Xử lý Inbox: "Còn 16 việc · đã xử lý 0" → thanh tiến độ "Việc 1 / 16".
- Ctrl+K nhóm "Trang / Workhub" giữ; thêm nhóm "Lệnh".

Không đổi chức năng, quyền, dữ liệu (Module 10).

### B1. Từng màn Workhub (file mockup trong ngoặc)

- **Hôm nay, Việc của tôi, Tôi giao, 7 ngày tới (Main):** 3 cột như mục Chung. Nhóm Quá hạn / Hôm nay / Sắp tới gập được, số đếm xám. Màn chính bấm thử được: tick, chọn dòng.
- **Chi tiết việc (ChiTiet, ChoDuyet, LichSuDoiHan):** đầu ngăn là ô tick, hạn, ưu tiên, Focus, Sticky, ⋯. Dưới là tên và chip loại, rồi lưới thông tin 2 cột (nhãn 100px): Trạng thái và Ưu tiên là nút phân đoạn; Người nhận, Người giao, Hạn (+ Xin dời hạn), Lịch làm, List, Dòng gắn, Cần duyệt, Tag, Theo dõi, Giờ. Tiếp theo là trường tuỳ chỉnh (Họp: Khách, Địa điểm, Link họp), Mô tả, Kết quả (Họp: Biên bản), Việc con, Bình luận. Ô viết bình luận ghim đáy. Thanh định dạng nhỏ đặt bên phải tiêu đề vùng soạn; nhập/xuất markdown nằm trong thanh này. Việc chờ duyệt: khối vàng trên cùng có chuỗi duyệt, Phiếu duyệt, Duyệt (nút chính) · Trả lại · Chuyển tiếp ▾. Người giao nhận xin dời hạn: khối xanh có Đồng ý / Không đồng ý. Tab Lịch sử là dòng thời gian ai · làm gì · lúc nào.
- **Inbox (Inbox):** cột List, Hạn, Ưu tiên, Người nhận; ô còn thiếu là chip viền đứt, bấm thì mở bộ chọn tại chỗ (bộ chọn ngày có 4 nút nhanh + lịch tháng). Chọn nhiều: thanh tác vụ nền tối ở đáy.
- **Xử lý Inbox (XuLyInbox):** giữ hộp như app, thêm thanh tiến độ, chip "Thiếu …" màu vàng, phím tắt ghi cạnh nhãn, nút "Lưu, sang việc sau" là nút chính.
- **Thêm việc (ThemViec):** hộp 600px; ô tên tô màu cụm nhận diện; hàng nút hạn, ưu tiên, người nhận, deal, list, tag, lặp, giờ ước (nút trống viền đứt); phần dưới Lịch làm, Cần duyệt, Người theo dõi, Việc cha, Mô tả; chân có nút phân đoạn Việc / Họp; bên phải thẻ "Gõ nhanh" nhắc cú pháp.
- **Trang list (Kanban, ListTongQuan, TaiLieu):** đầu trang một dòng: màu, tên, trạng thái, tiến độ, cờ, đội ngũ, ghim, cài đặt. Tab Tổng quan · Việc · Tài liệu. Dải 6 nút dạng xem + View + Chọn nhiều. Tổng quan 2 cột: Tiến độ (thanh % và từng nhóm có hạn), Mục tiêu, Ghi chú (editor, lịch sử phiên bản), Bình luận; cột phải Cần chú ý, Đội ngũ, thông tin duyệt. Tài liệu: ô tìm cả nội dung file, đoạn trích tô vàng; 8 dropdown lọc gom còn Loại, Người tải và nút Lọc; bấm dòng mở ngăn phải có xem trước, phiên bản, khôi phục.
- **Kanban (Kanban):** cột theo trạng thái; cột không nhận thả viền đỏ đứt kèm lý do; thẻ đang kéo nghiêng nhẹ.
- **Bảng (Bang):** bảng HTML thật, mỗi nhóm công việc một bảng có tiêu đề nhóm + hạn; cột trường tuỳ chỉnh; sửa ngay trên ô; dòng tổng.
- **Lịch (Lich, LichThang):** khay "Chưa xếp lịch" bên trái để kéo vào giờ; dải Cả ngày; vùng nghỉ trưa gạch chéo; vạch đỏ giờ hiện tại. Tháng: ô ngày cao 92px, tối đa 2 việc + "+n việc".
- **Gantt (Timeline):** cột tên 260px; thanh = Lịch làm; thanh nhóm có thoi hạn (đỏ khi trễ); mũi tên phụ thuộc và nhãn cảnh báo; vạch hôm nay; Ngày / Tuần / Tháng.
- **Ma trận (MaTran):** 4 ô nền nhạt theo màu nghĩa; tên ô kèm dòng gợi ý (Làm ngay, Xếp lịch…); ô thả viền đứt nói rõ thả vào thì đổi gì.
- **Menu chuột phải, Ctrl+K (Menu):** trên cùng hàng nút nhanh Hạn và cờ Ưu tiên; rồi các mục như app (Mở việc, Chọn việc này, Focus việc này, Mở thành Sticky note, Trạng thái ›, Người nhận…, Dời tới list…, Nhóm công việc…, Tag…, Sao chép link, Huỷ… màu đỏ). Ctrl+K nhóm Trang · Workhub · Lệnh, chân ghi phím.
- **Bộ lọc nâng cao (BoLoc):** giữ dạng popover như app; nút phân đoạn Điều kiện / Biểu thức và "tất cả / một trong"; chân: số việc khớp · Xoá bộ lọc · Lưu thành bộ lọc… · Áp dụng.
- **Cài đặt list (CaiDatList):** giữ hộp 5 tab như app (Thông tin · Đội ngũ · Duyệt và quyền · Nhóm công việc · Trường). Quyền theo vai trò thành một bảng: hàng là quyền, cột là Quản lý list / Thành viên / Theo dõi, ô là công tắc; cột Quản lý list mờ và khoá. "Lưu trữ list" chữ đỏ ở chân trái.
- **List mới, Thư mục mới (TaoList):** loại list là 2 thẻ chọn có dòng giải thích ai thấy; thêm "Bắt đầu từ" (List trống / mẫu). Icon thư mục chọn từ lưới lucide có ô tìm, không gõ emoji vào ô chữ.
- **Hộp thoại việc (HopThoaiViec, HopThoai2):** Xin dời hạn, Trả lại, Huỷ việc, Lặp lại, Còn việc con đang mở, Chuyển tiếp duyệt: cùng khuôn 300px (tiêu đề + dòng phụ nói hệ quả, trường bắt buộc có *, nút chính bên phải; Huỷ việc nút đỏ).
- **Mẫu list, Áp mẫu (MauList, ApMau):** danh sách mẫu theo khuôn dòng chung (1 nút Tạo list + ⋯). Áp mẫu: chọn mẫu dạng thẻ radio, deal, ngày 0, bảng xem trước người nhận đã quy đổi và hạn đã tính.
- **Các list (CacList):** nút phân đoạn trạng thái list + tìm + Lọc + Nhóm thay 7 dropdown; bảng nhóm theo thư mục; Bảng / Kanban.
- **Việc theo deal (ViecTheoDeal, DongDeal):** mỗi deal một khối, đầu khối giai đoạn, giá trị, Leading, việc tiếp theo (đỏ khi chưa có), Áp mẫu, +. Ngăn chi tiết dòng Deal có tab Việc theo cùng dòng việc 40px; cột Việc tiếp theo đỏ khi trống.
- **Nhân viên của tôi (NhanVienViec, Workload):** tab Việc · Workload · Summary. Việc: mỗi người một khối gập được, chip quá hạn và chờ duyệt. Workload: bảng nhiệt người × ngày (xanh / vàng / đỏ theo giờ ước so với 8h).
- **Workload cá nhân (WorkloadCaNhan):** 4 thẻ KPI như app (Ngày quá tải, Chưa ước giờ, Chưa có hạn, Quá hạn), cột giờ theo ngày làm việc, vạch 8h, ẩn T7 CN.
- **Focus (Focus):** vòng đếm lớn, chọn việc ở trên, Phút làm / Phút nghỉ ngay dưới; phải là Phiên của tôi (14 ngày) và Thêm phiên bù.
- **Summary (Summary):** giữ các khối như app: 4 KPI, Giờ ước so với giờ thực, Focus theo việc, Focus theo list, Đoạn văn cho báo cáo; nút Sao chép là nút chính trên đầu.
- **Sticky note (StickyNote):** lưới note màu; đầu note có tên việc + Mở việc; chân có chọn màu và Cửa sổ nổi.
- **Điện thoại (Mobile, MobileKhac):** Hôm nay có thanh dưới 4 mục và nút + nổi; Inbox phân loại bằng sheet trượt từ đáy; chi tiết việc có nút Báo xong ghim đáy. Vùng bấm ≥ 44px.
- **Trạng thái (TrangThai):** rỗng, lọc rỗng, đang tải (khung xương cùng bố cục dòng việc), lỗi, không có quyền, Inbox đã dọn.

### B2. Chưa có trong app

Chưa có trong app, phải code chức năng (không chỉ giao diện)

1. Bảng phím tắt (phím ?) – mockup PhimTatTag.
2. Quản lý tag + mục Tag dạng cây trên thanh bên.
3. Mục Bộ lọc đã lưu trên thanh bên (nút "Lưu thành bộ lọc…" đã có, nhưng chưa thấy chỗ mở lại).
4. Mục Họp trên thanh bên (việc Họp của tôi theo ngày).
5. Đổi tên Inbox, tiêu chí thêm cho Inbox.
6. "Việc của người đã rời" ở Nhân viên của tôi.
7. Lưu thành mẫu từ một list (đang có Mẫu list và Tạo list từ mẫu, chưa thấy nút lưu).
8. Áp mẫu vào deal (mockup ApMau, DongDeal).

Đã có trong app, chỉ áp giao diện mới: mọi màn còn lại trên trang này.

## C. Các màn khác

Các màn này được vẽ lại ở mức production, không chỉ chỉnh khuôn. Làm khuôn v2 (mục A, ý 12) ở thành phần chung trước, rồi từng màn theo thứ tự dưới. Mọi tên người, số liệu là mẫu; giữ dữ liệu, quyền, tính năng thật. Thứ gì app có mà mockup không vẽ thì đặt vào bố cục mới, không bỏ. Mục ghi "đề xuất" chỉ làm khi backend đã có.

### Tổng quan và Deal

**Tổng quan** (`TongQuan.dc.html`)

Khớp app hiện tại: lời chào ở top bar ("Gặp lại rồi, Hà Tăng" + ngày, giữ nguyên câu chào theo giờ). Giữ đủ: tab dashboard đã ghim (Được chia sẻ, Deals, Lead, Kế hoạch và OKR, Khách hàng trọng điểm, Báo cáo ngày; rê chuột hiện nguồn), "Ghim dashboard", Mọi thời gian, Lọc, mở dashboard gốc, ⋯ tab (Chuyển trái/phải, Bỏ ghim). 8 chỉ số cá nhân xếp thành 2 dải 4 ô, đúng thành phần dải chỉ số ở Quản lý Deal · Dashboard. Bấm số để xem các dòng tạo nên con số; ⋯ mỗi ô có Xem các dòng, Xuất CSV. 3 biểu đồ CR1, CR2, Doanh thu theo loại deal. Hàng dưới: Mở gần đây (4 mục), Nhắc hẹn sắp tới (+ Tạo; hẹn đã qua giờ ghi đỏ), Thông báo chung (trạng thái trống có hướng dẫn).
Thêm mới (đề xuất): khối "Cần bạn xử lý" trên cùng.
Wording: cột "role:doanh_thu_duoc_tinh" đang lộ mã ở bảng dữ liệu của biểu đồ Doanh thu theo loại deal, đổi thành "Doanh thu được tính".

**Tổng quan · Được chia sẻ và ghim** (`TongQuanGhim.dc.html`)

Tab "Được chia sẻ" trống: icon + 1 câu nói nó sẽ hiện gì và số liệu tính theo quyền ai. Nút "Ghim dashboard" mở bảng chọn có ô tìm, chia nhóm Của tôi / Được chia sẻ, mỗi dòng có trạng thái Đã ghim hoặc nút Ghim (app hiện chỉ có icon ghim, dễ bị bỏ qua).

**Quản lý Deal · Dashboard** (`DealDashboard.dc.html`)
Dùng chung khung với lưới: thanh trái có nhóm Bảng và nhóm Dashboard (dashboard "Deals" đang mở). Không còn nút Dữ liệu/Dashboard trên top bar.
Thanh tiêu đề: tên dashboard + ⋯; phải: Lọc, Thêm biểu đồ.
Nội dung đúng như app: Forecast của team trong kỳ (‹ Quý 4/2026 ›, 3 ô Đã ký chờ tiền về / Chưa ký / Tổng, bảng theo loại deal 2 cột Đã ký, Chưa ký); thanh Mốc cohort chín, Chỉ tính cohort đã chín, câu giải thích, Theo kỳ chung; 8 ô số; CR1, CR2 (kèm câu tạm tính), Doanh thu theo loại deal. Mỗi biểu đồ có tay kéo, ⋯, góc đổi kích thước. Số liệu chép từ localhost.

**Quản lý Deal · Dữ liệu** (`DealGrid.dc.html`)
Lưới dùng chung cho Quản lý Deal và Datahub (Quản lý Deal cũng là một datahub). Chỉ vẽ lại giao diện cho những gì app đang có, không thêm chức năng.
- Thanh trái gom cả hai nhóm, thay cho nút Dữ liệu/Dashboard trên top bar và hàng tab dashboard: ô Tìm kiếm (tìm cả bảng và dashboard); nhóm "Bảng" (+ thêm bảng); nhóm "Dashboard" (+ thêm dashboard). Bấm mục nào mở mục đó; mục đang mở tô tím. Kéo thả đổi thứ tự trong từng nhóm. Nút thu gọn đưa về dải 52px có nút mở lại và 2 icon Bảng, Dashboard.
- Dải view: tên bảng in đậm, rồi các view của bảng (view mặc định "Dạng bảng" hiển thị là "Tất cả"), + thêm view. Tab đang mở có ⋯ (Đổi tên, Sao chép, Chuyển trái/phải, Xoá view). Nhiều view quá chỗ thì gom vào nút "+N".
- Toolbar: Thêm dòng, ‹ kỳ › (khi bảng có cột Thời gian), Lọc (số điều kiện), Sắp xếp, Nhóm; Ẩn cột, Tô màu, Thời gian, Độ cao dòng chỉ icon kèm tooltip; tìm; ⋯ (Hoàn tác, Làm lại, Nhập, Xuất, Tìm dòng trùng, Thùng rác, Cột của bảng, Thêm cột).
- Lưới: kẻ cột, không bo góc; header có icon loại cột; cột của Template có chấm tím nhạt (thay chữ "Mẫu"); ô chọn giá trị là pill; cột Người dùng là avatar + tên; cột liên kết là chip xám; số thứ tự thành ô tick khi rê chuột; nút ">" cạnh ô đầu để mở chi tiết dòng.
- Chân bảng: Thêm dòng và số dòng. Khi view hoặc bộ lọc đang thu hẹp: "607 / 5.339 dòng" (số dòng khớp / tổng số dòng của bảng, cả hai lấy từ total của API, thêm 1 lần gọi đếm không kèm bộ lọc). Khi không lọc: chỉ "5.339 dòng". Không có tổng hay chữ nào gắn với một nghiệp vụ cụ thể.
- Tên cột, giá trị, màu pill đều đọc từ cấu hình bảng; dữ liệu trong mockup chép từ localhost.
Top bar trang Deal chỉ còn Thanh toán và com, Chốt kỳ, Template.
Dữ liệu mẫu: bảng Deals 5.339 dòng; view "Chưa có việc tiếp theo", Quý 4/2026 còn 607 dòng; 12 dòng đầu như trên localhost.

**Dữ liệu · trạng thái phụ** (`DealGridThaoTac.dc.html`)
Gom các trạng thái để làm spec, thực tế chỉ mở 1 menu một lúc.
- Thanh trái thu gọn: dải 52px với nút mở lại và 2 icon Bảng, Dashboard.
- Menu ⋯ của tab view và menu ⋯ toolbar (đúng mục như app).
- Khi bật lọc nhanh "Ưu tiên hôm nay" (chọn trong popover Lọc như app): toolbar hiện chip cam kèm Xoá và Lưu vào view, số dòng ở chân bảng cập nhật theo.
- Cột đang chọn tô nền xanh nhạt.
- Chọn nhiều dòng + thanh tối (Xuất, Xoá): đề xuất, chỉ làm nếu app đã hỗ trợ chọn nhiều dòng.

**Thanh toán và com** (`ThanhToan.dc.html`)

App đang là bảng trơn. Thêm dải 4 chỉ số (Quá hạn, Đến hạn 7 ngày, Đã về trong kỳ, AI nhập chưa kiểm) trên bảng. 3 tab Đợt thanh toán / Ghép tiền về / Sổ com hiện rõ dạng tab gạch chân (app đang ẩn). Nút "Xác nhận tiền về" là nút phụ ở cột cuối; ngày quá hạn chữ đỏ.
UX (đối chiếu Airtable chọn nhiều dòng, mẫu duyệt hàng loạt): cột tick đầu dòng, Shift+click chọn một dải. Chọn từ 1 dòng thì hiện thanh tối ở đáy: số đợt + tổng tiền + Xác nhận tiền về / Dời hạn / Xuất file. Nút "Xác nhận tiền về" trên từng dòng chỉ hiện khi rê chuột (máy cảm ứng: luôn hiện ở menu ⋯). Mặc định sắp xếp Quá hạn trước. Xác nhận xong hiện thông báo nhỏ có nút Hoàn tác trong 8 giây.

**Chốt kỳ** (`ChotKy.dc.html`)

Thay danh sách 75 dòng "Mở dòng" bằng checklist gom nhóm theo loại vấn đề (Đợt quá hạn, Tiền về chưa ghép, Won thiếu Leading, AI nhập chưa kiểm, Sổ com lệch), mỗi nhóm có số đếm, mở ra xem 4 dòng + "Xem thêm". Bên phải: vòng tiến độ, tổng số kỳ và nút Chốt kỳ (khoá khi còn mục). Các nhóm là đề xuất: chỉ dùng nhóm mà API đang trả về.
UX: "Mở dòng" đổi thành "Xử lý". Nhóm đang mở có nút "Xử lý lần lượt", mở màn xử lý từng đợt (board bên dưới). Nút Chốt kỳ mờ và có lý do ngay dưới khi còn mục.

**Chốt kỳ · xử lý lần lượt (MỚI)** (`ChotKyXuLy.dc.html`)

UX (đối chiếu Airtable Record review: danh sách bên trái, chi tiết bên phải, chuyển bản ghi nhanh): 75 đợt quá hạn không nên mở từng trang. Màn này cho đi lần lượt: trái là danh sách, phải là chi tiết + gợi ý khoản tiền về khớp (nếu tính năng ghép tiền đang có dữ liệu). Phím: X xác nhận, D dời hạn, J bỏ qua, ↑↓ chuyển đợt, Esc thoát. Xong một đợt tự sang đợt sau và tick xanh bên trái. Gợi ý khớp tiền là đề xuất: chỉ hiện khi backend đã có so khớp.

### Datahub và Form

**Datahub · danh sách** (`DatahubList.dc.html`)

Đủ như app: Truy cập nhanh bảng gần đây (4 ô), lọc Tất cả / Của tôi / Được chia sẻ / Đã ghim, tìm datahub hoặc tên bảng, Lưới/Danh sách. Thẻ datahub: icon, tên, sao nếu đã ghim, ⋯ (Đổi tên và icon, Ghim/Bỏ ghim, Xoá datahub), số bảng và số dòng, thời gian cập nhật. Top bar: Thùng rác, Nhập dữ liệu, Tạo datahub. Dữ liệu mẫu chép từ localhost.

**Datahub · Dữ liệu** (`DatahubGrid.dc.html`)
Dùng đúng component lưới ở trang Deal (xem note bên đó). Top bar: Datahub › tên datahub, Nhập dữ liệu, Chia sẻ (bỏ nút Dữ liệu/Dashboard, đã chuyển vào thanh trái).
Dữ liệu mẫu: datahub Vận hành SoE, bảng "Báo cáo ngày SoE" (375 dòng, 7 cột hiện), chép từ localhost. Bảng này không có cột Thời gian nên không có ‹ kỳ ›.

**Datahub · Dashboard** (`DatahubDashboard.dc.html`)
Dùng chung khung với lưới: dashboard chọn ở nhóm "Dashboard" của thanh trái (thay nút danh sách dashboard và hàng tab dashboard). Thanh tiêu đề: tên dashboard + ⋯ (Đổi tên, Nhân bản, Chia sẻ…, Xuất JSON, Xoá dashboard; đổi thứ tự bằng kéo thả ở thanh trái); phải: Mọi thời gian, Lọc, Thêm biểu đồ, ⋯ (Nhập JSON, Thùng rác). Mỗi biểu đồ là một thẻ riêng có tay kéo để đổi chỗ, ⋯ và góc kéo đổi kích thước; ô số chỉ hiện tên và giá trị người dùng đã cấu hình. Không có nút "Sửa bố cục" riêng vì app sửa bố cục bằng kéo thả. Biểu đồ và số liệu chép từ dashboard "Báo cáo ngày" trên localhost.

**Datahub · Nhập dữ liệu** (`NhapDuLieu.dc.html`)

Đúng như app: 5 bước (Nguồn, Chọn sheet, Ghép cột, Kiểm tra, Nhập), 3 nguồn (Tải file, Link Google Sheets, Dán dữ liệu), chữ "File Excel (.xlsx) hoặc CSV. Tối đa 25 MB. Mỗi sheet của file Excel có thể thành một bảng.", nút Huỷ và Đọc dữ liệu. Chỉ đổi phần giao diện: thay ô chọn file thô "Chọn tệp Không có tệp nào được chọn" bằng vùng kéo thả có nút Chọn file từ máy.

**Datahub · Chia sẻ (đang mời)** (`ChiaSe.dc.html`)

Đúng chức năng app: Phạm vi (Cả datahub hoặc từng bảng), Thêm người hoặc team, danh sách người có quyền với Xem / Sửa dữ liệu / Thu hồi quyền, Phân quyền theo dòng (Khoá phân chia từng bảng).
Chỉ đổi cách trình bày: dòng đếm số người và quyền ở trên cùng (đếm từ chính danh sách); ô mời gợi ý team và người khi gõ, báo ai đã có quyền; danh sách dài thì "Xem thêm N người".

**Datahub · Chia sẻ (đổi quyền)** (`ChiaSeQuyen.dc.html`)

Menu quyền: Xem, Sửa dữ liệu, Thu hồi quyền (chữ đỏ), như app.

**Datahub · Chia sẻ một bảng** (`ChiaSeBang.dc.html`)

Đúng như app khi chọn phạm vi là một bảng: người có quyền ghi "Từ cả datahub"; Phân quyền theo dòng gồm Khoá phân chia ("Thành viên chỉ thấy dòng của mình và cấp dưới"), Cột khoá (1–5 cột kiểu Người dùng), Thành viên được thêm dòng hàng loạt ("Nhập file, dán, API nhiều dòng"). Chỉ gom phần cột khoá vào dưới công tắc Khoá phân chia.

**Dynamic Form · danh sách** (`FormList.dc.html`)

Thêm dải 4 chỉ số (Đang nhận, Phản hồi 7 ngày, Chờ chấm, Điểm TB). Thẻ form theo khuôn thẻ thư viện; dòng phụ ghi rõ "Lưu vào bảng …" hoặc "Bài test, chấm điểm"; chân thẻ: chip trạng thái + số phản hồi.

**Dynamic Form · Phản hồi** (`FormPhanHoi.dc.html`)

4 bước Thiết kế / Thiết lập / Chia sẻ / Phản hồi thành nút phân đoạn có số. Tóm tắt: mỗi câu là một thẻ, đáp án đúng có chip "Đáp án" + thanh xanh, % đúng ở góc phải (xanh ≥ 80, cam dưới 80). Công tắc "Nhận phản hồi" lên cạnh tab.

**Dynamic Form · Chia sẻ** (`FormChiaSe.dc.html`)

Giữ 3 lựa chọn "Ai điền được" và Link + Sao chép như app.
Làm thông minh hơn:
- Team/nhóm hiện 1 dòng gộp, có "Xem từng người", thay danh sách 9 dòng "Người".
- Cột phải "Ai đã điền": 9/13, thanh tiến độ, danh sách chưa điền + nút "Nhắc 4 người chưa điền" (gửi thông báo SoE Hub). Dữ liệu này đã có ở tab Phản hồi > Cá nhân, chỉ ghép lại.
- Dưới link ghi rõ ai mở được link theo lựa chọn đang chọn. ⋯ của link: Tạo link mới, Tắt link (đề xuất). Mã QR (đề xuất).
- Nút trên cùng: khi đã xuất bản, hiện "Đã xuất bản" thay vì nút Xuất bản mờ.

### Onboarding, Knowledge, AI Hub

**Onboarding · Tổng quan** (`Onboarding.dc.html`)

Bảng người mới có cột Tiến độ (thanh + %) và Trạng thái chấm màu; mỗi dòng chỉ 1 nút "Xem" + menu ⋯ (app đang có 4 nút chữ). Bên phải: lộ trình đang dùng. Tên người trong mockup là mẫu.
UX: dòng trễ tiến độ có nút "Nhắc mentor" ngay trên dòng (gửi thông báo cho mentor kèm việc đang trễ), dòng bình thường chỉ có "Xem". Hành động nằm đúng chỗ người dùng phát hiện vấn đề.

**Onboarding · Sửa lộ trình** (`LoTrinhEditor.dc.html`)

Thay form dày (giai đoạn > tuần > dòng việc) bằng bảng theo tuần: mỗi tuần một cột, việc là thẻ kéo thả được, chấm màu = trạng thái. Giai đoạn chuyển bằng nút phân đoạn trên cùng. Thông tin lộ trình ở cột phải. Giữ chế độ "Danh sách" cho ai quen form cũ.

**Knowledge · thư viện** (`Knowledge.dc.html`)

Bỏ thẻ tiêu đề lớn "Kho tri thức..." (top bar đã có tên). Cây danh mục bên trái có số đếm, gồm cả "Bài viết của tôi" (thay trang riêng cũ). Bài mới nhất là một thẻ nổi tối. Giữ khối "Xem nhiều" của app nếu có dữ liệu, đặt dưới cây danh mục. Placeholder: "Tìm bài viết hoặc gõ #thẻ".

**Knowledge · đọc bài** (`KnowledgeBai.dc.html`)

LỖI CẦN SỬA: bảng markdown đang hiện thành dấu | thô. Bật GFM table (remark-gfm) và dùng style bảng chung. Thời gian không hiện giây. Chữ thân 15/1.75, khổ 720px, mục lục bên phải theo h2 và tô mục đang đọc. Lỗi kèm: /knowledge/viet đứng ở "Đang tải…", cần kiểm tra.
UX: góp ý bài là 2 nút "Có" / "Chưa"; bấm "Chưa" thì mở ô gõ 1 dòng lý do. Không dùng một nút mang câu hỏi.

**AI Hub** (`AiHub.dc.html`)

Thẻ skill theo khuôn thẻ thư viện. Ngăn chi tiết giữ 4 tab Cài đặt / SKILL.md / Tệp / Phiên bản; lệnh cài đặt hiện trong khối mã tối có nút sao chép. Lệnh trong mockup là ví dụ, giữ đúng lệnh app đang sinh ra.

### Thông báo và Cài đặt

**Thông báo + Nhắc hẹn** (`ThongBao.dc.html`)

Gộp trang Nhắc hẹn vào đây: cột phải "Sắp tới". Danh sách nhóm theo Hôm nay / Trước đó, chưa đọc có nền tím nhạt + chấm. Thông báo cần hành động có nút ngay trên dòng (Xác nhận tiền về, Chấm bài). Popover chuông giữ 3 tab như app.
UX (đối chiếu Lark Approval: To-do rồi chuyển sang Done): tab mặc định là "Cần xử lý", không phải "Tất cả". Rê chuột lên một dòng thì hiện Xong và Nhắc lại sau (1 giờ, chiều nay, sáng mai). Xử lý xong thì dòng sang "Đã xong". Thông báo chỉ để biết (chia sẻ, cập nhật bài) không vào tab Cần xử lý.

**Cài đặt · Tài khoản** (`CaiDatTaiKhoan.dc.html`)

Menu cài đặt bên trái (Tài khoản, Giao diện, Thông báo, Sơ đồ tổ chức, Kết nối AI; nhóm Quản trị có khoá khi không có quyền). Mỗi nhóm cài đặt là một thẻ có dòng nhãn + mô tả + điều khiển bên phải. Giữ mục Lịch Google và danh sách thiết bị của app (2 dòng gần nhất + "Xem thêm"). Wording mật khẩu khớp đúng luật backend (app đang ghi "Tối thiểu 6 ký tự").

**Cài đặt · Thông báo** (`CaiDatThongBao.dc.html`)

Cách nhận (trình duyệt, giờ yên lặng, bản tin sáng) ở trên; bảng theo module 2 cột công tắc Trong app / Đẩy về máy. Giữ đúng các mục app đang có.

**Cài đặt · Giao diện** (`GiaoDien.dc.html`)

Chủ đề Sáng / Tối / Theo hệ thống chọn bằng thẻ có ảnh xem trước. Màu nhấn là vòng màu, Nền trong trang là nút phân đoạn. "Mật độ bảng" là đề xuất, bỏ nếu chưa có.

**Sơ đồ tổ chức** (`OrgChart.dc.html`)

Đổi nhãn "Org chart" thành "Sơ đồ tổ chức". Nút người dạng thẻ 200px, người đang đăng nhập viền tím, số đếm cấp dưới ở góc. Thao tác trên từng người vào menu ⋯ (app đang hiện nhiều nút chữ). Có chế độ Danh sách.

Trang cũ bỏ hẳn: Nhắc hẹn riêng (gộp vào Thông báo), Bài viết của tôi riêng (thành mục trong cây Knowledge), Lộ trình và mẫu dạng form (thay bằng Sửa lộ trình theo tuần). Giữ route cũ và chuyển hướng sang chỗ mới.

### Không vẽ lại

Grid Datahub và Quản lý Deal: giữ bố cục hiện tại. Chỉ sửa: top bar tối đa 2 nút + 1 nút Chính, phần còn lại (Template, Thanh toán và com nếu thiếu chỗ) vào ⋯; "Dòng: Vừa" → "Mật độ: Vừa".
Trình soạn Dynamic Form: giữ. Bảng thuộc tính rỗng "Chọn một câu để sửa." giữ; nút "Xuất bản" mờ cần tooltip nói vì sao chưa xuất bản được.
Góp ý của tôi, Bài làm của tôi (trong Cài đặt): dùng trạng thái rỗng chung, có nút việc tiếp theo ("Gửi góp ý"; bài làm rỗng: "Chưa có bài làm nào" + link "Mở Dynamic Form").

Chưa dò được vì tài khoản test không có quyền: Template Deal, Quản trị (Người dùng, Nhật ký). Áp khuôn chung cho các trang này, không có mockup riêng.

## D. Wording chung

Wording chung (áp mọi màn)

1. Bỏ mọi câu "Hãy …": "Bảng này đã có một cột tên này. Hãy đặt tên khác." → "Tên cột đã có trong bảng. Đặt tên khác."; "Hãy chọn một người." → "Chọn một người."; "Hãy nhập một số." → "Nhập một số."; "File đã hết hạn (giữ 24 giờ). Hãy xuất lại." → "File đã hết hạn sau 24 giờ. Xuất lại để tải."
2. Giữ lời chào theo giờ ở Tổng quan (lib/greeting.ts), Dương chủ ý; không coi là lỗi wording.
3. Không dùng "&" trong tên trang và nút: "Lộ trình & mẫu" → "Lộ trình và mẫu".
4. Ngày tháng: dd/mm/yyyy, tháng là mm/yyyy, không hiện giây. Trong 7 ngày dùng "Hôm qua", "2 giờ trước".
5. Tiếng Anh: giữ tên tính năng team đã quen (Workhub, Datahub, Dashboard, Focus, Inbox, Kanban, Workload, Summary, Sticky note, Forecast). Đổi nhãn giao diện: DESCRIPTION, Org chart, User, Template (trong menu) → mô tả (bỏ nhãn), Sơ đồ tổ chức, Nhân viên, Mẫu.
6. Dòng phụ của thẻ ghi đúng thứ người dùng cần: "Lưu vào bảng …", "7 phản hồi · 28/11", không ghép chữ "bảng …" trơ trọi.
7. Rỗng: 1 câu nói chưa có gì + 1 nút đúng việc ("Chưa có góp ý nào" + nút "Gửi góp ý", không bảo người dùng tìm nút ? ở top bar).
8. "Trường mặc định" (thanh Workhub) → "Trường tuỳ chỉnh mặc định", và chuyển vào cài đặt Workhub.

- Bảng dữ liệu của biểu đồ "Doanh thu theo loại deal" (Tổng quan và Quản lý Deal · Dashboard) đang lộ mã cột `role:doanh_thu_duoc_tinh`. Đổi thành "Doanh thu được tính".

- Xưng hô: app gọi người dùng là "bạn" và tự xưng "tôi" ở các nhãn "của tôi" như hiện tại. Không bao giờ dùng "cậu", "tớ" hay xưng hô thân mật trong giao diện, thông báo, email.

## E. Lưu ý kỹ thuật

- Giữ lời chào theo giờ ở Tổng quan (`lib/greeting.ts`): Dương chủ ý.
- Nền app đã bỏ quầng màu và khung nổi. Giữ cơ chế đổi `--app-bg` của chủ đề cá nhân (trang Giao diện, ảnh ở `public/themes/`); chủ đề mặc định đặt `--app-bg` là màu trơn. Cập nhật `module12-giao-dien.md` mục 3 cho khớp.
- Top bar cao 48px ở mọi màn.
- Hộp Thêm việc có thêm ô lúc tạo (Lịch làm, Cần duyệt, Người theo dõi, Việc cha, Mô tả). Kiểm `workspace.task.create` nhận được không; nếu không thì tạo xong rồi gọi cập nhật, không sửa server chỉ vì giao diện.
- Ngăn chi tiết việc chuyển từ ngăn kéo phủ mờ sang cột cố định: các spec e2e đang mở/đóng ngăn kéo (`workhub-core`, `workhub-list`, `workhub-deal`) phải sửa theo.
- Kanban: cột Xong chỉ chặn thả khi việc cần duyệt; list không cần duyệt thì người nhận thả vào Xong được.
- Không đổi chức năng, quyền, dữ liệu. Mục "Chưa có trong app" là việc chức năng, làm theo thứ tự đợt của `design/module10-workspace.md` mục 16 và quy trình rà phạm vi trong `CLAUDE.md`.
