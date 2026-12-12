# Update v1 — việc dời sau phiên bản đầu

> Tạo 22/11/2026 (Dương yêu cầu). Gom những phần **đã có trong thiết kế đã chốt nhưng dời** để Stage chạy nhanh. Làm sau khi app hoàn thiện phiên bản đầu (xong Stage 12), thành đợt update đầu tiên.
> Quy định: mỗi lần rà phạm vi mà dời một phần thiết kế, ghi vào đây (module, mục thiết kế gốc, lý do dời, lúc nào cần). Làm xong thì xoá dòng. Lỗi nhỏ, nợ kỹ thuật ngắn hạn vẫn ở `progress.md` "Còn nợ".

## Module 4 — Quản lý Deal

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Bảng ánh xạ BPM, lệnh `deal.upsert` riêng | Module 4 mục 7.1, 14 | Làm khi nối BPM thật (4.7, Dương 22/11) |
| Bù cho cây đang chạy: cột công thức `Trần % com` (vai trò `tran_com`), dòng `Trần chia PS = 1` ở Tham số com; cây cũ không có cột thì lệnh rơi về `Tỉ lệ SoE` | Module 4 mục 9, 23/11 | Làm cùng việc bù cột dưới đây |
| Bù cột cho cây đang chạy (cột mới, `Mã ngoài`, cột team thành công thức) | Module 4, 4.7 | Chỉ cần cho cây tạo trước 4.7; làm trước khi nhập dữ liệu thật |
| Sinh lại snapshot drizzle cho migration 0021, 0022, 0023 (viết tay) | — | Khi `drizzle-kit` chạy được; kiểm `db:generate` không sinh diff thừa |

## Module 5 — Kết nối AI (Dương chốt 22/11, Module 5 mục 12)

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| OAuth 2.1 + PKCE + `resource`, Client ID Metadata Document, DCR, trang cho phép `/oauth/authorize` (375px), xoay refresh token; danh sách nguồn client cho phép | mục 2.3, 2.4, 6 | claude.ai, Claude Desktop, ChatGPT cần domain thật: làm khi lên VPS |
| Key API của cây (Manager tạo, Admin duyệt; Admin tạo thì Manager nhận), `docs/api/he-thong-ngoai.md` | mục 2.5, 8 | Làm cùng lúc nối BPM |
| Thao tác lớn qua AI: xem trước + mã xác nhận, "Kiểm khi chốt qua AI"; tới lúc đó chốt kỳ, mở lại kỳ, xác nhận đợt import, sửa template cây/team, chuyển vai trò cột cấm AI | mục 3.4 | Việc nên để người bấm trên web; làm khi Manager cần |
| Mở rộng quyền kết nối "phần mở rộng chờ duyệt, phần cũ vẫn chạy" (hiện: tạo kết nối mới) | mục 2.2 | Khi người dùng thấy phiền |
| Chính sách AI: mức cao nhất toàn hệ thống, hạn tối đa riêng | mục 6 | Khi Admin cần |
| Giới hạn 5.000 dòng ghi/giờ | mục 5 | Khi có lạm dụng |
| Phân trang danh sách token và tài khoản hệ thống | mục 7 | Khi quá vài trăm token |
| Tool chọn lọc còn lại: `soe_find`, `datahub_list`, `datahub_create`, `table_schema`, `table_alter`, `formula_check`, `deal_update`, `deal_bant_score`, `deals_rescore_queue`, `payment_schedule`, `payment_match`, `payment_confirm`, `dashboard_get`, `dashboard_save` (hiện đi qua `soe_call`) | mục 4.2 | Thêm theo nhật ký dùng (mục 4.8) |
| Chỗ dở 5A2: `metrics_query` đợi `consistent`; `deals_list` `period_mode: expected` tính đợt chưa về hạn như forecast; thử Codex thật | mục 4.3, 4.6 | Khi dùng thật thấy cần |
| Ma trận quyền đầy đủ theo kênh MCP × mức × nhóm cấm | mục 9 | Kiểm thử Stage 12 hoặc trước khi lên production |

## Module 6 — Thông báo (Dương chốt 22/11, Module 6 mục 14)

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Nhắc hạn tự dựng: quy tắc theo lớp (Cơ bản/Theo vai trò/Team/Tuỳ chỉnh), điều kiện lọc, người nhận riêng từng mốc, mẫu chèn cột, xem trước, cột Ngày giờ (job 5 phút), tạm dừng khi cột bị xoá, gom quá 50 dòng | mục 6.1–6.3, 6.5 | Hiện chỉ 2 quy tắc có sẵn + bản tin buổi sáng; làm khi Manager/Leader cần quy tắc riêng (hoặc gộp vào Automation) |
| Thông báo chung: đính kèm, hẹn giờ gửi, sửa sau khi gửi (nhãn "Đã sửa"), giới hạn 10/ngày, giữ 1 năm riêng | mục 7 | Khi dùng thật thấy cần |
| Gom thông báo 10 phút, giới hạn 20 thông báo/giờ, tắt thông báo theo đối tượng | mục 5.1, 5.3 | Khi lượng thông báo nhiều |
| Bản tin buổi sáng: chọn giờ, chọn ngày nhận (hiện cố định 08:00, chỉ bật/tắt) | mục 5.5 | Khi người dùng cần |
| Loại thông báo: deal mình Leading bị người khác sửa, template Deals đổi, chính sách com mới, kỳ khoá/mở, deal Won chưa chia đủ tỉ lệ | mục 3.2 | Thêm bằng `defineNotification` khi cần |
| Admin chỉnh thời hạn giữ thông báo, giới hạn nhắc hẹn/quy tắc | mục 10 | Hiện là hằng số |
| Phân trang `announcement.list_*` (hiện chỉ `limit`); nút Xem trước của 2 quy tắc nhắc hạn | mục 6.1, 7 | Khi danh sách dài / Manager cần |

## Module 7 — Dynamic Form (Dương chốt 22/11, Module 7 mục 14)

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Nguồn dữ liệu: nguồn Datahub, API nội bộ (danh sách Admin), API bên ngoài (key mã hoá, chặn địa chỉ nội bộ, 10 s, 1 MB, cache 60 s, 30 lần/phút), khối hiển thị tự dựng (Lặp / Một kết quả), biến thể theo giá trị, ảnh qua server, chi tiết khi bấm, tự điền từ kết quả, câu "chỉ dùng cho nguồn", cột Mã kết quả đã chọn, công tắc tắt API ngoài | mục 2.5–2.8 | Bản đầu chỉ cần form nhập liệu; làm ở update v1 |
| Thông báo có phản hồi mới: nút bật/tắt theo form (mặc định tắt, đã có nút mờ), ai bật mới nhận; nên gom theo giờ | mục 7 | Update v1 |
| Bảng lựa chọn (mỗi tiêu chí một cột Một lựa chọn) | mục 2.3 | Khi cần phiếu dạng lưới trên form |
| Nhảy trang theo câu trả lời; xem trước "đi thử từng nhánh" | mục 2.4 | Khi form dài nhiều nhánh |
| Ô "Tạo link điền sẵn" trong trình soạn (điền sẵn qua link vẫn chạy) | mục 2.3b | Khi người dùng cần |
| Nhúng form vào trang khác (iframe, `frame-ancestors`) | mục 3.1 | Khi landing page cần |
| "Cho sửa sau khi gửi" | mục 3.2, 5.2 | Khi cần |
| Link "Lưu và làm tiếp sau" cho form công khai | mục 4 | Khi form công khai dài |
| Thời gian làm bài, xáo trộn câu/lựa chọn, "Chấm lại theo đáp án mới" | mục 6.3, 6.4 | Khi Onboarding cần (xem lại ở Stage 9) |
| Biểu đồ tóm tắt từng câu ở tab Phản hồi | mục 7 | Hiện dùng dashboard Datahub trên bảng đích |
| Hàng nhiều cột (tối đa 3), video nhúng YouTube | mục 1.2, 2.1 | Stage 12 / khi cần |
| Báo chủ form một lần khi form công khai vượt ngưỡng chống spam (hiện chỉ ghi nhật ký) | mục 5.3 | Khi bị spam thật |
| Rà đủ chuẩn giao diện, bộ skill giao diện, `break-ui` cho trình soạn và form công khai | CLAUDE.md ngoại lệ Stage 7 | Stage 12 |
| Đổi kiểu câu đã tạo (hiện xoá và tạo lại); chọn từng Guest trong "Chọn người" (hiện chỉ có mẫu Sale/Data); tải ảnh bìa/logo lên (hiện chỉ nhận URL); "Đặt tên cột theo câu hỏi" | 7B1 | Khi người dùng cần |
| Ô tải file cho form nội bộ (hiện chỉ form công khai có tải file); câu Người dùng / Dòng liên kết trên trang điền (hiện ô khoá) | 7B2 | Khi cần |

## Module 8 — Knowledge, AI Hub (Dương chốt 22/11)

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Loại bài **Bài học deal** và **Hỏi đáp** | Module 8 mục 3.1 | Dương thiết kế Bài học deal cá nhân trong Quản lý Deal trước |
| API Knowledge (tìm, đọc bài) trong danh sách API nội bộ cho Nguồn dữ liệu của Form | Module 7 mục 2.5 | Làm cùng Nguồn dữ liệu |
| Ảnh tải lên trong bài Knowledge (hiện chèn bằng link https); phân trang danh sách Knowledge/AI Hub (hiện 50–100); tìm skill theo tên khi chọn "phiên bản mới của skill X"; cảnh báo "tên người cụ thể" trong skill (hiện chỉ dò email); render Markdown cho SKILL.md (hiện văn bản thô) | Module 8 mục 3.1, 4.1, 4.2, 7 | Stage 12 / khi dùng thật thấy cần |

## Module 9 — Onboarding (Dương chốt 22/11)

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Nhập đề bài test từ Excel/Google Sheet (mẫu cột: Câu hỏi, Loại câu, Lựa chọn A–F, Đáp án, Điểm) | Module 9 mục 2 | Hiện dựng bằng AI (`form_save`) hoặc JSON |
| Trình sửa checkpoint: chọn cột từ danh sách cột của bảng (hiện gõ tay tên cột), ô sửa bộ lọc thêm của điều kiện | Module 9 mục 3, 7 | Stage 12 / khi leader dùng thật |
| **Nhân bản kiểu Lark cho datahub, bảng, form** (Dương chốt 22/11): chủ nhân bản kèm dữ liệu; người được chia sẻ nhân bản cấu trúc về datahub của mình (kèm dữ liệu chỉ những dòng đang thấy, nếu cho phép); nhân bản lộ trình của người khác kéo theo form | Module 9 mục 2 | Update v1 |
| **Chặn xoá datahub "Onboarding" hệ thống tự sinh** (Dương 23/11): hiện là datahub thường (9C2 bỏ `system_key` vì cờ đó chặn làm đích form), chủ xoá được và lộ trình mẫu mất form. Cần cờ bảo vệ riêng: không xoá, không đổi tên, vẫn làm đích form được | Module 9 9C2 | Update v1 |
| **Chặn xoá datahub/bảng đang là bảng đích của form** (Dương 23/11): hiện xoá được, form mất chỗ ghi. Chặn kèm thông báo tên form đang dùng (hoặc bắt xoá/đổi đích form trước) | Module 7 mục 1.1, Module 2 | Update v1 |
| **Xem bài nộp theo quyền lộ trình** (Dương chốt 23/11): ai xem được lộ trình (Manager của cây, Leader trực tiếp, người được chia sẻ) thì xem được bài nộp của nhân sự đó. Trang nhân sự thêm tab "Bài nộp": on-job, Q&A, báo cáo ngày, bài test của đúng nhân sự, kèm Nhận xét/Đánh giá của leader; server đọc bằng quyền chủ form và lọc theo "Người điền" (như checkpoint); người xem chỉ đọc, chữa bài vẫn trong bảng của Leader. Không share bảng Datahub cho Manager/người theo dõi (khoá phân chia không lọc được theo "nhân sự tôi theo dõi"). Test quyền: người được chia sẻ lộ trình A không thấy bài của B; gỡ chia sẻ thì mất quyền ngay. Ước 20–30M token | Module 9 mục 7, 8 | Hiện Manager và người theo dõi thấy checkpoint nhưng không mở được bài nộp |
| **Nút "Chia sẻ" lộ trình ở trang nhân sự** (Dương 23/11): thêm/gỡ người theo dõi lúc nào cũng được, chọn nhiều người (server có sẵn `followers` ≤ 20 qua `plan.save`); lúc gắn lộ trình cũng chọn nhiều người thay vì một | Module 9 mục 1, 8 | Hiện chỉ chọn một người lúc gắn, gắn xong không sửa được trên web |
| Ảnh đại diện người dùng (tải ảnh); thẻ chi tiết người khi rê chuột trong ô grid canvas | `chuan-giao-dien.md` "Hiển thị người dùng" | Dời khi rà 12B (28/11): chưa có tải ảnh, dùng chữ cái đầu; trong grid xem thẻ ở panel dòng |
| **Mẫu datahub chuẩn SoE** (mockup split studio, khối "Khởi tạo nhanh từ mẫu chuẩn SoE": Chiến dịch Marketing, Kho Tài sản & Thiết bị, CSKH & Ticket SLA, Tạo datahub trống) | `design/giao_dien_mau/soe_hub_danh_sach_datahub_split_studio.html` | Chưa có thiết kế mẫu datahub; 12H-33 không làm khối này |

## Module 10 — Workhub (Dương chốt 09/12/2026, Module 10 mục 15)

Kéo vào Stage 10 (đã gỡ khỏi file này): Web Push và giờ yên lặng (Module 6), bình luận theo dòng cho Datahub (Module 9 mục 5).

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Tính sẵn tiến độ list, Workload theo nhóm, bảng chỉ số tính sẵn của nguồn Việc | Module 10 mục 12.2 | Đợt 2 đo được 135–286 ms ở Manager cả cây (chấp nhận v1); tính sẵn khi số người dùng tăng |
| Habit, Countdown | Module 10 mục 15 | Chưa có nhu cầu của team; không chạm mô hình dữ liệu |
| Đồng soạn thời gian thực trong editor (Yjs) | Module 10 mục 3.2 | Hiện chống ghi đè bằng `version`; làm khi nhiều người cùng sửa một việc |
| Nối lịch Google ghi hai chiều (tạo họp từ Workhub) | Module 10 mục 8.2 | Cần quyền Google rộng hơn |
| Tự động tạo việc / áp mẫu theo sự kiện (deal Won…) | Module 10 mục 2.7 | Thuộc Automation (đang hoãn) |
| Việc đổ về từ Gmail, thông báo và nhắc việc của Base | Module 10 mục 15 | Nối từng nguồn ngoài, dùng lại `workspace.task.create` |
| Chuỗi duyệt cấu hình sẵn theo list | Module 10 mục 3.9 | Khi việc cần duyệt cố định nhiều người |
| Phụ thuộc Gantt bắt đầu-bắt đầu, kết thúc-kết thúc; đường găng | Module 10 mục 9.2 | Khi dùng Gantt cho dự án lớn |
| Chạy offline | Module 10 mục 7 | PWA chỉ để cài và nhận Web Push |
| OCR file ảnh; xem trước DOCX/XLSX giữ định dạng cho người bị chặn tải | Module 10 mục 2.5 | Cần công cụ nặng trên VPS |
| Nguồn Ctrl+K của datahub, form, dashboard | Module 10 mục 9.7 | Câu hỏi ⌘K trong `progress.md` |

## Module 13 (Automation)

| Việc | Mục | Lý do / khi nào |
|---|---|---|
| Node Google Sheet (đọc/thêm/sửa dòng, trigger dòng mới) | Module 13 mục 12 | Bản đầu đi qua Apps Script ↔ webhook/HTTP; làm khi có Google Cloud project của công ty |
| Node AI | Module 13 mục 13 | Dương 12/12: sau này |
