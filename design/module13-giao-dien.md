# Module 13 — Giao diện Automation (bản làm lại)

**Đã chốt 13/12/2026** (Dương: "canvas dọc như Base", "giống giao diện CNV/Base, dễ dùng dễ hiểu, bám sát concept V1", "giao diện đầy đủ, không cần chỉnh sửa lại"). Viết từ việc Opus xem ảnh chụp bản 13C-B/13D.

Nguồn: khuôn V1 (`design/SoE HUB_giao dien v1/`: `KhuonChungV2`, `TrangThai`, `TongQuan`, `MauList`, `CaiDatList`, `CaiDatThongBao`; thành phần `apps/web/src/components/ui/v2.tsx`), Base Automation (builder, panel bước), CNV (chọn trigger bằng thẻ, câu chữ dễ hiểu). V1 không có mockup Automation: dựng từ thành phần V1, không chế kiểu mới.

## 0. Lỗi phải hết (thấy trong ảnh bản cũ)

1. Node và panel lộ chữ kỹ thuật: `{t1.row.c_von} gt 1000000`, `workspace.task.create`, `Bước n4`, JSON lỗi `{"code":"http_500"}`. **Người dùng không bao giờ thấy** mã node, mã cột, mã lệnh, toán tử viết tắt, JSON thô (trừ ô JSON mẫu webhook và node JavaScript).
2. Hộp chọn bước nền trong suốt, chữ đè lên canvas.
3. Biến hiện dạng chữ `{t1.row.c_von}` trong ô nhập thay vì chip.
4. Trạng thái lặp ba lần ở builder (chip "Đang chạy" + chữ "Đang chạy" + công tắc).
5. Tổng quan chỉ có 4 số rồi trống trơn.
6. Dòng chú thích dưới ô nhập ("Để trống thì dùng…", "Secret đã ẩn…"): bỏ (Dương xoá dòng chú thích). Chỉ giữ chữ khi thiếu nó người dùng sẽ làm sai, và viết vào nhãn hoặc tooltip.

## 1. Chữ hiển thị

- Bước hiển thị bằng câu: "Khi có dòng mới ở **Danh sách khách**", "Nếu **Vốn** lớn hơn **1.000.000**", "Tạo việc **Gọi khách {Tên}** cho **Leading**", "Gửi thông báo cho **Manager**", "Gọi **POST** example.com/hook".
- Biến hiển thị là chip "**Tên bước › Trường**" (ví dụ "Có dòng mới › Vốn"), cả trên node, trong ô nhập, trong điều kiện.
- Toán tử bằng chữ: bằng, khác, lớn hơn, nhỏ hơn, chứa, trống, không trống, đổi thành…
- Lệnh của "Gọi thao tác" hiện tên tiếng Việt từ danh mục (nhóm › tên), không hiện mã.
- Lỗi lượt chạy: câu tiếng Việt ("Máy chủ example.com trả lỗi 500 sau 3 lần thử"); JSON chi tiết ẩn sau "Chi tiết kỹ thuật".
- Nhánh: "Nếu đúng" / "Nếu không"; Lặp: "Với mỗi phần tử" / "Sau khi lặp xong".
- Tên nhóm: Khi nào chạy · Dữ liệu · Quản lý Deal · Workhub · Form · Thông báo · Điều kiện và lặp · Bên ngoài · Mã JavaScript.

## 2. Trang Automation (khuôn V1)

Dải mục: **Tổng quan · Automation · Lượt chạy · Cần xử lý (số) · Mẫu · Kết nối** (thành phần dải tab của V1).

- **Tổng quan:** 4 thẻ KPI V1 (Đang chạy, Lượt chạy 24 giờ, Lỗi 24 giờ, Cần xử lý; bấm thẻ mở trang tương ứng đã lọc). Dưới: hai cột "Cần xử lý" (5 mục, nút Chạy lại/Mở) và "Lượt chạy gần đây" (10 lượt). Người chưa có automation: trạng thái rỗng V1 + 4 thẻ mẫu + nút "Tạo automation".
- **Automation (danh sách):** dòng có icon nhóm của trigger, tên, câu trigger ("Khi có dòng mới ở Danh sách khách"), chip Của tôi / Quản lý Deal, công tắc bật/tạm dừng ngay trên dòng (khi có quyền; nháp thì chip "Nháp"), lần chạy gần nhất, lỗi 24 giờ (đỏ khi > 0), menu ⋯ (Mở, Nhân bản, Xuất JSON, Xoá). Lọc bằng thanh lọc V1. Rỗng: trạng thái rỗng V1.
- **Tạo automation** (CNV): hộp thoại hai tab **Bắt đầu từ trigger** / **Từ mẫu**. Tab trigger: thẻ theo nhóm (icon, tên, một dòng mô tả), chọn là tạo nháp ngay (tên tự đặt theo trigger, sửa sau) và mở builder với panel trigger đang mở. Chọn Của tôi / Quản lý Deal chỉ hiện khi người dùng là chủ cây hoặc Admin.
- **Mẫu:** thẻ như `MauList` V1 (icon, tên, câu mô tả, số bước, nút Dùng mẫu).
- **Lượt chạy:** bảng: icon trạng thái, automation, câu sự kiện ("Dòng ACME được thêm", "Webhook lúc 09:12"), bắt đầu, thời lượng, số bước; lọc V1. Phân trang như bản cũ.
- **Chi tiết lượt:** đầu trang: tên automation (link), chip trạng thái, phiên bản, thời gian; lỗi là một khung câu tiếng Việt + nút. Canvas chỉ xem tô màu; panel phải: tab **Đầu vào / Đầu ra** dạng bảng trường–giá trị (nút xem JSON), số lần thử.
- **Cần xử lý:** danh sách thẻ: lý do bằng câu, automation, thời gian, nút Chạy lại · Mở · Đánh dấu đã xử lý.
- **Kết nối:** bảng tên, loại (icon), phạm vi, dùng ở mấy automation, ngày tạo; khoá chỉ hiện "Đã lưu ••••".

## 3. Builder (dọc, như Base)

- **Thanh trên:** breadcrumb Automation › tên (bấm sửa tại chỗ). Phải: "Đã lưu" / "Đang lưu…", **Chạy thử**, **Phát hành** (có lỗi thì nút hiện số lỗi; bấm mở danh sách lỗi, bấm lỗi nhảy tới bước). Một chỗ duy nhất cho trạng thái: công tắc "Đang chạy / Tạm dừng" (nháp chưa phát hành: chip "Nháp").
- **Tab:** Luồng · Lượt chạy · Phiên bản (gộp "Đã phát hành": phiên bản đang chạy có nhãn) · Cài đặt.
- **Canvas:** nền chấm V1; thẻ bước rộng 300: ô icon màu theo nhóm, số thứ tự "1", "2"…, tên bước, câu mô tả (mục 1), chấm đỏ + tooltip câu lỗi khi thiếu cấu hình. Thẻ trigger có đầu "KHI"; cuối nhánh là viên "Kết thúc". "+" trên cạnh. Nhánh tách trái/phải, nhãn mục 1. Mở automation mới: chỉ có thẻ nét đứt "Chọn khi nào chạy".
- **Chọn bước:** mở **trong panel phải** (không popover): ô tìm, nhóm có icon, mỗi mục tên + một dòng mô tả.
- **Panel phải 380px:** đầu: icon, nhóm, tên bước (sửa tại chỗ). Tab **Thiết lập · Kiểm tra** (Base). Thiết lập: form theo thứ tự đọc tự nhiên, ô chọn có tìm (datahub, bảng, cột, người, list, mẫu, kết nối), ô văn bản có chip biến và nút `{ }` chèn biến (popover cây biến theo bước: tên bước › trường, có tìm), điều kiện dạng dòng "Trường – toán tử – giá trị" + "Thêm điều kiện" (Tất cả / Bất kỳ), chuyển Công thức ở góc. "Khi lỗi" để ở cuối, gọn. Kiểm tra: chạy bước này với dữ liệu chạy thử gần nhất, hiện đầu ra dạng bảng. Chân panel: Xoá bước.
- **Chạy thử:** hộp chọn dữ liệu mẫu (ô chọn dòng có tìm theo tên dòng; webhook dán JSON) → canvas tô xanh/đỏ/xám từng bước, panel tab Kiểm tra mở đầu ra; dải trên canvas "Chạy thử: không lưu dữ liệu" + nút Đóng chạy thử.
- **Cài đặt:** khuôn trang cài đặt V1 (`CaiDatList`): nhóm "Chạy" (các công tắc), "Giới hạn", "Báo lỗi"; lưu tự động như trang cài đặt V1.
- **Chỉ xem** (không có quyền sửa): ẩn "+", ⋯, Phát hành; panel chỉ đọc; dải "Chỉ Admin hoặc chủ cây sửa được".

## 4. Điện thoại

Không ưu tiên (Dương 13/12/2026: không ai dùng Automation trên điện thoại). Chỉ cần mở được, không vỡ trang; không chụp, không kiểm, không e2e phone cho Automation.

## 5. Nghiệm thu

Agent tự chạy app thật (DB e2e riêng của nhánh, dữ liệu tạo qua API: 1 automation đủ loại bước có nhánh và lặp, lượt thành công, lượt lỗi, automation mẫu của cây), chụp **mọi màn và mọi trạng thái** (rỗng, đang tải, lỗi, có dữ liệu, dữ liệu xấu nhất: tên 120 ký tự, 60 bước, 3 tầng nhánh, 500 lượt) ở 1440 (không chụp điện thoại), tự soi từng ảnh theo mục 0–4. Opus xem bộ ảnh trước khi báo Dương. Spec e2e automation sửa theo chữ mới và chạy lại pass.
