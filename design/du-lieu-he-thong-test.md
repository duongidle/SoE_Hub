# Dữ liệu hệ thống test (Dương chốt 29/11/2026)

DB dev từ nay cũng là DB của hệ thống test cho team. Dữ liệu phải trông như đang vận hành thật hằng ngày: không có chữ "mẫu", "thử", "demo", "test", "tạm" trong tên khách, datahub, form, bài viết, skill. Lộ dữ liệu trong DB không phải lo (Dương), nhưng **repo vẫn public**: không commit giá trị lấy từ `examples/`, không commit nội dung seed dài (bài viết, skill, danh sách khách); những thứ đó để ở thư mục ngoài repo `../SoE_hub_seed/`, script trong repo đọc lúc chạy (cùng cách `../SoE_hub_demo-*.json`).

## 1. Làm sạch
- Sao lưu trước: `pg_dump` toàn bộ DB dev ra `../SoE_hub_backups/dev-<ngày>.sql`.
- Xoá mọi dữ liệu nghiệp vụ (datahub, bảng, dòng, lịch sử dòng, view, dashboard, chart, form, phản hồi, onboarding, knowledge, AI Hub, thông báo, nhắc hẹn, feedback, tuỳ chọn người dùng, token AI, file, audit cũ, outbox, job). **Giữ** tài khoản, mật khẩu, vai trò, cây tổ chức, quyền bổ sung, cấu hình hệ thống, template Deals của Admin.
- Tài khoản cũ giữ nguyên danh sách (kể cả tài khoản đang khoá, tài khoản e2e inactive).

## 2. Tài khoản mới (cây tổ chức)
- Hà Tăng (Manager, gốc).
- Khuê Võ (Leader) → Dương Trần, Linh Nguyễn.
- Phát Phạm (Leader) → **Phúc Đào**, **Vy Diệp** (mới, User).
- **Niên Lương** (mới, Leader, team mới dưới Hà Tăng) → **Quế Nguyễn**, **Huy Lê** (mới, User).
- Email `ten.ho@base.vn` không dấu như tài khoản cũ (phuc.dao, vy.diep, nien.luong, que.nguyen, huy.le). Mật khẩu ghi vào `../SoE_hub_tai-khoan-dev.txt` (ngoài repo), không ghi vào repo.

## 3. Deal và com
- ≥ 5.000 deal, Start date từ 01/2024 tới 29/11/2026, chia cho mọi người làm deal theo ngày vào làm (người mới có ít deal hơn, deal bắt đầu sau khi xong onboarding).
- Phân bố loại deal, quy mô (giá trị, doanh thu), tỉ lệ thắng, chu kỳ deal, nguồn lead, BANT… **hiệu chỉnh theo file thật** `examples/Quản lý Deal SoE (Dương TVD).xlsx` (đọc lúc chạy), có mùa vụ, có outlier (vài deal tỉ đồng), funnel hợp lý; deal cũ đã đóng (Won/Lost), deal gần đây còn mở.
- Chính sách com: **chính sách hiện hành** (`examples/chinh_sach_base_crm_ver_2.0_01062026_.pdf` + sheet chính sách trong file xlsx), hiệu lực áp cho toàn bộ giai đoạn seed. Tham số com như thật.
- Chia com như thật: người tham gia theo vai trò (chính, Associate, Advisor…) đúng Module 4; com tính **bằng engine của hệ thống** (đi qua lệnh/registry hoặc đường import chuẩn để công thức, rollup, sổ com tự tính), không ghi số com bằng tay.
- Đợt thanh toán, tiền về (khớp đợt), sổ com, chốt kỳ các tháng đã qua (tới 10/2026), snapshot forecast hằng tháng; tháng 11/2026 đang mở, có tiền về chờ kiểm, vài đợt sắp đến hạn / quá hạn.
- Bảng Index, Probation KPI, Doanh thu theo người có dữ liệu như thật.
- Tên khách hàng: tên công ty Việt Nam trông thật (ngành nghề, địa phương, loại hình), không trùng tên công ty thật nổi tiếng; người liên hệ có tên thật.

## 4. Onboarding đã hoàn thành
- Lộ trình theo `examples/Lộ trình onboard Dương.xlsx`.
- **Dương Trần, Phúc Đào, Linh Nguyễn** đã onboard xong (trước khi có deal riêng): đủ mọi việc đã tick, bài kiểm tra (phản hồi Dynamic Form, điểm thật, đạt), Q&A, bài thu hoạch on-job, báo cáo ngày, mọi checkpoint đạt, đánh giá cuối "Đạt".

## 5. Kiến thức và AI
- ~20 bài Knowledge đa dạng (sản phẩm Base, nghiệp vụ SoE, quy trình nội bộ, bài học deal), đã duyệt và xuất bản (vài bài đang chờ duyệt), nhiều tác giả, có lượt xem.
- ~20 skill AI Hub là gói Agent Skills thật (SKILL.md chuẩn, chạy được), qua kiểm tra, đã duyệt.

## 6. Còn lại để trông như đang chạy
- Vài datahub khác có ích (theo dõi lead, khách hàng trọng điểm, khảo sát nội bộ…) với form gắn vào và phản hồi; báo cáo ngày đều đặn.
- Dashboard được ghim ở Tổng quan cho từng người; thông báo, nhắc hẹn gần đây; "mở gần đây".

## 7. Nghiệm thu
- Số và biểu đồ phải đúng: kiểm tay ≥ 5 deal (com theo chính sách = com hệ thống tính), tổng doanh thu/com theo người khớp giữa bảng, dashboard, sổ com.
- Đăng nhập từng vai trò, chụp ảnh Tổng quan, Quản lý Deal, dashboard Deals, Sổ com, Chốt kỳ, Onboarding (Leader + người đã xong), Knowledge, AI Hub: không màn nào trống hay sai.
- Chạy lại được: script `pnpm --filter @soe/api demo:seed` (hoặc lệnh mới) dựng lại từ đầu, deterministic (seed ngẫu nhiên cố định).
