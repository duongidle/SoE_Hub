# Update v1.2 — việc dời sau v1

> Tạo 22/11/2026 (Dương yêu cầu). Gom những phần **đã có trong thiết kế đã chốt nhưng dời** để Stage chạy nhanh. Ban đầu là đợt update đầu tiên sau v0.1. **v1 đóng 14/12/2026 (Dương chốt); file đổi tên từ `update_v1.md` thành `update_v1.2.md`**: các dòng dưới đây là việc của v1.2 và sau. Rà lại 13/12/2026: bỏ dòng đã xong hoặc đã có cách khác (Automation, Workhub đợt 3, ⌘K).
> Quy định: mỗi lần rà phạm vi mà dời một phần thiết kế, ghi vào đây (module, mục thiết kế gốc, lý do dời, lúc nào cần). Làm xong thì xoá dòng. Lỗi nhỏ, nợ kỹ thuật ngắn hạn vẫn ở `progress.md` "Còn nợ".

## Module 4 — Quản lý Deal

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Bù cột 4.7 còn lại cho cây đang chạy (cột team thành công thức) | Module 4, 4.7 | `Mã ngoài` (13B-2), `Trần % com` và quy tắc com 13/12 (V1-L1) đã bù; phần còn lại kiểm trước khi nhập dữ liệu thật |
| Automation mẫu "BPM → Deals": webhook vào + `deal.upsert` (ánh xạ trường bằng biến), đổi nhãn vai trò/Loại deal bằng điều kiện hoặc công thức, lập lịch đợt (node `payment.schedule` hoặc `operation.call`), tìm đợt theo mã ngoài trước `payment.confirm` | Module 4 mục 14, Module 13 | Thay bảng ánh xạ BPM và key API của cây (Dương 13/12). Làm khi có body mẫu thật từ BPM và BPM gửi được webhook |
| Index cá nhân `Doanh thu Tổng` đọc `Doanh thu theo người` như Index team (bỏ đợt chưa xác nhận) | Module 4 Index/KPI (Index team đổi 14/12) | Chờ Dương quyết; hiện cộng Index cá nhân của team có thể lớn hơn số team |
| Đợt nối BPM: 1 pháp nhân = 1 deal, `Ngày hoàn thành meeting` (CR theo Meeting done), đồng bộ tiền về | Module 4 mục 14 (GitHub issue #2) | Đổi mô hình Deals một lần khi nối BPM |
| Sinh lại snapshot drizzle còn thiếu (0021–0039, 0042, 0048, 0050–0052; migration viết tay) | — | Khi `drizzle-kit` chạy được; kiểm `db:generate` không sinh diff thừa |

## Module 5 — Kết nối AI (Dương chốt 22/11, Module 5 mục 12)

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| OAuth 2.1 + PKCE + `resource`, Client ID Metadata Document, DCR, trang cho phép `/oauth/authorize` (375px), xoay refresh token; danh sách nguồn client cho phép | mục 2.3, 2.4, 6 | claude.ai, Claude Desktop, ChatGPT cần domain thật: làm khi lên VPS |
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
| Thông báo chung: đính kèm, hẹn giờ gửi, sửa sau khi gửi (nhãn "Đã sửa"), giới hạn 10/ngày, giữ 1 năm riêng | mục 7 | Khi dùng thật thấy cần |
| Gom thông báo 10 phút, giới hạn 20 thông báo/giờ, tắt thông báo theo đối tượng | mục 5.1, 5.3 | Khi lượng thông báo nhiều |
| Loại thông báo "Deal Won chưa chia đủ tỉ lệ" (bốn loại còn lại và bản tin chọn giờ/ngày đã làm 16/12, nhánh `feat/notify-v12`) | mục 3.2 | Dời 16/12: người chuyển deal sang Won thường là chính Manager, mà người gây ra không nhận thông báo của mình; `deal.period.review` đã liệt kê `com_below_min` khi chốt kỳ. Làm khi Leader/người khác Manager cũng chốt Won, hoặc Dương muốn nhắc trước lúc chốt kỳ |
| Admin chỉnh thời hạn giữ thông báo, giới hạn nhắc hẹn/quy tắc | mục 10 | Hiện là hằng số |
| Phân trang `announcement.list_*` (hiện chỉ `limit`) | mục 7 | Khi danh sách dài |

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
| Thống kê tóm tắt câu Liên kết dòng (V1.2-F đã làm biểu đồ cho mọi kiểu câu khác, tính ở `grade.ts`); điểm từng người trong danh sách tab Cá nhân (`form.response.list` chưa trả điểm) | mục 7 | Câu Liên kết dòng phải đọc tên bản ghi ở bảng khác; điểm cần thêm trường ở server. Khi người dùng cần |
| Hàng nhiều cột (tối đa 3), video nhúng YouTube | mục 1.2, 2.1 | Khi cần |
| Báo chủ form một lần khi form công khai vượt ngưỡng chống spam (hiện chỉ ghi nhật ký) | mục 5.3 | Khi bị spam thật |
| Đổi kiểu câu đã tạo (hiện xoá và tạo lại); chọn từng Guest trong "Chọn người" (hiện chỉ có mẫu Sale/Data); tải ảnh bìa/logo lên (hiện chỉ nhận URL); "Đặt tên cột theo câu hỏi" | 7B1 | Khi người dùng cần |
| Ô tải file cho form nội bộ (hiện chỉ form công khai có tải file); câu Người dùng / Dòng liên kết trên trang điền (hiện ô khoá) | 7B2 | Khi cần |

## Module 8 — Knowledge, AI Hub (Dương chốt 22/11)

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Loại bài **Bài học deal** và **Hỏi đáp** | Module 8 mục 3.1 | Dương thiết kế Bài học deal cá nhân trong Quản lý Deal trước |
| API Knowledge (tìm, đọc bài) trong danh sách API nội bộ cho Nguồn dữ liệu của Form | Module 7 mục 2.5 | Làm cùng Nguồn dữ liệu |
| Ảnh tải lên trong bài Knowledge (hiện chèn bằng link https); phân trang danh sách Knowledge/AI Hub ở giao diện (server đã có `cursor`); tìm skill theo tên khi chọn "phiên bản mới của skill X"; cảnh báo "tên người cụ thể" trong skill (hiện chỉ dò email); render Markdown cho SKILL.md (hiện văn bản thô) | Module 8 mục 3.1, 4.1, 4.2, 7 | Khi dùng thật thấy cần |

## Module 9 — Onboarding (Dương chốt 22/11)

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Nhập đề bài test từ Excel/Google Sheet (mẫu cột: Câu hỏi, Loại câu, Lựa chọn A–F, Đáp án, Điểm) | Module 9 mục 2 | Hiện dựng bằng AI (`form_save`) hoặc JSON |
| Trình sửa checkpoint: chọn cột từ danh sách cột của bảng (hiện gõ tay tên cột), ô sửa bộ lọc thêm của điều kiện | Module 9 mục 3, 7 | Khi leader dùng thật |
| **Nhân bản datahub và bảng kiểu Lark** (Dương chốt 22/11): chủ nhân bản kèm dữ liệu; người được chia sẻ nhân bản cấu trúc về datahub của mình (kèm dữ liệu chỉ những dòng đang thấy, nếu cho phép). Form (`form.form.clone`), lộ trình (`onboarding.plan.clone`), dashboard đã nhân bản được | Module 9 mục 2 | Update v1 |
| Thẻ chi tiết người khi rê chuột trong ô grid canvas (ngoài grid đã có `PersonChip`) | `chuan-giao-dien.md` "Hiển thị người dùng" | Trong grid xem thẻ ở panel dòng. Tải ảnh đại diện đã làm (16/12/2026, Module 1 "Quyết định khi code") |
| Ảnh đại diện ở Workhub (`PersonDot`, chip riêng của Workhub) | Module 10 | Giao diện Module 10 đang vẽ lại; chỗ Workhub dùng `PersonChip` chung thì đã có ảnh |
| Ảnh đại diện trong ô lưới canvas (cột Người dùng) | Module 2, `chuan-giao-dien.md` "Hiển thị người dùng" | Lưới vẽ bằng canvas, cần tải và vẽ ảnh riêng; ô vẫn hiện tên |
| Ảnh ở các chỗ còn gọi `Avatar` không có `id`: form/settings, audience-picker, knowledge/read, onboarding follow/journey, workhub/fields, staff-workload | `chuan-giao-dien.md` "Hiển thị người dùng" | Các file này đang có PR khác sửa hoặc thuộc Workhub; truyền `id` vào `Avatar` là đủ |
| Lấy ảnh đại diện từ tài khoản Google | Module 1 | Chưa cần; hiện người dùng tự tải ảnh |

## Module 10 — Workhub (Dương chốt 09/12/2026, Module 10 mục 15)

Kéo vào Stage 10 (đã gỡ khỏi file này): Web Push và giờ yên lặng (Module 6), bình luận theo dòng cho Datahub (Module 9 mục 5).

| Việc | Thiết kế gốc | Lý do dời / khi nào cần |
|---|---|---|
| Tính sẵn tiến độ list, Workload theo nhóm, bảng chỉ số tính sẵn của nguồn Việc | Module 10 mục 12.2 | Đợt 2 đo được 135–286 ms ở Manager cả cây (chấp nhận v1); tính sẵn khi số người dùng tăng |
| Habit, Countdown | Module 10 mục 15 | Chưa có nhu cầu của team; không chạm mô hình dữ liệu |
| Đồng soạn thời gian thực trong editor (Yjs) | Module 10 mục 3.2 | Hiện chống ghi đè bằng `version`; làm khi nhiều người cùng sửa một việc |
| Việc đổ về từ Gmail, thông báo và nhắc việc của Base | Module 10 mục 15 | Nối từng nguồn ngoài, dùng lại `workspace.task.create` |
| Đường găng trên Gantt | Module 10 mục 9.2 | Dương dời 16/12/2026 khi làm chuỗi duyệt và kiểu phụ thuộc (bắt đầu-bắt đầu, kết thúc-kết thúc đã làm). Phần lớn thanh Gantt tính từ ngày tạo đến hạn, không phải lịch làm thật, nên đường găng tính ra dễ sai; làm khi các list dùng Lịch làm đều đặn |
| Chạy offline | Module 10 mục 7 | PWA chỉ để cài và nhận Web Push |
| OCR file ảnh; xem trước DOCX/XLSX giữ định dạng cho người bị chặn tải | Module 10 mục 2.5 | Cần công cụ nặng trên VPS |
| Lịch: Google tự báo về khi lịch đổi (`events.watch`) | Module 10 mục 8.3 | Cần HTTPS có chứng chỉ thật và tự gia hạn kênh; bản đầu đồng bộ lại khi mở màn |
| Lịch: Tìm giờ trống chung cho nhiều người | Module 10 mục 8.3 | Chồng lịch đã nhìn được; làm khi team cần |

## Module 13 (Automation)

| Việc | Mục | Lý do / khi nào |
|---|---|---|
| Node Google Sheet (đọc/thêm/sửa dòng, trigger dòng mới) | Module 13 mục 12 | Không còn chờ: project Google của công ty đã có trong `.env` (14/12). Dùng kết nối Google sẵn có của người chạy automation; chọn file bằng Google Picker nên quyền `drive.file` đủ, không xin thêm quyền. Google Sheets API và Google Docs API đã bật (Dương 14/12). Bản đầu vẫn chạy qua Apps Script ↔ webhook/HTTP |
| Node AI | Module 13 mục 13 | Dương 12/12: sau này |

## R17 + 13I (Knowledge, AI Hub, Automation theo mockup v1.1; dời 17/12/2026)

| Việc | Mục | Lý do / khi nào |
|---|---|---|
| Giá trị dự phòng cho nút "Áp dụng" ở gợi ý sửa lỗi của builder | Module 13 mục 13I-2 | Hiện "Áp dụng" chỉ bỏ qua bước lỗi; điền giá trị thay thế cần thiết kế riêng cho từng kiểu lỗi |
| "Lần tới" cho trigger theo cột ngày (ngày hẹn) ở danh sách Automation | Module 13 mục 13I-1 | Cần tính ngày chạy kế tiếp từ cột ngày của dòng; hiện chỉ trigger theo lịch có "Lần tới" |
| Màn quản lý lộ trình đọc và bộ skill | Module 8 mục R17 | Hiện tạo bằng lệnh registry, MCP và seed; chưa có màn cho Admin và người duyệt |
| "Chép bản mới vào gói" (cảnh báo nguồn cũ khi gửi skill) | Module 8 mục R17-SH | Phải ghi bản mới của bài Knowledge vào zip của người gửi; hiện chỉ cảnh báo và có "Bỏ qua" |
| Cùng lớp lỗi với `for_sale`: `z.coerce.boolean()` đọc "false" thành true ở tham số query của `workspace` (`in_inbox`, `include_fields` ở `filter-ops.ts`, `index.ts`, `fields.ts`) và `aihub/ops.ts` (`include_files`) | Module 8, 10 | Đã sửa `for_sale` ở `knowledge.article.search` (dùng `boolQ`, 17/12). Các chỗ còn lại chưa có người dùng gọi bằng "false" qua HTTP; đổi hết sang `boolQ` khi có việc ở các module đó |
