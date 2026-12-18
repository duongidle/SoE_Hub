# Module 10 — Workhub (giao việc, task list, làm việc hằng ngày)

> Trạng thái: **Đã chốt** · 09/12/2026 (Dương). Mục 8.3 (menu Lịch) chốt 18/12/2026. Nền là đề xuất của Khuê (23–27/11/2026); Dương chốt hướng và các quyết định khó đảo ngày 09/12 (mục 0). Chỗ Opus tự quyết khi viết lại ghi "(Opus 09/12)".
> Tên: giao diện gọi **Workhub**; code, menu AI và tiền tố bảng giữ `workspace` / `ws_` như đã có (`AI_MENUS`, route `/workhub`).
> Phụ thuộc: [Module 0](module0-nen-tang.md) (registry, outbox, file, thùng rác, lịch sử), [Module 1](module1-tai-khoan-phan-quyen.md) (cây tổ chức, phạm vi xem, chuyển giao), [Module 2](module2-datahub.md) (dòng, bộ kiểu cột, khoá phân chia), [Module 3](module3-metric-dashboard.md) (engine chỉ số), [Module 4](module4-quan-ly-deal.md) (Deals, ngăn chi tiết deal, vai trò cột), [Module 5](module5-ket-noi-ai.md) (menu `workspace`, tool chọn lọc), [Module 6](module6-thong-bao.md) (`notify.send`, engine chạy lịch, nhắc hẹn, bản tin, Web Push), [Module 7](module7-dynamic-form.md) (form gắn việc onboard, phiếu tạo việc), [Module 9](module9-onboarding.md) (Onboarding thành lớp hiển thị, mục 5.2).
> Thuộc **v1**, làm trọn trong v1 theo ba đợt (mục 16). Phần Google (mục 3.10, 8.2) cần domain thật và Google Cloud project.

Nguồn: brief mục 14 Workspace ("phân việc cho nhân viên, như một ứng dụng tasks thông thường nhưng chuyên nghiệp, trực quan, dễ dùng"; "nhân viên được nhắc việc, phản hồi công việc"); đề xuất của Khuê (bản trước của file này, xem git log); cách một Leader SoE đang quản lý việc; bộ tính năng cốt lõi của TickTick (Khuê gõ thử 26/11, mục 9.3); trao đổi Dương – Opus 09/12/2026; số đo hiệu năng 09/12 (mục 12.2). Không có file mẫu trong `examples/` (team đang quản lý việc bằng tay): mọi trạng thái và giá trị mặc định nằm ở mục 14.

**Nguyên tắc:**

- Workhub là **nơi làm việc hằng ngày** của người dùng SoE Hub, kiểu TickTick, trên nền **việc giữa người với người** (ai giao, ai làm, hạn nào, tới đâu, ai duyệt), và **mạnh nhất ở việc theo deal**.
- **Mọi nhóm việc là Task list** (gọi tắt là list), đủ tính năng như nhau. Có hai loại: **list của team** và **list cá nhân** (mục 2.3).
- Có **bộ bảng riêng** `ws_*`, không đặt trong Datahub (đo 09/12: bảng riêng có index thường mới đủ nhanh, mục 12.2).
- **Một việc chỉ có một bản, nằm ở Workhub.** Mọi module tạo việc qua `workspace.task.create` và chỉ hiển thị lại. Onboarding chỉ còn là lớp hiển thị (mục 5.2).
- **Việc gắn được vào một dòng Datahub bất kỳ**; deal là trường hợp quen nhất. Mở từ dòng thì ai xem được dòng thấy việc của dòng đó (mục 5.1).
- **Việc riêng tư** chỉ chủ thấy: Leader, Manager, Admin đều không thấy (mục 4.0), như datahub riêng (Module 1 mục 4.2).
- **Inbox theo tiêu chí**, không phải nơi chứa (mục 2.1).
- **Thời hạn thuộc người giao, Lịch làm thuộc người nhận. Ưu tiên là một giá trị trên việc, thuộc người nhận** (mục 3.1).
- Dùng lại phần chung: phạm vi theo cây (Module 1), `notify.send` và engine chạy lịch (Module 6), lịch sử và outbox (Module 0), engine chỉ số (Module 3), bộ kiểu cột (Module 2), editor Tiptap đã có. Phần mới dùng được ở chỗ khác thì làm thành phần chung: **bình luận** (mục 6), **Web Push** (mục 7), **phiên bản file và trích văn bản** (mục 2.5), **bảng lệnh Ctrl+K** (mục 9.7).

---

## 0. Quyết định chốt 09/12/2026 (Dương)

| # | Quyết định | So với đề xuất của Khuê |
|---|---|---|
| 1 | Workhub là công cụ làm việc hằng ngày toàn năng, **làm trọn trong v1** (ba đợt, mục 16) | Giữ; lật dòng 80 của `quy-dinh-chung.md` |
| 2 | Nơi chứa việc: **list hoặc một dòng Datahub bất kỳ** (deal, đợt thanh toán, dòng datahub riêng…) | Khuê: list hoặc deal |
| 3 | Việc gắn dòng: ai xem được dòng thấy việc **khi mở từ dòng đó** (ngăn chi tiết dòng, màn Việc theo deal). Ở tìm kiếm, Ctrl+K, dạng xem chung chỉ thấy việc mình có vai trò, qua list, hoặc qua quyền Leader/Manager | Khuê: thấy ở mọi chỗ. Đổi vì đo 09/12: gộp nhánh "xem được deal" vào "mọi việc tôi thấy" mất 2,1 s (mục 12.2) |
| 4 | **Một ưu tiên trên việc**, người nhận sở hữu, người giao đặt lúc giao | Khuê: ưu tiên riêng từng người |
| 5 | **Onboarding là lớp hiển thị**: mỗi việc onboard là việc của Workhub; việc onboard mang cờ "chỉ người thật tick" để giữ luật cấm AI | Giữ ý Khuê, thêm cờ |
| 6 | Leader thấy mọi **việc công** của nhân viên; **không mở được list** mình không có tên | Giữ Khuê |
| 7 | **Việc riêng tư và list cá nhân**: Leader, Manager, Admin đều không thấy | Mới |
| 8 | **Admin không xem Workhub** | Khuê: Admin xem chỉ đọc |
| 9 | **Việc con một cấp** | Khuê dời |
| 10 | Loại việc **Họp**, gắn deal, đếm được | Mới |
| 11 | Deals có cột **Việc tiếp theo**, **Hạn việc tiếp theo** do hệ thống điền; view "Deal mở chưa có việc tiếp theo" | Khuê: bảng Deals không thêm cột |
| 12 | Bảng việc là **nguồn của engine chỉ số** (dashboard, checkpoint) | Mới |
| 13 | **Mẫu list** và **áp mẫu vào một dòng/deal** bằng tay; tự động theo sự kiện để Automation | Khuê dời mẫu |
| 14 | **Web Push** kéo từ `update_v1.2.md` vào Stage 10 | Mới |
| 15 | Điện thoại: **Hôm nay, Inbox, nhập nhanh, chi tiết việc** phải chạy tốt ở 375px | Mới |
| 16 | Không nhập việc từ công cụ khác (team đang làm tay); **AI qua MCP đủ để tự điền việc** (mục 10) | Mới |
| 17 | Habit, Countdown, đồng soạn thời gian thực: dời (`update_v1.2.md`). Lịch hai chiều: làm ở mục 8.3 (Dương 18/12) | Giữ dời |

## 1. Khái niệm

| Khái niệm | Là gì | Ví dụ |
|---|---|---|
| **Inbox** | Dạng xem gom việc **chưa phân loại xong** của mình (mục 2.1). Mỗi người một Inbox | "Gọi lại anh B về báo giá" vừa gõ nhanh |
| **Việc** | Có người giao, đúng một người nhận, người theo dõi, thời hạn, ưu tiên, trạng thái, ba vùng Mô tả / Kết quả / Comment, lịch sử | "Soạn kịch bản demo HRM", hạn 25/11, Linh nhận |
| **Loại việc** | `Việc` (mặc định) hoặc `Họp` (mục 3.12) | "Họp demo với Công ty A" 14:00–15:00 |
| **Việc con** | Việc nằm dưới một việc khác, một cấp, có người nhận và hạn riêng (mục 3.11) | "Chuẩn bị số liệu" dưới "Bàn giao khách A" |
| **Nơi chứa** | **List** hoặc **dòng gắn** (một dòng Datahub, thường là deal); một việc có thể có cả hai. Có ít nhất một thì việc không ở Inbox vì thiếu chỗ | Việc chỉ gắn deal "Công ty A"; việc trong list "Demo HRM" và gắn deal "Công ty A" |
| **Thư mục** | Gom list; tên, icon, màu, cấp do người dùng đặt | "Khách hàng", "Nội bộ" |
| **Task list (list)** | Nơi gom việc cùng chủ đề: đội ngũ, mục tiêu, nhóm, tiến độ, tài liệu, trường tuỳ chỉnh, cài đặt duyệt. **List của team** hoặc **list cá nhân** | "Demo HRM"; "Việc nhà" (cá nhân) |
| **Việc riêng tư** | Việc chỉ chủ thấy (mục 4.0) | "Đi khám răng 15h" |
| **Nhóm công việc** (nhóm) | Một phần trong list (section) | "Giai đoạn 1 - hạn 30/11" |
| **Tài liệu** | Kho file của list, tự gom từ đính kèm và tải riêng, có phiên bản và tìm trong nội dung | Báo giá v1, v2 |
| **Bình luận** | Trao đổi dưới việc, list hoặc dòng Datahub, nhắc tên được | "@Linh phần mục lục cần thêm nhãn ngành" |
| **Custom field** | Trường do từng list định nghĩa, thuộc vùng Mô tả, Kết quả hoặc Duyệt | "Link file đã gửi" (vùng Kết quả) |
| **Chuỗi duyệt, Phiếu duyệt** | Các lượt duyệt của một lần Báo xong; mỗi lượt có Phiếu duyệt | Linh báo xong → Khuê duyệt và chuyển tiếp → Dương duyệt |
| **Mẫu list** | Khuôn list (nhóm, trường, cài đặt duyệt, việc mẫu với hạn tương đối) để tạo list mới hoặc áp vào một deal (mục 2.7) | "Bàn giao khách sau Won" |

## 2. Inbox, thư mục, Task list

### 2.1 Inbox · [Lõi] [Khó đảo]

Inbox là chỗ **cần được dọn**: một dạng xem theo tiêu chí, không phải nơi chứa. Việc đủ thông tin thì **tự rời Inbox**, không cần bấm "chuyển".

- **Mỗi người một Inbox.** Đổi được tên hiển thị, không xoá được.
- **Tiêu chí tối thiểu** (cố định): việc mở (không `Xong`, `Huỷ`, `Không làm`) mà mình là người nhận, hoặc mình tạo mà chưa có người nhận, và **thiếu ít nhất một** trong: nơi chứa (list hoặc dòng gắn), ưu tiên, thời hạn, người nhận. Việc `Họp` không xét ưu tiên. Việc con không xét nơi chứa (đi theo việc cha). (Opus 09/12)
- **Tiêu chí thêm** (từng người): thêm điều kiện bằng bộ lọc nâng cao (mục 9.5), chỉ **mở rộng** Inbox, không bỏ được tiêu chí tối thiểu.
- **Việc vào Inbox từ đâu:** gõ nhanh không chọn list (mục 9.3); được giao mà còn thiếu thông tin; tạo từ một dòng/deal mà thiếu ưu tiên, thời hạn hoặc người nhận; từ module khác qua `workspace.task.create` (mục 5.6) mà thiếu thông tin; việc rời list vì list bị xoá mềm hay người nhận rời đội ngũ. Việc onboard **không** vào Inbox vì đã có list và ưu tiên (mục 5.2).
- **Thao tác phân loại nhanh** ngay trên từng dòng Inbox, không phải mở chi tiết: chọn list (`~` hoặc kéo sang list ở thanh bên), ưu tiên (`Alt+1`/`Alt+2`/`Alt+3`), thời hạn (bộ chọn ngày gõ được "mai", "t6"), người nhận (`@`), tag (`#`); chọn nhiều dòng để gán cùng lúc; **menu chuột phải** đủ thao tác (mục 9.4). Màn **Xử lý Inbox** đưa từng việc một, phím tắt cho từng thao tác, xong thì tự sang việc kế tiếp.
- Việc thiếu thông tin vẫn hiện ở nơi khác nếu có (ví dụ đã có list nhưng chưa có ưu tiên: hiện ở cả list và Inbox). Việc có thời hạn thì vẫn có nhắc hạn dù còn ở Inbox.
- Bản tin 08:00 (Module 6 mục 5.5) hiện số việc còn trong Inbox; **bấm vào bản tin mở thẳng Inbox** để xử lý luôn.
- Dữ liệu: Inbox là truy vấn theo tiêu chí, không phải cột; tên Inbox và tiêu chí thêm lưu ở `ws_inbox_prefs` (mục 12).

- Ưu tiên là cột trên `ws_tasks` (mục 3.1), nên Inbox đi bằng partial index trên việc mở thiếu nơi chứa, ưu tiên, thời hạn hoặc người nhận (mục 12).

### 2.2 Thư mục

- **Thư mục** gom các list; tên, **icon**, màu, thứ tự và cấp lồng nhau **do người dùng tự đặt**, không có danh sách cố định. Icon chọn từ bộ icon của giao diện (`lucide-react`, đã có trong `apps/web`, có ô tìm) hoặc một emoji; chưa chọn thì dùng icon thư mục mặc định.
- **Thư mục chung** của cây: Manager và Leader tạo, đổi tên, sắp xếp; chủ list chọn thư mục chứa list của mình. Một list nằm trong tối đa một thư mục chung.
- **Thư mục riêng** của từng người: chỉ chủ thấy, dùng để sắp thanh bên theo ý mình; bất kỳ list nào mình xem được đều kéo vào thư mục riêng được.
- Thư mục **không cấp quyền**: người không xem được một list thì không thấy list đó trong thư mục; thư mục không còn list nào cho người xem thì ẩn. Xoá thư mục: các list bên trong ra ngoài gốc, không xoá list.
- Thư mục chỉ chứa list, không chứa việc trực tiếp.

### 2.3 Task list · [Lõi] [Khó đảo]

| Trường                 | Ghi chú                                                                                                                                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tên                    | Bắt buộc, 1–120 ký tự, **không trùng trong cây** (không phân biệt hoa thường, không phân biệt dấu). Báo trùng chỉ nói "Tên này đã có trong cây", không hiện list mà người dùng không xem được                                                  |
| Icon                   | Tuỳ chọn, chọn như icon thư mục (mục 2.2), kèm màu; hiện cạnh tên list ở thanh bên, danh sách việc, Ctrl+K                                                                                                                                     |
| Thư mục                | Tuỳ chọn (mục 2.2)                                                                                                                                                                                                                             |
| Đội ngũ                | Danh sách người trong cây, mỗi người một vai trò: **Quản lý list** (ít nhất một), **Thành viên**, **Theo dõi**. Đội ngũ chính là những người thấy list                                                                                         |
| Mục tiêu               | Tuỳ chọn, văn bản dài có định dạng. Ô gợi ý: "Xong list này thì có gì"                                                                                                                                                                         |
| Ghi chú                | Tuỳ chọn, một trang soạn bằng editor (mục 3.2) để đội ngũ tự ghi mọi thứ của list: phạm vi làm và không làm, đầu mối liên hệ, link hay dùng, quyết định đã chốt… Ai sửa theo ma trận phân quyền (mục 4.1), có lịch sử phiên bản như vùng Mô tả |
| Ngày bắt đầu, Thời hạn | Tuỳ chọn                                                                                                                                                                                                                                       |
| Trạng thái             | `Đang chạy` (mặc định) / `Tạm dừng` / `Xong` / `Lưu trữ`, cố định cho mọi list |
| Cài đặt duyệt          | `Cần duyệt` (mặc định) hoặc `Không cần duyệt` (mục 3.5)                                                                                                                                                                                        |
| Phân quyền             | Ma trận ai làm được gì trong list, Quản lý list tick chọn (mục 4.1)                                                                                                                                                                            |
| Người duyệt mặc định   | Tuỳ chọn, một người trong đội ngũ; duyệt lượt đầu cho việc trong list khi nhóm công việc không đặt riêng (mục 3.9)                                                                                                                             |
| Bộ trường tuỳ chỉnh    | Mục 3.3                                                                                                                                                                                                                                        |
| Dạng xem mặc định      | Một trong sáu dạng (mục 9.2)                                                                                                                                                                                                                   |
| Mức độ ưu tiên         | `Cao` / `Trung bình` / `Thấp`, tuỳ chọn; Quản lý list đặt. Dùng để sắp, lọc list ở thanh bên và trang Các list                                                                                                                                 |
| Ghim                   | Mỗi người tự ghim list lên đầu thanh bên của mình (ghim riêng, người khác không thấy)                                                                                                                                                          |
| Nhóm công việc         | Mục 2.4                                                                                                                                                                                                                                        |
| Tài liệu               | Mục 2.5                                                                                                                                                                                                                                        |

- Mọi trường trừ Tên và Quản lý list đều tuỳ chọn, nên một list đơn giản chỉ có tên và một người; list lớn có đủ mục tiêu, đội ngũ, nhóm, thời hạn.
- List `Xong` hoặc `Lưu trữ` không nhận việc mới; việc còn mở được báo khi chuyển trạng thái ("Còn 3 việc mở: huỷ hết hay giữ?").
- Không xoá cứng list: chỉ `Lưu trữ`. Tạo nhầm (chưa có việc nào) thì người tạo xoá mềm, khôi phục trong 7 ngày như Module 2.
- Người tạo list thành Quản lý list.

**Loại list** (Dương chốt 09/12): chọn lúc tạo, mặc định **List của team**.

| | List của team | List cá nhân |
|---|---|---|
| Ai thấy | Đội ngũ list; Manager của cây; Leader chỉ thấy việc của nhân viên mình (mục 4) | **Chỉ chủ list.** Leader, Manager, Admin không thấy, không thấy cả tên |
| Đội ngũ, ma trận phân quyền, người duyệt mặc định | Có | Không (chỉ một người) |
| Việc trong list | Mọi việc | Chỉ việc chủ list **tự giao cho mình**; không gắn dòng của datahub "Quản lý Deal" |
| Duyệt | Theo cài đặt | Không (việc tự giao luôn không cần duyệt) |
| Tài liệu | Theo mục 2.5 | Chỉ chủ list |

- **Đổi list cá nhân thành list của team** được: hỏi xác nhận "N việc sẽ thành việc công, Leader và Manager sẽ thấy". Đổi ngược lại chỉ khi mọi việc trong list là việc chủ list tự giao và không gắn dòng Quản lý Deal. (Opus 09/12)
- Thư mục riêng, tag riêng dùng được cho cả hai loại.

### 2.4 Nhóm công việc · [Lõi]

Nhóm công việc (gọi tắt: nhóm) là một phần trong list (section), một khái niệm duy nhất cho mọi cách chia phần (kể cả giai đoạn có hạn), **đầy đủ tính năng**:

- Tên, thứ tự, mô tả ngắn; **thời hạn tuỳ chọn**; **cài đặt duyệt riêng** và **người duyệt mặc định riêng** (tuỳ chọn, mục 3.5, 3.9); gập/mở.
- **Tiến độ** của nhóm tự tính (mục 2.6). Nhóm có thời hạn mà hết hạn vẫn còn việc mở thì hiện "Trễ N ngày".
- Một việc thuộc tối đa một nhóm; việc không thuộc nhóm nào hiện ở khối "Không có nhóm".
- Nhóm hiện ở mọi dạng xem: nhóm theo trong Danh sách và Bảng, cột trong Kanban, thanh tổng hợp và dấu thời hạn trong Gantt.
- Xoá nhóm: các việc trong đó chuyển về "Không có nhóm", không bị xoá.

### 2.5 Tài liệu của list · [Khó đảo]

Mỗi list có một phần **Tài liệu**: kho tập hợp **tự động** từ đính kèm của tất cả việc trong list (cả vùng Mô tả và Kết quả), cộng với tài liệu **tải riêng** thẳng vào phần này. Một tài liệu là **file tải lên** hoặc **link Google Drive** (mục 3.10).

- **Hiển thị:** danh sách tài liệu kèm nguồn ("đính kèm ở việc X" hoặc "tải riêng"), **phiên bản hiện hành** (v1, v2…), người tải, dung lượng, loại (file hay link Drive); lọc theo loại, người tải, việc, nhóm công việc, khoảng ngày cập nhật; xem trước (ảnh, PDF) không cần tải về.
- **Tìm kiếm mạnh:** tìm theo **tên file**, **ghi chú**, tên việc chứa file, và **nội dung văn bản trích từ file** (PDF có chữ, DOCX, XLSX, PPTX, MD, TXT). Không phân biệt dấu và hoa thường, chịu sai chính tả nhẹ (`unaccent` + `pg_trgm`, Postgres full-text, như Module 8 mục 3.2); kết quả khớp tên xếp trên khớp nội dung và hiện đoạn trích có từ khoá. Có ô tìm toàn bộ tài liệu mọi list mình xem được ở Ctrl+K (mục 9.7).
- **Chế độ phiên bản:** một tài liệu có nhiều **phiên bản**. Tải phiên bản mới lên cùng tài liệu (hoặc gắn một file vào tài liệu có sẵn) thì số phiên bản tăng, bản cũ giữ nguyên. Xem lịch sử phiên bản (ai, khi nào, ghi chú thay đổi), tải hoặc xem bản cũ, **khôi phục** bản cũ làm bản hiện hành. Dung lượng phiên bản tính vào hạn mức mỗi người (Module 0).
- **Quyền mặc định:** người xem được list xem được Tài liệu; tải riêng và tải phiên bản mới: thành viên và Quản lý list; xoá: người tải, Quản lý list (đi vào thùng rác của Module 0). Việc bị Huỷ không làm mất tài liệu.
- **Phân quyền trên từng tài liệu** (người tải hoặc Quản lý list đặt):
  - **Người được xem:** mặc định **tự gồm mọi người xem được list** (kể cả người vào đội ngũ sau); với tài liệu đến từ đính kèm của việc thì là mọi người xem được việc đó. **Bỏ một người ra** thì người đó không thấy tài liệu dù vẫn xem được list. **Thêm người ngoài list** (trong cùng cây) thì người đó xem được riêng tài liệu này, không thấy list hay việc.
  - **Người được chỉnh sửa:** đổi tên, ghi chú, tải phiên bản mới, khôi phục phiên bản; mặc định người tải và Quản lý list.
  - **Chặn tải về** (ô tick): người xem chỉ xem trước trên web, không có nút tải, không có link tải trực tiếp. Người tải và Quản lý list vẫn tải được. File không xem trước được thì người bị chặn chỉ thấy tên và thông tin (cách xem trước DOCX, XLSX: cuối mục 2.5). Không chặn được chụp màn hình; ô này chỉ để tránh tải nhầm, phát tán dễ dàng.
  - **Quyền riêng ghi đè quyền của list**, cả bớt người lẫn thêm người, trong giới hạn cùng cây (hai cây không bao giờ thấy dữ liệu của nhau). Quyền riêng áp ở **mọi chỗ** file xuất hiện, kể cả ở đính kèm của việc, để không đi vòng qua được.
  - Link Google Drive theo quyền chia sẻ của chính Google Drive; SoE chỉ ẩn link khỏi người không được xem, không chặn tải được.
- File đính kèm ở việc chưa có list không vào Tài liệu của list nào; xuất hiện ở Tài liệu khi việc được chọn list.
- **Phiên bản file và trích văn bản làm ở Module 0**, thành phần chung (Khuê chốt 27/11): Tài liệu của list, Knowledge, Form, cột Đính kèm của Datahub đều dùng được. Workhub chỉ dựng màn Tài liệu trên nền đó (mục 17).

**Quyết định khi viết lại (Opus 09/12):**

- **Trích văn bản chạy trong worker bằng thư viện Node** (PDF có chữ, DOCX, XLSX, PPTX, MD, TXT), không cần công cụ ngoài trên VPS. Trần 1 MB chữ mỗi phiên bản; file quá trần chỉ tìm theo phần đầu, ghi chú "chỉ tìm được phần đầu". PDF dạng ảnh không trích (không OCR).
- **Xem trước cho người bị chặn tải:** ảnh và PDF xem trực tiếp; DOCX, XLSX, PPTX xem bằng **văn bản đã trích** (không giữ định dạng). Không chuyển file sang PDF ở server nên không cần LibreOffice trên VPS.
- Phiên bản file, trích văn bản là thành phần chung của Module 0 (`files` thêm phiên bản, `file_texts`); Workhub dựng màn Tài liệu trên đó. Knowledge, Form, Datahub dùng sau khi cần.
- Bản cũ của file **không tự xoá**; vẫn tính vào hạn mức 2 GB mỗi người (Module 0). Người có quyền sửa tài liệu xoá được từng bản cũ (vào thùng rác).

### 2.6 Tiến độ và cờ cần chú ý

- **Tiến độ** tự tính: số việc `Xong` / tổng việc không `Huỷ`, không `Không làm`, cho cả list và từng nhóm. Không tính theo giờ.
- **Cờ cần chú ý** (list `Đang chạy`; luôn bật, không có công tắc riêng; chỉ Quản lý list thấy):
  - **Thiếu việc tiếp theo**: không còn việc mở nào.
  - **Nguội**: không có hoạt động (việc mới, đổi trạng thái, bình luận, tài liệu mới) trong N ngày, mặc định 14, Manager đổi cho cây.
  - **Nhóm trễ**: có nhóm hết thời hạn mà còn việc mở.

### 2.7 Mẫu list (Dương chốt 09/12)

- **Lưu thành mẫu** từ một list có sẵn: giữ nhóm công việc, custom field, cài đặt duyệt, ma trận phân quyền, người duyệt mặc định theo **vai trò** (không theo tên người), và các việc mẫu: tên, Mô tả, checklist, việc con, nhóm, ưu tiên, cài đặt duyệt, **hạn tương đối** ("ngày 0 + 3"), người nhận theo vai trò (Người áp mẫu, Leading của deal, để trống).
- **Mẫu của tôi** (chỉ mình) hoặc **mẫu chung của cây** (Manager, Leader tạo; mọi người dùng).
- **Tạo list từ mẫu:** chọn ngày 0, đội ngũ; hệ thống tạo list và các việc.
- **Áp mẫu vào một dòng/deal** (nút trong mục Việc của ngăn chi tiết dòng, mục 5.1): tạo các việc mẫu gắn dòng đó, không tạo list mới; người nhận "Leading của deal" lấy theo cột người tham gia của deal (vai trò cột, Module 4). Ví dụ deal Won → áp mẫu "Bàn giao khách sau Won".
- **Nhân bản list** (không kèm việc đã xong, tuỳ chọn kèm việc mở).
- Tự áp mẫu khi deal đổi trạng thái: để Automation (mục 15).
- Áp mẫu chạy một lệnh có `Idempotency-Key`; tối đa 200 việc mỗi lần.

## 3. Việc

### 3.1 Trường · [Lõi] [Khó đảo]

| Trường                  | Ghi chú                                                                                                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tên việc                | Bắt buộc, 1–200 ký tự. Ô gợi ý: "Mở bằng động từ, ví dụ Gửi báo giá"                                                                                                                                           |
| List                    | List (+ nhóm tuỳ chọn). Để trống được khi tạo; **thiếu cả list lẫn dòng gắn thì việc ở Inbox** (mục 2.1). Đổi được sau khi tạo |
| Dòng gắn                | Tuỳ chọn, **một dòng Datahub** mình xem được (thường là deal; chọn bằng ô tìm dòng như cột Liên kết dòng). Ngang hàng với list làm nơi chứa. Dòng bị xoá vào thùng rác thì việc giữ liên kết, hiện "dòng đã xoá"; dòng bị xoá hẳn thì bỏ liên kết, ghi lịch sử |
| Nguồn                   | Hệ thống ghi: tạo tay, nhập nhanh, AI, hoặc module khác (tên module + link về đối tượng gốc)                                                                                                                   |
| Người giao              | Tự điền người tạo; giữ riêng để đối chiếu ai đã giao việc. Người có quyền sửa việc theo mục 4 đổi được                                                                                                         |
| Người nhận              | **Tối đa một người**, trong cùng cây; là người trực tiếp làm. Tự giao cho mình được. Để trống được khi tạo (việc ở Inbox của người tạo); **thiếu người nhận thì việc ở Inbox**                                 |
| Người theo dõi          | 0–20 người trong cây; ai xem được việc cũng tự bấm **Theo dõi** / **Bỏ theo dõi** cho mình                                                                                                                     |
| **Thời hạn (Deadline)** | Gồm ngày và giờ: ô giờ **luôn hiện sẵn nhưng không bắt buộc**, để trống giờ nghĩa là hạn trong cả ngày đó. Do người giao đặt. **Thiếu thời hạn thì việc ở Inbox**                                              |
| **Lịch làm**            | Tuỳ chọn: ngày giờ bắt đầu và kết thúc. Do người nhận đặt (kéo trên lịch hoặc Gantt). **Không đổi Thời hạn**                                                                                                   |
| Ưu tiên                 | `Cao` / `Trung bình` / `Thấp`, hoặc chưa đặt. **Một giá trị trên việc** (Dương chốt 09/12): người giao đặt lúc giao, sau đó người nhận và người giao đều đổi được, ghi lịch sử. Thiếu ưu tiên thì việc ở Inbox của người nhận. Gợi ý cạnh ô: "Có người đang chờ, hoặc hạn trong 2 ngày → Cao" |
| Trạng thái              | Mục 3.4                                                                                                                                                                                                        |
| Tag                     | Mục 9.5                                                                                                                                                                                                        |
| Lặp                     | Quy tắc lặp (mục 3.7), tuỳ chọn                                                                                                                                                                                |
| Cần duyệt               | `Cần duyệt` / `Không cần duyệt` / chưa đặt (theo cấp trên), mục 3.5                                                                                                                                            |
| Người duyệt hiện tại    | Hệ thống ghi khi việc ở `Chờ duyệt`; lượt đầu theo người duyệt mặc định (mục 3.9)                                                                                                                              |
| Giờ dự kiến           | Tuỳ chọn, theo bước 5 phút. Dùng cho Workload (mục 8)                                                                                                                                                          |
| Mô tả, Kết quả          | Hai vùng soạn bằng editor (mục 3.2)                                                                                                                                                                            |
| Đính kèm                | File tải lên hoặc link Google Drive (mục 3.10); tối đa 10 mục ở vùng Mô tả, 10 mục ở vùng Kết quả; tự vào Tài liệu của list (mục 2.5)                                                                          |
| Loại                    | `Việc` hoặc `Họp` (mục 3.12) |
| Việc cha                | Tuỳ chọn, mục 3.11 |
| Riêng tư                | Hệ thống tính, không ai đặt tay (mục 4.0); hiện biểu tượng khoá |
| Ngày xong, Lý do huỷ    | Hệ thống ghi                                                                                                                                                                                                   |

- Mọi danh sách hiện **tên dòng gắn (deal) hoặc list** cạnh tên việc, nên không cần gõ tên khách vào tiêu đề.
- Mỗi dòng việc (danh sách, bảng, thẻ Kanban, chi tiết) hiện **giờ Focus thực tế / giờ ước lượng**, ví dụ `1h20 / 2h`, tô màu khi thực tế vượt ước lượng, để đối chiếu nhanh. Chưa ước giờ thì chỉ hiện giờ Focus.
- Lịch sử chỉnh sửa: mục 3.8.

### 3.2 Ba vùng trong một việc và editor

Ngăn chi tiết việc tách ba vùng rõ ràng (tab hoặc khối riêng, không trộn), cộng tab **Lịch sử** (mục 3.8):

| Vùng        | Ai viết                                    | Nội dung                                                                                                        |
| ----------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| **Mô tả**   | Người giao (người nhận sửa được checklist) | Việc cần làm, bối cảnh, yêu cầu; editor + file + trường tuỳ chỉnh vùng Mô tả                                    |
| **Kết quả** | Người nhận; người theo dõi cùng cộng tác   | Cái đã làm ra; editor + file + trường tuỳ chỉnh vùng Kết quả. Trường bắt buộc phải đủ mới bấm được **Báo xong** |
| **Comment** | Mọi người xem được việc                    | Trao đổi, hỏi đáp (mục 6)                                                                                       |

Khi duyệt có khung riêng **Phiếu duyệt** (trường vùng Duyệt, mục 3.3), hiện ở mỗi lượt duyệt (mục 3.5).

**Editor kiểu Notion** cho vùng Mô tả và Kết quả (nâng cấp Tiptap đã có trong `apps/web`: starter-kit, link, image, table):

- Soạn **theo khối**; gõ `/` mở menu chèn: đoạn, tiêu đề 1–3, danh sách, danh sách việc có ô tick (**checklist**), toggle gập, trích dẫn, callout, đường kẻ, bảng, khối code có tô màu cú pháp, ảnh, file, link thẻ, nhắc `@người`, nhắc việc `[[`.
- Phím tắt markdown (`#`, `-`, `[]`, `**`, `` ` ``) và dán markdown thì tự thành khối; có tay kéo để đổi chỗ khối; xuất và nhập markdown.
- Bốn dòng gợi ý mờ ở vùng Mô tả khi trống: xong thì có gì; việc từ đâu, ai yêu cầu (link); cần file nào; đã làm tới đâu.
- Chống ghi đè bằng `version` (Module 0); lưu phiên bản nội dung (mục 3.8). Đồng soạn thời gian thực để sau (mục 15).

### 3.3 Custom field theo từng list · [Lõi] [Khó đảo]

Mỗi **list** tự định nghĩa bộ trường riêng, chia theo ba vùng:

| Vùng        | Ai điền                    | Khi nào                                                                                     |
| ----------- | -------------------------- | ------------------------------------------------------------------------------------------- |
| **Mô tả**   | Người giao                 | Lúc giao việc, sửa được sau đó                                                              |
| **Kết quả** | Người nhận, người theo dõi | Trước khi Báo xong; trường bắt buộc chặn Báo xong nếu thiếu                                 |
| **Duyệt**   | Người duyệt hiện tại       | Ở mỗi lượt Duyệt, Duyệt và chuyển tiếp, Trả lại; trường bắt buộc chặn các nút này nếu thiếu |

- **Dùng chung bộ kiểu cột với Datahub và Form** (Khuê chốt 27/11): custom field của Workhub lấy đúng bộ kiểu cột của Module 2 mục 4 (Form cũng đang dùng bộ này), cùng code kiểm tra giá trị, ô nhập, định dạng hiển thị. Thêm kiểu mới ở Module 2 thì Workspace có luôn.
- **Loại trường dùng được:** nhóm Cơ bản (văn bản, văn bản dài, số, tiền, phần trăm, ngày, ngày giờ, checkbox, đánh giá), Lựa chọn (một, nhiều, có màu và thứ tự), Liên hệ (người dùng trong cây, email, điện thoại, URL), File (đính kèm). **Không dùng** nhóm Liên kết dòng, Lookup, Rollup, Công thức, vì các kiểu này cần một bảng Datahub thật phía sau. Mỗi trường có tên, gợi ý, bắt buộc hay không, giá trị mặc định.
- **Ai định nghĩa:** Quản lý list, Manager. Đổi tên, thêm, sắp thứ tự được; **xoá trường chỉ ẩn**, giá trị cũ vẫn giữ. Đổi định nghĩa không sửa các việc đã `Xong`.
- **Dùng được ở đâu:** lọc, nhóm, sắp xếp; hiện thành cột ở dạng xem Bảng; Kanban nhóm theo một trường chọn; Summary (mục 9.7).
- Việc không thuộc list nào (chỉ gắn dòng, hoặc còn ở Inbox) dùng **bộ trường mặc định của cây** (Manager đặt, có thể để trống).
- Giá trị trường vào lịch sử thay đổi (mục 3.8). Phần dùng chung là **kiểu cột và code xử lý**; định nghĩa và giá trị vẫn lưu ở bảng của Workhub (`ws_field_defs`, `ws_field_values`), vì mỗi việc không phải một dòng Datahub.
- Ví dụ list "Demo HRM": vùng Mô tả có "Khách hàng" (chọn một), "Link yêu cầu" (link); vùng Kết quả có "Link bản demo" (link, bắt buộc), "Số giờ thực tế" (số); vùng Duyệt có "Điểm chất lượng" (chọn 1–5, bắt buộc), "Ghi chú duyệt" (văn bản dài).

### 3.4 Trạng thái · [Lõi]

| Trạng thái  | Nghĩa                                       | Ai chuyển tới                                                                                                  |
| ----------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `Cần làm`   | Mới giao                                    | Mặc định khi tạo                                                                                               |
| `Đang làm`  | Người nhận đã bắt tay                       | Người nhận                                                                                                     |
| `Chờ duyệt` | Người nhận báo xong, đang trong chuỗi duyệt | Người nhận bấm **Báo xong** (chỉ khi việc cần duyệt)                                                           |
| `Xong`      | Đã xong                                     | Người duyệt cuối bấm **Duyệt**; hoặc người nhận bấm Báo xong khi việc không cần duyệt (kể cả tự giao cho mình) |
| `Không làm` | Người nhận tự quyết không làm (Won't Do)    | Chỉ với việc tự giao; không cần lý do                                                                          |
| `Huỷ`       | Không làm nữa                               | Người giao, kèm **lý do bắt buộc**                                                                             |

- **Tick là xong:** người nhận chỉ cần tick ô tròn ở dòng việc (hoặc trong chi tiết, menu chuột phải); hệ thống tự chuyển trạng thái tương ứng: việc cần duyệt sang `Chờ duyệt`, việc không cần duyệt sang `Xong`. Tick chính là **Báo xong**, không có nút riêng phải tìm. Thiếu trường bắt buộc ở vùng Kết quả thì tick mở vùng Kết quả để điền, chưa đổi trạng thái; việc onboard có form thì tick mở form (mục 5). Bỏ tick việc `Xong` là mở lại, theo quyền mở lại ở dưới; không có quyền thì ô tick mờ, kèm lý do.
- `Đang làm` tự bật khi người nhận bắt đầu Focus trên việc, hoặc bắt đầu viết vùng Kết quả; vẫn chọn tay được.
- Ở `Chờ duyệt`, người duyệt hiện tại có bốn hành động: **Duyệt**, **Chuyển tiếp**, **Duyệt và chuyển tiếp**, **Trả lại** (mục 3.5).
- Việc công không xoá cứng: tạo nhầm thì Huỷ với lý do "Tạo nhầm"; danh sách mặc định ẩn việc Huỷ và Không làm. **Việc riêng tư xoá được** (vào thùng rác 7 ngày như Module 2). (Opus 09/12)
- Việc có việc con đang mở: tick việc cha thì hỏi "Còn N việc con mở: xong hết / giữ lại" (mục 3.11).
- Việc onboard có cờ **chỉ người thật tick** (mục 5.2): mọi đường AI bị từ chối khi đổi trạng thái.
- Mở lại việc `Xong` / `Huỷ` / `Không làm`: người giao (việc `Không làm`: người nhận), về `Đang làm`.

### 3.5 Phê duyệt kết quả · [Lõi]

**Việc nào cần duyệt.** Người giao chọn ở **ba cấp**: **từng việc**, **một nhóm công việc trong list**, hoặc **cả list**. Chỉ có **hai giá trị đặt riêng**: `Cần duyệt` và `Không cần duyệt`. Không có giá trị thứ ba: **mặc định (chưa đặt gì) là lấy theo cấp trên**, và giá trị đặt ở cấp nào thì đè lên mặc định đó cho cấp ấy.

**Cách tính:** việc chưa đặt thì lấy theo nhóm chứa nó; nhóm chưa đặt thì lấy theo list; list luôn có giá trị (người tạo chọn, mặc định `Cần duyệt`). Ví dụ: list "Demo HRM" đặt `Cần duyệt`; nhóm "Việc nhanh" trong list đặt `Không cần duyệt`.

| Việc                      | Đặt riêng   | Kết quả                         |
| ------------------------- | ----------- | ------------------------------- |
| A, nằm trong "Việc nhanh" | chưa đặt    | **Không cần duyệt** (theo nhóm) |
| B, nằm trong "Việc nhanh" | `Cần duyệt` | **Cần duyệt** (đè lên nhóm)     |
| C, nằm ngoài nhóm         | chưa đặt    | **Cần duyệt** (theo list)       |

- Muốn quay về mặc định thì bấm **Bỏ đặt** (xoá giá trị riêng).
- Việc không cần duyệt: người nhận Báo xong là `Xong` luôn (không qua `Chờ duyệt`, không có Phiếu duyệt). Việc tự giao cho mình luôn không cần duyệt. Việc chưa có list lấy cài đặt riêng của việc; chưa đặt thì mặc định `Cần duyệt` nếu người giao khác người nhận.
- Chỉ người giao (hoặc người có quyền sửa việc theo mục 4) đổi cài đặt duyệt; người nhận không tự bỏ duyệt. Đổi cài đặt **không** đổi trạng thái các việc đang `Chờ duyệt`.
- **Người nhận không tự bỏ duyệt bằng đường vòng** (18/12/2026): việc do người khác giao mà người nhận xếp vào list hoặc nhóm "Không cần duyệt" thì việc vẫn cần duyệt (giữ kết quả trước khi xếp). Người nhận không đổi cài đặt duyệt, không đổi người duyệt của việc đó, kể cả khi là Quản lý list, Leader hay Manager.
- Giao diện hiện kết quả cuối cùng kèm tên người duyệt: "Cần duyệt · Hà Tăng duyệt" (Dương đổi 18/12/2026, thay cho ghi nguồn "theo list…", "đặt riêng cho việc").

**Chuỗi duyệt.** Khi người nhận bấm Báo xong ở việc cần duyệt, việc sang `Chờ duyệt` và **người duyệt hiện tại là người duyệt lượt đầu** (người duyệt mặc định của nhóm, của list, hoặc người giao; mục 3.9). Người duyệt hiện tại có bốn hành động:

| Hành động                | Hiệu lực                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Duyệt**                | Chấp nhận kết quả, kết thúc chuỗi, việc sang `Xong`                                                                                                          |
| **Chuyển tiếp**          | Chuyển quyền duyệt sang người khác (chọn người trong cây, kèm ghi chú). Mình **không** ghi là đã duyệt; việc vẫn `Chờ duyệt`                                 |
| **Duyệt và chuyển tiếp** | Mình duyệt (ghi "đã duyệt" kèm Phiếu duyệt) rồi chuyển cho người kế tiếp duyệt. Việc vẫn `Chờ duyệt` cho tới khi người cuối bấm **Duyệt**                    |
| **Trả lại**              | Việc về `Đang làm`, kèm bình luận bắt buộc và Phiếu duyệt; chuỗi hiện tại đóng (vẫn lưu lịch sử), lần Báo xong sau bắt đầu chuỗi mới từ người duyệt lượt đầu |

- Phiếu duyệt (trường vùng Duyệt, mục 3.3) điền ở **Duyệt**, **Duyệt và chuyển tiếp**, **Trả lại**; Chuyển tiếp thuần chỉ cần ghi chú.
- Người được chuyển tiếp tự thành **người theo dõi** của việc (thấy việc, thấy Kết quả). Không chuyển tiếp cho chính người nhận việc. Chuỗi tối đa 10 lượt.
- Người nhận thấy toàn bộ chuỗi: ai đã duyệt, ai đang giữ, ghi chú từng lượt.
- Người giao và người có quyền sửa việc theo mục 4 đổi được người duyệt hiện tại (khi người đó vắng); thao tác này ghi vào lịch sử, **không** tính là đã duyệt.
- Việc "Chờ tôi duyệt" của một người là việc mà người đó đang là người duyệt hiện tại.

### 3.6 Xin dời hạn · [Khó đảo]

- Người nhận không tự đổi thời hạn. Bấm **Xin dời hạn**: chọn ngày mới, ghi lý do → người giao nhận thông báo, bấm Đồng ý (đổi thời hạn) hoặc Không đồng ý (kèm bình luận).
- Người giao đổi thời hạn trực tiếp được; người nhận nhận thông báo.
- Mỗi việc đếm **số lần dời hạn**, hiện ở chi tiết và trang Nhân viên của tôi.
- **Kéo thả không né luật này:** kéo việc sang ngày muộn hơn thời hạn trong danh sách, lịch hay Gantt thì mở hộp Xin dời hạn điền sẵn ngày mới; kéo sớm hơn thời hạn chỉ đặt **Lịch làm** (mục 9.4).

### 3.7 Việc lặp

Hỗ trợ nhiều tuỳ chọn như TickTick (đối chiếu cú pháp với TickTick ở mục 9.3):

- **Chu kỳ:** theo ngày, tuần, tháng, năm, mỗi N đơn vị; tuần chọn nhiều thứ (ví dụ thứ Hai và thứ Tư); tháng chọn ngày số (ngày 5), "thứ X thứ N" (thứ Hai đầu tiên) hoặc "ngày cuối tháng"; "mỗi ngày làm việc" (theo ngày làm việc và ngày nghỉ của cây, mục 8.1).
- **Điều kiện kết thúc:** không bao giờ, đến ngày, sau N lần.
- **Tính từ đâu:** từ **thời hạn** (cố định, việc trễ vẫn đúng lịch) hoặc từ **ngày hoàn thành** (làm xong rồi mới đếm khoảng cách).
- Bỏ qua một lần; xem lịch sử các lần.
- **Mỗi lần là một việc riêng** chung một quy tắc. Việc kế tiếp sinh khi việc hiện tại `Xong` hoặc `Không làm`; việc `Huỷ` thì hỏi người huỷ có tiếp tục chuỗi không. Sửa được "chỉ lần này" hoặc "từ lần này trở đi".
- Mỗi lần giữ nguyên Mô tả, giá trị trường vùng Mô tả, tag, ước giờ; vùng Kết quả và Duyệt để trống.
- Sinh việc có `Idempotency-Key` theo (quy tắc, lần thứ N) để chạy hai lần không sinh trùng. Sinh **ngay khi** việc hiện tại `Xong` / `Không làm` (cùng giao dịch); thêm một job hằng ngày của engine chạy lịch (Module 6) làm lưới an toàn cho chuỗi bị sót (Opus 09/12).
- Người nhận không tự sửa quy tắc lặp của việc người khác giao; người giao hoặc Quản lý list sửa được.

### 3.8 Lịch sử chỉnh sửa · [Lõi]

Tab **Lịch sử** trong ngăn chi tiết việc ghi lại **mọi chỉnh sửa**, từ cũ đến mới:

- **Trường:** ai, lúc nào, trường nào, giá trị cũ → mới, qua kênh nào (giao diện, AI tên kết nối, API). Gồm mọi trường ở mục 3.1, custom field, đính kèm, việc con.
- **Nội dung Mô tả, Kết quả, Ghi chú list có phiên bản:** mỗi lần lưu tạo một phiên bản (các lần sửa liên tiếp trong 5 phút của cùng người gộp thành một). Xem **so sánh** hai phiên bản, **khôi phục** một phiên bản cũ (tạo phiên bản mới).
- **Chuỗi duyệt:** từng lượt (người, hành động, ghi chú, Phiếu duyệt).
- **Bình luận:** đã sửa hiện "đã sửa lúc …" và xem được bản cũ; đã xoá hiện "Đã xoá" kèm người xoá, lúc nào.
- Lọc theo người, loại thay đổi, khoảng thời gian. Không ai sửa hay xoá tay được lịch sử.
- **Thời hạn lưu** (Opus 09/12, thay bảng 365/90/180 ngày của bản Khuê): lịch sử thay đổi trường và chuỗi duyệt **giữ vĩnh viễn** như `row_history` (Module 0 mục 9.1; dòng nhỏ, đo 09/12 không đáng kể). Phiên bản nội dung cũ giữ **365 ngày**, luôn giữ bản mới nhất; job đêm của Module 0 dọn. Bản cũ của file theo mục 2.5. Lý do: không xoá dữ liệu khi chưa có vấn đề thật về dung lượng (`kinh-nghiem-quyet-dinh.md` nguyên tắc 5).
- **Audit của Module 0 không chép nội dung editor:** lệnh lưu Mô tả, Kết quả, Ghi chú chỉ ghi tên vùng và số phiên bản vào `audit_log`, không ghi giá trị (tránh phình bảng chỉ-ghi-thêm giữ 730 ngày).
- List có tab **Hoạt động** (mục 9.1): thay đổi ở cấp list, nhóm, đội ngũ, tài liệu và tóm tắt thay đổi lớn của việc trong list.

### 3.9 Người duyệt mặc định của list và nhóm công việc · [Lõi]

Một việc chỉ có ba vai trò người: **người giao**, **người nhận**, **người theo dõi** (Khuê chốt 27/11, bỏ mô hình RACI vì quá phức tạp). Để chỉ định trước ai duyệt, list và nhóm công việc có thêm ô **Người duyệt mặc định** (tuỳ chọn).

- **Có cần duyệt không:** theo cài đặt duyệt ba cấp (mục 3.5).
- **Ai duyệt lượt đầu:** người duyệt mặc định của **nhóm công việc** chứa việc → nếu trống thì của **list** → nếu trống thì **người giao**. Cùng một thứ tự với cài đặt duyệt, nên không có hai luật chồng nhau.
- **Cần nhiều người duyệt:** người duyệt dùng Chuyển tiếp hoặc Duyệt và chuyển tiếp (mục 3.5).
- **Chuỗi duyệt cấu hình sẵn (Dương chốt 16/12/2026, v1.2):** list đặt thêm tối đa 4 **người duyệt tiếp theo** sau người duyệt mặc định (cả chuỗi tối đa 5 người, chỉ ở cấp list; muốn có chuỗi phải có người duyệt mặc định, bỏ người duyệt mặc định thì bỏ cả chuỗi). Nhóm có người duyệt mặc định riêng chỉ thay **người đầu**; người sau vẫn theo list. Chuỗi được **chốt vào việc lúc Báo xong**: đổi chuỗi giữa chừng chỉ áp cho lần Báo xong sau. Người đang duyệt bấm **Duyệt** mà chuỗi còn người thì việc tự sang người kế (ghi bước Duyệt và chuyển tiếp), người cuối Duyệt thì Xong. Bỏ qua người nhận, người không còn dùng Workhub, người đã duyệt ở vòng này. Chuyển tiếp tay giữ nguyên phần còn lại của chuỗi; Trả lại xoá phần còn lại, lần Báo xong sau chạy lại từ người đầu. Đủ 10 lượt (trần của chuỗi) thì Duyệt là Xong. Chi tiết việc hiện "Tiếp theo: …".
- Người duyệt mặc định chỉ quyết **ai duyệt**. Thời hạn, ưu tiên, Xin dời hạn vẫn thuộc người giao.

| Ví dụ: Khuê giao việc cho Linh; list "Demo HRM" có người duyệt mặc định là Hà, nhóm "Kỹ thuật" có người duyệt mặc định là Dương | Người duyệt lượt đầu |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Việc nằm trong nhóm "Kỹ thuật"                                                                                                  | Dương (theo nhóm)    |
| Việc ở "Không có nhóm"                                                                                                          | Hà (theo list)       |
| Việc ở một list không đặt người duyệt mặc định                                                                                  | Khuê (người giao)    |

- Đổi người duyệt mặc định của list hay nhóm: áp cho lần Báo xong sau; việc đang `Chờ duyệt` giữ người duyệt hiện tại.
- Chi tiết việc hiện người duyệt lượt đầu kèm nguồn ("theo nhóm Kỹ thuật") để người nhận biết trước ai sẽ duyệt.

### 3.10 Đính kèm file và link Google Drive · [Khó đảo]

- Nút **Đính kèm** có hai lựa chọn: **Tải file lên** (Module 0) và **Chọn từ Google Drive**.
- **Chọn từ Google Drive** mở hộp chọn file của Google (Google Picker) ngay trong SoE Hub: tìm theo tên, duyệt thư mục, "Gần đây", "Được chia sẻ với tôi", chọn nhiều file một lần. Chọn xong là đính luôn, hiện **tên file + icon loại file** (Docs, Sheets, Slides, PDF…) và link mở file.
- **Dán link Drive** (vào ô đính kèm hoặc vào editor): hệ thống tự đổi link thành **tên file có gắn link** (giống thẻ link trong Google Docs). Chưa lấy được tên (chưa nối Google, hoặc không có quyền xem file) thì hiện link thường, không báo lỗi.
- Cần **Nối tài khoản Google** trong cài đặt cá nhân (gộp với nối Google Calendar ở mục 8.2: một lần nối, chọn bật lịch, Drive hoặc cả hai). Hộp chọn file chỉ cần quyền với **file người dùng chọn** (`drive.file`). Đổi link dán vào thành tên file cần quyền đọc thông tin file rộng hơn (ví dụ `drive.metadata.readonly`), có thể bị Google xếp vào nhóm quyền phải thẩm định; Dương kiểm lại phân loại quyền và chọn cách làm (mục 18).
- Link Drive vào Tài liệu của list như file (mục 2.5) nhưng **không có phiên bản trong SoE Hub** (Drive tự giữ phiên bản) và chỉ tìm theo tên, ghi chú; ai mở được file là do quyền chia sẻ của Drive.
- Link Drive không tính vào hạn mức dung lượng (Module 0).

### 3.11 Việc con (Dương chốt 09/12)

- **Một cấp**: việc con không có việc con. Tối đa 50 việc con mỗi việc.
- Việc con có **người nhận, thời hạn, ưu tiên, trạng thái, Mô tả, Kết quả, bình luận riêng**; nơi chứa, tag chung, deal **theo việc cha** (đổi ở việc cha thì việc con đổi theo).
- Hạn việc con không được sau hạn việc cha: đặt quá thì hỏi "Dời hạn việc cha?" (người giao việc cha) hoặc chặn. Cài đặt duyệt của việc con lấy theo việc cha khi chưa đặt.
- **Một dòng checklist đổi thành việc con được** (menu của dòng checklist); việc con xong thì dòng checklist không tự tick (hai thứ độc lập sau khi đổi).
- Việc cha hiện tiến độ "2/5 việc con"; Báo xong việc cha khi còn việc con mở thì hỏi: xong hết, hay giữ việc con mở.
- **Quyền:** ai thấy việc cha thì thấy danh sách việc con (tên, người nhận, trạng thái); người nhận việc con thấy việc cha (tên, Mô tả). Việc con của việc riêng tư chỉ giao cho chính chủ.
- Dạng xem: Danh sách và Bảng hiện việc con lồng dưới việc cha (gập được); Lịch, Gantt, Kanban hiện việc con như việc thường kèm tên việc cha; Việc của tôi hiện việc con mình nhận.

### 3.12 Loại việc Họp (Dương chốt 09/12)

- Việc có **Loại = Họp** có **giờ bắt đầu** (bắt buộc) và **giờ kết thúc** (tuỳ chọn; trống thì tính theo giờ mặc định của Họp ở mục 8.1: 2 giờ, catchup 30 phút); hai giờ này chính là Lịch làm, **người tham gia nội bộ** (người theo dõi), **khách / địa điểm / link họp** (văn bản), thường **gắn deal**.
- Thời hạn của Họp = giờ kết thúc (hoặc giờ bắt đầu cộng giờ mặc định); không xét ưu tiên ở Inbox; không cần duyệt. Tick là "Đã họp"; vùng Kết quả là **biên bản họp** (AI ghi biên bản vào đây, mục 10).
- Lịch hiện Họp như khối giờ; Workload trừ giờ Họp vào sức chứa như họp Google (mục 8). Họp Google trên lịch có nút **"Gắn vào deal"**: tạo một việc Họp chép giờ và tên, gắn deal đã chọn (đợt 3, mục 8.2).
- Đếm được qua engine chỉ số (mục 5.5): số buổi họp khách mỗi ngày, giờ họp theo deal (báo cáo Key 1).
- Nhắc trước giờ bắt đầu 15 phút cho người nhận và người tham gia (tắt được ở cài đặt cá nhân).

## 4. Quyền · [Lõi] [Khó đảo]

**Giao thoải mái** (Khuê 23/11): mọi người trong cây giao việc cho nhau, không cần là cấp trên. Không giao sang cây khác.

### 4.0 Việc riêng tư (Dương chốt 09/12)

Một việc là **riêng tư** khi đủ cả ba:

1. Người giao và người nhận là **cùng một người** (tự giao cho mình), và không có người theo dõi;
2. **chưa có list**, hoặc nằm trong **list cá nhân** của chính người đó;
3. **không gắn dòng của datahub "Quản lý Deal"** (deal, đợt thanh toán, sổ com…). Gắn dòng datahub riêng của mình thì vẫn riêng tư.

Thiếu một điều thì là **việc công**. Hệ thống tự tính lại mỗi lần đổi người, list, dòng gắn, người theo dõi; việc chuyển từ riêng tư sang công thì hiện xác nhận "Việc này sẽ thành việc công". Việc riêng tư:

- Chỉ chủ thấy, ở mọi chỗ: dạng xem, tìm kiếm, Ctrl+K, AI của người khác, thông báo, xuất file. **Leader, Manager, Admin không thấy**, như datahub riêng (Module 1 mục 4.2).
- Workload của Leader, Manager chỉ thấy **tổng giờ "Việc riêng"** mỗi ngày, không thấy tên (mục 8.1).
- **Không đếm vào engine chỉ số** (mục 5.5), để số của một người ra giống nhau dù ai xem (`kinh-nghiem-quyet-dinh.md` nguyên tắc 10). Chủ việc xem số việc riêng của mình ở Summary (mục 9.7).
- Không chuyển giao khi người rời cây (mục 11).

**Thứ tự áp quyền** (ghi một lần, mọi chỗ khác theo đây):

1. **Ranh giới cây:** không ai thấy dữ liệu của cây khác.
2. **Việc riêng tư:** chỉ chủ (mục 4.0).
3. **Vai trò trên chính việc** (người giao, người nhận, người theo dõi, người duyệt hiện tại) luôn giữ quyền của vai trò đó; ma trận list không lấy đi.
4. **Ma trận phân quyền của list** (mục 4.1) quyết quyền của từng vai trò đội ngũ với việc của người khác và các thứ chung của list.
5. **Leader** thấy mọi việc công mà nhân viên mình là người giao hoặc người nhận (trang Nhân viên của tôi, mục 4.2); không mở được list mình không có tên; không sửa việc trong list người khác quản lý (chỉ bình luận). Ma trận list **không ẩn được** việc của nhân viên khỏi Leader của họ.
6. **Manager** thấy và sửa được mọi việc công, mọi list của team trong cây.
7. **Dòng gắn:** ai xem được dòng (Module 1, khoá phân chia của Module 2) thấy việc gắn dòng đó khi mở từ dòng (mục 5.1).

| Việc                                                                             | Ai                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tạo việc, giao việc                                                              | Manager, Leader, User trong cây. Guest, Admin không. Trong một list: Quản lý list và thành viên của list                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Tạo list                                                                         | Manager, Leader, User. Người tạo thành Quản lý list                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Thấy một việc | **Việc riêng tư: chỉ chủ** (mục 4.0). Việc công: người giao, người nhận, người theo dõi, người duyệt hiện tại; với việc trong list: **Quản lý list** luôn thấy, thành viên và người theo dõi list thấy nếu ma trận bật "Thấy việc của người khác" (mặc định bật); **Leader** của người giao hoặc người nhận; **Manager** của cây; người nhận việc con thấy việc cha. **Việc gắn dòng:** thêm người xem được dòng đó, **khi mở từ dòng** (ngăn chi tiết dòng, màn Việc theo deal; mục 5.1) |
| Thấy một list | List của team: đội ngũ list; Manager của cây. Leader không có tên trong đội ngũ thì **không** mở được list, chỉ thấy việc của nhân viên mình trong list đó (thấy tên list). List cá nhân: **chỉ chủ** |
| Sửa mọi trường của việc                                                          | Người giao; Quản lý list (việc trong list); Manager (cả cây). **Leader** chỉ sửa việc chưa có list hoặc việc trong list mình là Quản lý list; việc trong list người khác quản lý thì Leader **chỉ bình luận**                                                                                                                                                                                                                                                                                                                                        |
| Người nhận sửa                                                                   | Trạng thái (tick là xong, mục 3.4), checklist, Lịch làm, vùng Kết quả (nội dung, file, trường), giờ ước lượng, **ưu tiên**, việc con, tag riêng, thứ tự riêng; Xin dời hạn; thêm người theo dõi; **các trường người giao còn để trống** (list, dòng gắn, thời hạn) khi phân loại Inbox, đã có giá trị thì chỉ người giao đổi; việc tự giao: mọi trường                                                                                                                                                                                   |
| Người nhận **không** sửa                                                         | Thời hạn, người giao, người nhận, cài đặt duyệt, quy tắc lặp, vùng Mô tả (trừ tick checklist)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Người theo dõi                                                                   | Xem việc, bình luận, tự bỏ theo dõi; **cộng tác sửa vùng Kết quả** (nội dung, file, trường vùng Kết quả) cùng người nhận. Không sửa các trường khác, không Báo xong                                                                                                                                                                                                                                                                                                                                                            |
| Duyệt, Chuyển tiếp, Duyệt và chuyển tiếp, Trả lại                                | Người duyệt hiện tại. Đổi người duyệt hiện tại (khi người đó vắng): người giao; Quản lý list với việc trong list; Manager; Leader chỉ với việc chưa thuộc list nào hoặc thuộc list mình là Quản lý list                                                                                                                                                                                                                                                                                                                                              |
| Sửa list, đội ngũ, người duyệt mặc định, **ma trận phân quyền**, trạng thái list | Quản lý list; Manager của cây                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Sửa nhóm công việc                                                               | Quản lý list, Manager; thêm vai trò được bật ở ma trận                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Ghim list                                                                        | Mỗi người cho chính mình                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Tên và tiêu chí thêm của Inbox                                                   | Chủ Inbox, không ai khác thấy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Tài liệu của list                                                                | Xem: theo quyền riêng của tài liệu nếu có (ghi đè quyền list, mục 2.5), không có thì theo list; tải lên: theo ma trận; tải phiên bản mới, sửa thông tin: người được chỉnh sửa tài liệu đó; đặt quyền riêng, chặn tải về, xoá: người tải, Quản lý list                                                                                                                                                                                                                                                                                                |
| Định nghĩa custom field của list                                                 | Quản lý list, Manager; bộ mặc định của cây: Manager                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Đặt cài đặt duyệt (việc, nhóm, list)                                             | Người giao, người có quyền sửa việc; cấp nhóm và list: Quản lý list, Manager                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Thư mục chung                                                                    | Manager, Leader tạo, đổi tên, sắp xếp; chủ list chọn thư mục cho list của mình                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Tag chung (tạo, đổi tên, đổi màu, đổi cha)                                       | Manager, Leader, Quản lý list; mọi người dùng được. Gắn, gỡ tag chung lên việc: người giao, người nhận, Quản lý list                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Thư mục riêng, tag riêng, view đã lưu, bộ lọc, Focus, Sticky                     | Chủ sở hữu, không ai khác thấy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Bình luận                                                                        | Ai thấy công việc thì bình luận được (list, dòng Datahub: ai thấy thì bình luận được)                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Admin | **Không** xem, không tạo, không sửa (Dương chốt 09/12; Admin không có nghiệp vụ, Module 11) |

- **Quản lý list, Leader là người nhận việc do người khác giao** (Dương chốt 18/12/2026, đổi dòng "Sửa mọi trường của việc"): chỉ có quyền của **người nhận** trên việc đó, không sửa thời hạn, mô tả, người giao, người nhận, cài đặt duyệt; muốn dời hạn thì Xin dời hạn. Lý do: người nhận xếp việc vào list mình tạo là thành Quản lý list và tự sửa được hết. Manager của cây giữ quyền sửa như cũ (trừ cài đặt duyệt và người duyệt, mục 3.5).
- Kiểm quyền ở server (`access` của từng thao tác), mọi kênh như nhau (kể cả kéo thả, menu chuột phải, AI: server từ chối thao tác vượt quyền, giao diện chỉ phản ánh).

### 4.1 Ma trận phân quyền của list · [Lõi] [Khó đảo]

Trong cài đặt mỗi list có tab **Phân quyền**: mỗi dòng là một quyền, mỗi cột là một vai trò trong đội ngũ; Quản lý list tick chọn. Giá trị mặc định như bảng dưới. Tạo, giao, sửa, huỷ việc và bình luận không nằm trong ma trận mà theo luật ở bảng trên.

| Quyền                                   | Quản lý list | Thành viên của list | Người theo dõi list | Khi bỏ tick                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------- | ------------ | ------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Thấy việc của người khác trong list** | ✓ (khoá)     | ✓                   | ✓                   | Người thuộc vai trò đó chỉ thấy việc mình là người giao, người nhận, người theo dõi hoặc người duyệt hiện tại. Tài liệu đến từ việc mình không thấy cũng bị ẩn; tab Hoạt động, Ctrl+K, tìm kiếm, `tasks_list` của AI chỉ trả việc thấy được. Tiến độ % vẫn đếm mọi việc vì chỉ là con số. Người xem được dòng gắn vẫn thấy việc khi mở từ dòng đó (mục 5.1) |
| Thêm, sửa, xoá nhóm công việc           | ✓ (khoá)     |                     |                     |                                                                                                                                                                                                                                                                                                                                               |
| Sửa Mục tiêu, Ghi chú của list          | ✓ (khoá)     | ✓                   |                     |                                                                                                                                                                                                                                                                                                                                               |
| Xem Tài liệu                            | ✓ (khoá)     | ✓                   | ✓                   | Không thấy tab Tài liệu (quyền riêng của từng tài liệu vẫn ghi đè, mục 2.5)                                                                                                                                                                                                                                                                   |
| Tải tài liệu lên                        | ✓ (khoá)     | ✓                   |                     |                                                                                                                                                                                                                                                                                                                                               |

- Cột Quản lý list luôn đủ quyền và khoá, để không ai tự khoá mình khỏi list.
- Đổi ma trận ghi vào tab Hoạt động; đặt ở cấp list, không đặt riêng theo nhóm công việc (bản đầu).

### 4.2 Trang Nhân viên của tôi (Leader, Manager) · [Khó đảo]

Leader thấy **việc** của nhân viên mình, không thấy cả list.

- **Nhân viên của tôi** là người dưới Leader trong cây tổ chức (Module 1); Manager thấy mọi người trong cây.
- **Tab Việc:** mọi **việc công** mà nhân viên là người giao hoặc người nhận, gom theo người; lọc theo list, deal, trạng thái, thời hạn, quá hạn, chờ duyệt, số lần dời hạn. Mở được chi tiết việc; thấy tên list nhưng **không mở được list** nếu mình không có tên trong đội ngũ. Không thấy việc riêng tư.
- **Tab Workload:** giờ đã xếp so với sức chứa trong 14 ngày (mục 8.1), có dòng "Việc riêng: X giờ" không kèm tên.
- **Tab Onboarding** cho nhân sự đang onboard: mở trang theo dõi của Module 9 (mục 5.2).
- Trên việc trong list người khác quản lý, Leader **chỉ bình luận**, không sửa, không duyệt (trừ khi chính Leader là người giao hoặc người duyệt hiện tại).
- Người rời cây: việc họ nhận vẫn giữ tên họ; Leader, Manager thấy ở mục "Việc của người đã rời" để giao lại.

## 5. Nối với module khác · [Lõi] [Khó đảo]

**Một việc chỉ có một bản, nằm ở Workhub.** Module khác tạo việc qua `workspace.task.create` (mục 5.6) và **chỉ hiển thị lại** (tên, người nhận, thời hạn, trạng thái); không lưu bản sao, không giữ trạng thái riêng. Tick ở giao diện module nào cũng là thao tác Báo xong của Workhub.

### 5.1 Datahub và Quản lý Deal

- **Mục Việc trong ngăn chi tiết dòng** (RowPanel của mọi bảng Datahub, kể cả Deals, Đợt thanh toán): danh sách việc gắn dòng (việc mở trước, việc xong gập lại), nút **Giao việc**, **Thêm Họp**, **Áp mẫu** (mục 2.7). Việc tạo từ đây đã có nơi chứa; thiếu ưu tiên, thời hạn hoặc người nhận thì vẫn vào Inbox người nhận.
- **Quyền:** ai xem được dòng thì thấy mọi việc công gắn dòng đó ở mục Việc và màn Việc theo deal. Server kiểm quyền xem dòng **một lần**, rồi đọc việc theo `row_id` (rẻ; đo 09/12, mục 12.2). Ở tìm kiếm, Ctrl+K và dạng xem chung, người chỉ xem được dòng mà không có vai trò trên việc thì **không** thấy việc đó (Dương chốt 09/12).
- **Màn Việc theo deal** (thanh danh mục): chọn một hay nhiều deal mình xem được, hoặc một view Deals đã lưu (ví dụ "Đang mở"); thấy mọi việc gắn các deal đó với đủ dạng xem; lọc theo người, trạng thái, list, loại. Tối đa 500 deal mỗi lần.
- **Cột Việc tiếp theo và Hạn việc tiếp theo** (Dương chốt 09/12): hai **kiểu cột hệ thống** mới của Module 2, dùng được ở mọi bảng, chỉ đọc. Giá trị là việc mở gắn dòng (`Cần làm`, `Đang làm`, `Chờ duyệt`, kể cả Họp chưa diễn ra) có thời hạn sớm nhất; cùng hạn thì ưu tiên cao hơn, rồi tạo sớm hơn; không có thì trống. Worker cập nhật qua outbox khi việc gắn dòng đổi (tạo, đổi tên, hạn, trạng thái, gỡ gắn), ghi lịch sử dòng với tác nhân hệ thống. Lọc, sắp xếp, view, dashboard, bản tin dùng như cột thường.
  - Template Deals mặc định có sẵn hai cột này, vai trò `viec_tiep_theo`, `han_viec_tiep_theo` (Opus 09/12). Cây đang chạy được bù cột bằng lệnh bù của bước code.
  - Cột này thay cột gõ tay "Việc tiếp theo" (Module 4 mục 7 ghi là cột tuỳ chọn, không có trong template).
  - View hệ thống mới trên Deals: **"Chưa có việc tiếp theo"** (Status mở và Việc tiếp theo trống). Bản tin 08:00 thêm số deal mình Leading đang mở mà chưa có việc tiếp theo.
- **Bình luận** ở ngăn chi tiết dòng (mục 6).
- Việc chỉ gắn dòng (không list): không nhóm, không Tài liệu của list, không người duyệt mặc định; dùng bộ trường mặc định của cây; người duyệt lượt đầu là người giao.

### 5.2 Onboarding là lớp hiển thị (Dương chốt 09/12)

- Lộ trình Module 9 vẫn là **khuôn**: giai đoạn, tuần, việc (tên, lặp, giờ hạn, giờ nhắc, form gắn kèm), checkpoint.
- Gắn lộ trình cho một nhân sự thì hệ thống tạo **một list của team "Onboarding – <tên nhân sự>"**: Quản lý list là leader trực tiếp, nhân sự là Thành viên, người theo dõi lộ trình có vai trò Theo dõi; mỗi tuần một nhóm công việc. (Opus 09/12, thay "đổ vào Inbox nhân sự" của bản Khuê: việc onboard lặp mỗi ngày trong 4 tháng sẽ làm ngập Inbox.)
- Mỗi việc onboard đến ngày thì tạo **một việc Workhub** trong list đó: người giao là leader, người nhận là nhân sự, ưu tiên Trung bình (khuôn đặt khác được), thời hạn và giờ theo khuôn, `Không cần duyệt`, nguồn Onboarding (link về lộ trình), cờ **chỉ người thật tick**. Tạo trước 7 ngày bằng engine chạy lịch, `Idempotency-Key` theo (lộ trình, việc onboard, ngày). Không gửi "Được giao việc" cho việc tạo tự động.
- Sửa lộ trình: việc chưa tạo theo khuôn mới; việc đã tạo, còn `Cần làm` và chưa ai sửa tay thì cập nhật theo khuôn; việc đã sửa tay thì giữ.
- Tick ở Workhub hay ở trang Onboarding là **cùng một Báo xong**. Việc có form gắn kèm: tick mở form (Module 7), nộp xong mới `Xong`.
- **Cờ chỉ người thật tick:** mọi đường AI (MCP, `soe_call`, token) bị từ chối khi đổi trạng thái việc có cờ, giữ đúng luật cấm cứng của Module 9 mục 10 và `quy-dinh-chung.md`. Cờ là thuộc tính chung của việc; module khác dùng được.
- Nhắc theo **giờ nhắc riêng của khuôn**, thay nhắc hạn mặc định (không nhắc hai lần); quá hạn báo nhân sự và leader như Module 9 mục 4.
- **Module 9 phải sửa:** trang Hôm nay, Theo dõi onboarding, tiến độ, checkpoint đếm theo tick đọc từ việc Workhub; bỏ phần tự lưu hoàn thành và job nhắc riêng. Checkpoint đếm theo bảng form (Q&A, bài test, báo cáo ngày) không đổi. Dữ liệu onboard hiện có là dữ liệu test: chạy lại seed, không chuyển dữ liệu.
- Lộ trình kết thúc hoặc dừng (`onboarding.plan.ended`): việc onboard còn mở báo leader để huỷ hết hay giữ; list chuyển `Xong`.

### 5.3 Form (Module 7)

Chủ form bật **"Mỗi phiếu gửi tạo một việc"** cho từng form (mặc định tắt): chọn người nhận mặc định, list (tuỳ chọn), mẫu tên việc lấy từ ô của phiếu (ví dụ "Phiếu mới: {Tên khách}"). Việc **gắn dòng phản hồi** (mục 5.1), nên dòng phản hồi hiện lại trạng thái việc. Mỗi form tối đa 50 việc mỗi ngày (chủ form đổi được); vượt thì gom thành một việc "N phiếu mới".

### 5.4 Nhắc hẹn (Module 6)

Nhắc hẹn gắn được vào một việc (`object_type = task`). Khi tạo nhắc hẹn chọn được "Tạo thành việc": tạo việc tự giao (riêng tư nếu đủ điều kiện mục 4.0).

### 5.5 Engine chỉ số và dashboard (Dương chốt 09/12)

- Bảng việc là một **nguồn hệ thống** của engine chỉ số Module 3: dashboard, biểu đồ, checkpoint Onboarding chọn được như một bảng. Cột: loại, trạng thái, người giao, người nhận, list, dòng gắn (deal), tag chung, ưu tiên, thời hạn, ngày tạo, ngày xong, quá hạn, số lần dời hạn, giờ ước lượng, giờ Focus, giờ bắt đầu và kết thúc (Họp).
- **Chỉ đếm việc công.** Phạm vi theo quyền xem việc của người xem: người dùng thấy việc mình có vai trò; Leader thấy việc của team; Manager thấy cả cây. Số của một người ra giống nhau với mọi người xem được người đó.
- Ví dụ: việc quá hạn theo người; số buổi họp khách mỗi ngày; giờ họp theo deal (báo cáo Key 1); checkpoint "đã tick việc Báo cáo ngày ≥ 20 lần".
- Cách nối vào engine (view SQL hệ thống, bảng ảo hay kiểu nguồn mới): chốt ở bước code. Hiện `mt_sources` gắn với một datahub, nên Opus tra engine và đưa phương án trước khi giao (chạm phần dùng chung).
- Dashboard Manager mẫu (seed) thêm hai biểu đồ: việc quá hạn theo người, họp khách theo ngày.

### 5.6 Hàm tạo việc dùng chung `workspace.task.create`

Đi qua registry. Module nguồn truyền tên và tuỳ chọn: người nhận, người giao, list, nhóm, ưu tiên, thời hạn, dòng gắn, loại, việc cha, cờ chỉ người thật tick, nguồn (module + link về đối tượng gốc); kèm `Idempotency-Key`. Thiếu thông tin thì việc vào Inbox (mục 2.1). Dùng cho Deal, Onboarding, Form, nhắc hẹn, AI, áp mẫu.

## 6. Bình luận (phần chung, kéo từ `update_v1.2.md` vào Stage 10) · [Lõi] [Khó đảo]

Một engine cho mọi đối tượng: **việc**, **list**, **dòng Datahub** (kể cả Deals). Thay mục "Bình luận theo dòng cho Datahub" đang dời ở `update_v1.2.md` (Module 9 mục 5).

- Bảng `comments` (đối tượng, tác giả, nội dung có định dạng đơn giản, đính kèm tối đa 5 file, cha, ngày sửa, `anchor`, `resolved`). Quyền xem = quyền xem đối tượng, kiểm lúc đọc (dòng Datahub theo khoá phân chia).
- **Hai dạng comment trên việc:**
  - **Trên từng dòng, khối:** chọn đoạn chữ hoặc khối trong vùng Mô tả hoặc Kết quả rồi bấm comment; đoạn chữ được tô, comment hiện ở lề phải; đánh dấu **đã giải quyết** được. `anchor` ghi vùng, id khối và khoảng chữ. Khi nội dung khối bị sửa hoặc xoá, comment giữ lại và hiện "đoạn gốc đã đổi".
  - **Trên cả công việc:** luồng bình luận ở vùng Comment (`anchor` rỗng).
- **Trả lời** trong luồng, tối đa **hai cấp** (bình luận gốc và trả lời), cho cả hai dạng.
- **Nhắc tên** `@`: chỉ gợi ý người xem được đối tượng; nhắc người không xem được thì báo lỗi ngay ở ô nhập.
- Sửa, xoá bình luận của mình (xoá mềm, hiện "Đã xoá"; bản cũ vào lịch sử, mục 3.8). Không ai sửa bình luận của người khác.
- Thông báo: người được nhắc tên; người được trả lời; với việc: người giao, người nhận, người theo dõi; với list: Quản lý list; với dòng Datahub: chỉ người được nhắc tên (tránh ồn trên bảng lớn). Không báo cho chính người viết.
- Đi qua registry: có API, có `soe_call`; AI bình luận được ở mức Sửa, ghi rõ "qua <tên kết nối>".
- Việc riêng tư: chỉ chủ bình luận được (không ai khác thấy việc).
- Dòng Datahub bị xoá hẳn khỏi thùng rác thì xoá bình luận của dòng đó (`beforePurge` của `registerTrashTable`, Module 0), vì `comments` không có khoá ngoại tới `dh_rows`. Deal không bao giờ bị xoá hẳn nên bình luận deal luôn còn. (Opus 09/12)
- Ngăn chi tiết dòng của mọi bảng có tab **Bình luận**; số bình luận hiện ở đầu ngăn.

## 7. Thông báo và nhắc

Loại thông báo (`defineNotification`, Module 6 mục 3.1):

| Loại                                                                                         | Người nhận              | Bắt buộc   |
| -------------------------------------------------------------------------------------------- | ----------------------- | ---------- |
| Được giao việc (lúc người nhận được đặt, kể cả việc đang ở Inbox, kể cả việc con); được đổi thành người nhận. Việc tạo tự động (Onboarding, lặp, áp mẫu) không báo từng việc: áp mẫu gom thành "N việc mới từ mẫu X" | Người nhận | ✓ |
| Việc chuyển `Chờ duyệt`; được chuyển tiếp để duyệt                                           | Người duyệt hiện tại    | ✓          |
| Việc `Xong`, bị Trả lại, bị Huỷ, đổi thời hạn                                                | Người theo dõi          |            |
| Việc được Duyệt / Duyệt và chuyển tiếp / bị Trả lại / bị Huỷ                                 | Người nhận              | ✓          |
| Xin dời hạn; được đồng ý / không đồng ý                                                      | Người giao; người nhận  | ✓          |
| Thời hạn bị người giao đổi                                                                   | Người nhận              |            |
| Bình luận mới, được nhắc tên, được trả lời                                                   | Theo mục 6              | Nhắc tên ✓ |
| Được thêm vào đội ngũ list                                                                   | Người đó                |            |
| Tài liệu mới hoặc phiên bản mới trong list                                                   | Đội ngũ (gom theo ngày) |            |
| Nhóm trễ; list nguội hoặc thiếu việc tiếp theo (gom một lần mỗi tuần)                        | Quản lý list            |            |
| Ngày sắp quá tải trong 7 ngày tới (mục 8)                                                    | Chính người đó          |            |

**Nhắc hạn việc** dùng engine chạy lịch, chống gửi trùng và chạy bù của Module 6 (mục 0, 6.5), nguồn là bảng việc (không phải bảng Datahub). Quy tắc cố định, Manager sửa ngưỡng cho cây:

| Ngưỡng                                                    | Người nhận              |
| --------------------------------------------------------- | ----------------------- |
| Trước 1 ngày, đúng ngày (08:30; việc có giờ: trước 1 giờ) | Người nhận              |
| Quá hạn 1 ngày                                            | Người nhận              |
| Quá hạn 3 ngày                                            | Người nhận + người giao |

- Quá 50 việc cho một người một lần: gom một thông báo (như Module 6 mục 6.5).
- Việc đã có **Lịch làm** vẫn nhắc theo thời hạn; thêm nhắc trước giờ bắt đầu Lịch làm 10 phút (người dùng tắt được ở cài đặt cá nhân).
- **Bản tin 08:00** (Module 6 mục 5.5) thêm: số việc đến hạn hôm nay, số việc quá hạn, số việc chờ mình duyệt, số việc còn trong Inbox, họp hôm nay, số deal mình Leading đang mở mà chưa có việc tiếp theo.
- **Họp:** nhắc trước giờ bắt đầu 15 phút (mục 3.12).
- Thông báo về việc riêng tư chỉ tới chủ.
- **Nhắc hạn việc** cần tổng quát hoá engine nhắc hạn của Module 6: hiện engine chỉ đọc bảng Deals/KPI theo `role_set` (`notification/catalog.ts`). Thêm nguồn là bảng việc, giữ chống gửi trùng và chạy bù. Chiến dịch nhắc tự dựng trên bảng bất kỳ vẫn để sau (`update_v1.2.md`).

**Web Push** (kéo từ `update_v1.2.md` vào Stage 10, Dương chốt 09/12): làm đúng Module 6 mục 1, 5.2, 8: VAPID, service worker, manifest để **cài SoE Hub như ứng dụng** (PWA), bảng `push_subscriptions`, danh sách thiết bị, gửi thử, giờ yên lặng. Áp cho **mọi** thông báo của hệ thống, không riêng Workhub. Không chạy offline. Dev thử trên Chrome (localhost được phép); iPhone cần cài lên màn hình chính và domain HTTPS, kiểm thật khi lên VPS.

## 8. Workload và Google Calendar

### 8.1 Workload

Workload lấy cơ chế của một quy trình lập kế hoạch ngày đã chạy thực tế, bỏ phần riêng của cá nhân; mọi con số là cấu hình **chung toàn hệ thống** (`system_settings`, nhóm Workload), **Admin** sửa trong Cài đặt hệ thống (Dương 09/12, thay Manager); Leader, Manager chỉ gán ca cho từng người.

- Các con số dưới đây là **giá trị mặc định**, Admin đổi trong Cài đặt hệ thống khi thấy không khớp thực tế, có hiệu lực ngay (Workload tính lúc đọc); không cần số thật trước khi code (Dương 09/12).
- **Sức chứa mỗi ngày:** tối đa **8 giờ** (Dương 09/12), trừ giờ họp (mục 3.12, 8.2). **Xếp được tối đa 100%** sức chứa còn lại.
- **Ca làm** (Dương 09/12): ba ca **08:00–17:30**, **08:30–18:00**, **09:00–18:30**, mỗi ca đúng 8 giờ làm. **Nghỉ trưa 12:00–13:30 cho mọi ca**: khối bị khoá trên lịch, không đặt việc, không tính vào sức chứa. Mỗi người một ca, mặc định 08:30–18:00; Leader đặt cho nhân viên của mình, Manager đặt cho mọi người trong cây (Opus 09/12); danh sách ca là cấu hình hệ thống, Admin thêm, sửa, bỏ được. Hôm nay chỉ tính phần giờ chưa qua. Ngày làm việc mặc định thứ Hai–thứ Sáu; Admin đổi được.
- **Việc được tính:** việc mở có người nhận và thời hạn, kể cả việc còn ở Inbox vì thiếu ưu tiên hay list. Việc không có thời hạn không xếp (đếm riêng "chưa xử lý").
- **Giờ của một việc** (tầng trên thắng):
  1. Số người dùng nhập: ô **Giờ dự kiến**, hoặc giờ ở cuối tên ("báo giá 1h30", "~45p").
  2. **Trung vị giờ Focus** của các việc cùng hoặc gần tên (tên giống ≥ 60%) mà người đó đã làm.
  3. **Giờ mặc định theo loại** (Dương 09/12), Admin sửa bảng này trong Cài đặt hệ thống (thêm, sửa, xoá dòng, đổi thứ tự):

     | Việc chưa ước giờ | Tính tạm |
     |---|---|
     | Họp chưa có giờ kết thúc | 2 giờ |
     | Họp có chữ "catchup" / "catch up" trong tên hoặc tag `#catchup` | 30 phút |
     | Việc có chữ "setup" trong tên hoặc tag `#setup` | 7 giờ ("gần một ngày làm việc") |
     | Việc khác | 30 phút |

     Khớp theo từ khoá trong tên (không dấu, không phân biệt hoa thường) hoặc tag; khớp nhiều dòng thì lấy dòng trên cùng.

     **Theo list** (Dương 09/12): mỗi list có ô "Giờ mặc định cho việc trong list" ở cài đặt list, do Quản lý list (list cá nhân: chủ list) đặt, vì Admin không xem Workhub nên không chọn list được. Thứ tự: dòng từ khoá/tag của bảng chung → giờ mặc định của list → dòng "Việc khác". Việc tính theo mặc định gắn nhãn "chưa ước giờ" để không bị tính như đã ước.
  - Chỉ tính **phần còn lại**: ước lượng trừ giờ đã Focus; vượt ước mà chưa xong thì còn tính 15 phút.

- **Dải 14 ngày** từ hôm nay. Mỗi việc có thời hạn được xếp lùi từ thời hạn về trước (việc lớn rải nhiều ngày, mỗi ngày tối đa khoảng 4 giờ); việc đã có **Lịch làm** được tính đúng vào khối đó.
- **Quá tải:** giờ đã xếp trong ngày > sức chứa còn lại + **0,25 giờ** → ngày tô màu "quá tải", kèm "+X giờ".
- **Đề xuất dời:** với ngày quá tải, duyệt việc từ lớn đến nhỏ cho tới khi hết phần vượt; mỗi việc đề nghị chuyển sang **ngày sớm nhất còn chỗ nhưng không muộn hơn thời hạn**. Đề xuất chỉ đổi **Lịch làm** (một bấm để chấp nhận, hoặc kéo tay). Việc không còn chỗ nào trước thời hạn thì đề nghị người dùng xin dời hạn hoặc nhờ người giao đổi. Không tự dời gì khi chưa bấm.
- **Hiển thị:** Việc của tôi và Lịch có dải 14 ô (thứ, ngày, thanh lấp đầy giờ xếp/sức chứa, số "+X giờ" khi quá tải); bấm một ngày mở chi tiết: họp, việc theo ưu tiên, giờ trống.
- **Tab Workload của trang Nhân viên của tôi** (Leader, Manager; mục 4.2): mỗi người một dòng với giờ đã xếp so với sức chứa trong 14 ngày, số ngày quá tải, số việc "chưa ước giờ". Chỉ là tín hiệu, không chặn giao việc.
- **Quá hạn** gom một chỗ ở Việc của tôi và trang Nhân viên của tôi. Quá hạn trên 30 ngày xếp cuối nhóm, nhãn "Quá hạn lâu" để người giao quyết huỷ hay dời.
- **Ngày nghỉ lễ** (Opus 09/12): Admin đặt danh sách ngày nghỉ lễ chung trong Cài đặt hệ thống; Workload không xếp việc vào ngày nghỉ, việc lặp "mỗi ngày làm việc" bỏ qua ngày nghỉ. Onboarding giữ cơ chế `week_break` riêng của lộ trình.
- **Việc riêng tư** vẫn tính giờ vào Workload của chủ. Leader, Manager chỉ thấy một dòng "Việc riêng: X giờ" mỗi ngày, không thấy tên (mục 4.0).
- **Họp** (mục 3.12) trừ vào sức chứa như họp Google; họp trùng giờ với họp Google chỉ tính một lần.

**Biểu đồ và số ngày (Dương chốt 18/12, bản cuối; chi tiết ở `module10-quyet-dinh-khi-code.md` 10U-L, thay các quyết định Workload trước đó):** cột cao 10h, vạch đứt 8h cùng chỗ mọi cột kể cả hôm nay; xếp từ đáy lên Việc rồi Họp; ngày có việc + họp quá 8h ghi đỏ "Vượt Xh" dưới cột. Gợi ý dời việc theo luật ở `module10-quyet-dinh-khi-code.md` 10U-P (dời cả việc, khe trống thật, từ ngày vượt ≥ 15 phút). Họp tính cả họp đã qua trong ngày; họp đã từ chối thì không tính, đã nhận / có thể / chưa trả lời / tự tạo thì tính; họp vừa là việc Workhub vừa là sự kiện Google tính một lần.

### 8.2 Nối Google Calendar (tuỳ chọn, từng người) · [Khó đảo]

- Mỗi người tự **Nối lịch Google** trong cài đặt cá nhân: OAuth, đọc lịch và (từ 12/12) ghi việc vào lịch theo lựa chọn (`calendar.events`, xem cuối mục), chọn lịch nào dùng. Tách khỏi đăng nhập Google (Module 1 mục 6.7, mặc định tắt) nên người đăng nhập bằng email + mật khẩu vẫn nối lịch được.
- SoE Hub **đọc trực tiếp** từ Google Calendar, không qua Zapier hay dịch vụ trung gian. Đồng bộ định kỳ và khi bấm Làm mới, lưu bộ đệm `ws_calendar_events` (chỉ giờ, tên, trạng thái bận; **không lưu mô tả, người tham dự**).
- Họp hiện trên Lịch là khối **[M]** (chỉ đọc, không kéo, không sửa). Giờ họp **trừ vào sức chứa** của ngày. Họp cả ngày tách theo khung làm; họp trùng chỉ tính một lần; sự kiện đánh dấu "rảnh" của Google tính là rảnh.
- Chưa nối lịch thì không trừ họp, trang Workload nhắc "chưa nối lịch nên giờ họp chưa được tính".
- Token mã hoá khi lưu (Module 0), người dùng ngắt kết nối thì xoá token và bộ đệm. Admin, Leader, Manager **không** thấy lịch của người khác; trang Nhân viên của tôi chỉ thấy tổng giờ họp đã trừ.
- **Ứng dụng Google loại Internal** (Dương chốt 09/12): chỉ tài khoản Google Workspace của công ty nối được, không cần Google thẩm định. Google Cloud project tạo bằng tài khoản quản trị Google Workspace của công ty; dùng thật cần domain công khai, trên máy dev chạy ở chế độ thử với localhost. Ghi vào `ha-tang.md` mục 4 khi code đợt 3.
- Họp Google trên Lịch có nút **"Gắn vào deal"**: tạo một việc Họp chép giờ và tên, gắn deal đã chọn (mục 3.12). Không ghi ngược lên Google (trừ việc người dùng tự chọn ghi, dưới đây).

- **Ghi việc vào Google Calendar theo lựa chọn (Dương chốt 12/12/2026, đổi quy định "chỉ đọc, không ghi ngược lên Google" ở trên):**
  - Nút **"Ghi vào Google Calendar"** ở ngăn việc và menu việc, chỉ hiện với việc có giờ (Họp; việc có Lịch làm; việc có hạn kèm giờ) và người đã nối Google. Bấm thì tạo sự kiện trên **lịch Google của chính người bấm** (lịch chính hoặc lịch họ chọn ghi): tên việc, giờ, link về việc trong SoE. Không mời ai, không gửi email. Việc giao nhiều người: ai muốn thì tự bấm. Việc riêng tư ghi được (lịch của chính họ, họ tự chọn).
  - Khi ghi chọn **hiển thị**: **Riêng tư** (Google `visibility = private`: người khác chỉ thấy "Bận") hoặc **Mặc định** (theo cài đặt hiển thị mặc định của tài khoản Google). Đổi được sau.
  - **Đã ghi thì nối hai chiều:** đổi giờ, tên, huỷ việc trong Workhub → cập nhật sự kiện; sửa giờ (kéo) hay xoá sự kiện trên Google → đổi Lịch làm của việc (Họp: đổi giờ họp) / bỏ nối. Hai bên cùng sửa: bản sửa sau thắng. Nút **"Gỡ khỏi Google Calendar"** xoá sự kiện và bỏ nối.
  - Sự kiện do SoE tạo có đánh dấu (extended property) nên không hiện trùng thành khối [M] và không bị trừ sức chứa hai lần.
  - Quyền Google đổi `calendar.readonly` → `calendar.events`; người đã nối phải nối lại một lần (web báo "Nối lại để ghi việc vào lịch").

- **Đồng bộ Workhub vào Google Calendar, tự động (Dương chốt 18/12/2026):** công tắc **"Đồng bộ Workhub vào Google Calendar"** ở thẻ Google trong cài đặt cá nhân, của từng người, mặc định tắt; chỉ bật được khi đã nối Google và có quyền ghi lịch (thiếu thì nối lại có sẵn). Bật thì có ô chọn lịch ghi (mặc định Lịch chính) và Hiển thị (mặc định Riêng tư).
  - **Việc nào:** việc đang mở mà tôi là người nhận và có **Lịch làm** (kể cả việc riêng tư và Họp). Việc chỉ có Hạn (kể cả hạn có giờ) không tự ghi. Việc có nguồn `google_calendar`, việc tôi chỉ theo dõi hay giao cho người khác không ghi.
  - **Lúc bật:** worker ghi nền theo lô (20 việc, nghỉ giữa hai sự kiện, 429/5xx thì outbox thử lại), chỉ việc có giờ kết thúc từ hôm nay trở đi; việc đã ghi tay giữ nguyên. **Sau khi bật:** tạo việc, đặt/đổi Lịch làm, đổi tên, nhận việc, Dời → tự tạo hoặc cập nhật sự kiện; bỏ Lịch làm, huỷ, xoá, không còn là người nhận → gỡ sự kiện tự ghi; việc xong thì giữ sự kiện.
  - **Tôn trọng ý người dùng:** "Gỡ khỏi Google Calendar" ở một việc, hay xoá sự kiện bên Google, đặt dấu bỏ qua (`ws_task_gcal_skip`): không tự ghi lại; "Ghi vào Google Calendar" bấm tay thì bỏ dấu. Xoá sự kiện bên Google không xoá việc và không xoá Lịch làm. Hai chiều như ghi tay; id sự kiện tự ghi sinh ổn định từ (việc, người) nên hai worker chạy cùng lúc không tạo hai sự kiện.
  - **Tắt:** hộp "Tắt đồng bộ" với "Giữ các việc đã ghi" (mặc định; các sự kiện thành ghi tay, vẫn hai chiều) và "Gỡ các việc đã tự ghi" (worker xoá theo lô, chỉ dòng tự ghi, không đụng việc ghi tay). Ngắt Google thì công tắc về tắt; quyền bị thu hồi thì báo một lần như luồng có sẵn. Công tắc bật thì ô "Ghi vào Google Calendar" của tạo nhanh ở menu Lịch ẩn.
  - Dữ liệu ra Google chỉ tên, giờ, link mở việc (như ghi tay). Sự sự kiện tự ghi không vào `ws_calendar_events`, không trừ Workload hai lần. Không cho AI/MCP bật (như các lệnh nối Google).

### 8.3 Lịch (menu riêng, Google giữ dữ liệu gốc) · [Khó đảo]

> **Dương 18/12 bỏ dạng xem Lịch ở Workhub** (thay quyết định đợt 1): Lịch ở Workhub trùng menu Lịch; xem tiến độ bằng Gantt, xem theo giờ trong ngày chỉ ở menu Lịch. Các câu dưới đây về "hai chỗ dùng chung thành phần" nay chỉ còn menu Lịch (thành phần lưới vẫn ở `pages/calendar/`). Việc chưa có ngày nằm ở khay "Việc chưa xếp lịch" của cột trái menu Lịch (kéo vào giờ đặt Lịch làm, vào ô ngày ở chế độ Tháng; không hiện khi tắt "Việc Workhub").

Dương chốt 18/12/2026. Mục đích: mọi người xem, tạo, sửa lịch và xem lịch người khác ngay trong SoE Hub, không phải mở Google Calendar khi làm việc trên máy tính. Điện thoại vẫn dùng app Google (nhắc, thông báo), vì dữ liệu ở Google.

**Nguyên tắc**

- **Google là nơi giữ dữ liệu gốc; SoE chỉ là giao diện.** SoE không có bảng sự kiện của riêng mình. Mọi thao tác tạo, sửa, xoá, trả lời lời mời đều gọi thẳng Google Calendar API bằng tài khoản Google của chính người dùng.
- **Menu riêng "Lịch"** ở thanh trái (Dương: cần trực quan để bấm vào), không nằm trong thanh danh mục Workhub. Mọi người trừ Guest; chưa nối Google thì màn hiện nút "Nối Google Calendar" và việc có giờ của Workhub.
- **Một thành phần lịch, một nguồn sự kiện cho cả hai chỗ** (Dương giao Opus chọn theo hiệu năng; Opus chọn 18/12): menu Lịch và dạng xem Lịch của Workhub dùng **cùng một thành phần** và **cùng một lệnh đọc** sự kiện Google. Không có hai bản dữ liệu để lệch nhau.
  - Lệnh đọc trả từ bộ đệm `ws_calendar_events` (đã có, mục 8.2: chỉ giờ, tên, bận/rảnh, lịch, id) nên mở màn nhanh, không chờ Google.
  - Mở màn Lịch (menu Lịch và dạng Lịch của Workhub) thì hỏi ngay; đang mở và tab đang hiện thì 30 giây hỏi một lần; quay lại tab thì hỏi ngay; ẩn tab hoặc rời màn thì dừng. Mỗi lần hỏi, nếu lần đồng bộ của người đó đã cũ hơn 25 giây thì server đồng bộ lại ở nền (chống trùng theo người), chỉ ghi DB phần sự kiện khác; xong thì bắn tín hiệu SSE để mọi màn đang mở tải lại cùng lúc. Mở Workload thì yêu cầu đồng bộ lịch của chính người xem một lần (không hỏi định kỳ; lịch nhân viên vẫn job 15 phút). Người đang chồng tải lại cùng nhịp 30 giây. Có nút Làm mới.
  - Mỗi lần ghi từ SoE (tạo, sửa, kéo, xoá, trả lời) cập nhật bộ đệm ngay trong cùng lệnh, nên cả hai màn và Workload thấy ngay.
  - Cách đồng bộ lại (đồng bộ tăng dần bằng `syncToken` của Google hay đọc lại cửa sổ ngày) chọn khi code, sau khi đo số lượt gọi và thời gian với lịch thật. Khoảng ngày ngoài cửa sổ bộ đệm (lùi 7, tới 60 ngày) thì lệnh đọc lấy thẳng từ Google cho khoảng đó, không lưu.
  - Chi tiết sự kiện (mô tả, địa điểm, người dự và trả lời của họ, link Meet, nhắc trước) **đọc từ Google lúc mở**, không lưu (giữ quy định "không lưu mô tả, người tham dự" của mục 8.2).
  - Lịch của người khác (chồng lịch) **không vào bộ đệm**: đọc thẳng Google cho khoảng đang xem, chỉ ở màn của người đang xem.
- Sự kiện Google ở dạng xem Lịch của Workhub thôi là khối [M] chỉ đọc: mở, sửa, kéo được như ở menu Lịch, nếu tài khoản Google của người đó có quyền sửa sự kiện. Việc có giờ của Workhub vẫn hiện như cũ ở cả hai chỗ; ở menu Lịch bật tắt được.

**Chức năng** (theo Google Calendar)

| Nhóm | Nội dung |
|---|---|
| Xem | Ngày, N ngày, Tuần, Tháng (thành phần Lịch mục 9.2); mọi lịch đã chọn của mình, màu theo Google, bật tắt từng lịch; đường "bây giờ"; việc có giờ của Workhub (bật tắt) |
| Sự kiện | Tạo bằng kéo trên lịch hoặc nút Tạo; tên, giờ, cả ngày, múi giờ theo Google, mô tả, địa điểm, lịch chứa, hiển thị (mặc định, công khai, riêng tư), bận/rảnh, nhắc trước, màu; kéo thả đổi giờ, kéo mép đổi độ dài; xoá |
| Mời người | Ô thêm khách tìm trong danh bạ Google của công ty khi gõ (tên hoặc email), người ngoài gõ đủ email; khách được sửa sự kiện, mời người khác, xem danh sách khách; hỏi "Gửi email cho khách?" khi lưu, như Google (`sendUpdates`) |
| Meet | Thêm link Google Meet (`conferenceData.createRequest`) |
| Lặp lại | **Y như Google Calendar**: Không lặp, Hằng ngày, Hằng tuần vào thứ…, Hằng tháng (theo ngày hoặc theo thứ N của tháng), Hằng năm, Mọi ngày làm việc, Tuỳ chỉnh (mỗi N ngày/tuần/tháng/năm, chọn thứ, kết thúc: không bao giờ / vào ngày / sau N lần). Sửa hoặc xoá: "Sự kiện này", "Sự kiện này và các sự kiện sau", "Tất cả sự kiện". "Này và sau" làm như Google: cắt chuỗi cũ (`UNTIL`) và tạo chuỗi mới từ lần đó |
| Lời mời | Trả lời Có, Không, Có thể; với sự kiện lặp chọn một lần hay cả chuỗi |
| Xem lịch người khác | Ô "Tìm người" tìm trong danh bạ Google khi gõ; chọn người nào thì lịch họ chồng lên, mỗi người một màu, bật tắt, bỏ được. Thấy gì **theo chia sẻ của Google**: chia sẻ chi tiết thì thấy tên sự kiện, chỉ bận/rảnh thì thấy khối "Bận", không chia sẻ thì báo "Không xem được lịch của người này". SoE không thêm luật xem riêng. Danh sách người đang chồng nhớ theo từng người dùng |

**Quyền Google và điều kiện**

- Thêm `https://www.googleapis.com/auth/directory.readonly` (tìm người, People API `searchDirectoryPeople`) và `https://www.googleapis.com/auth/calendar.events.freebusy` (bận/rảnh, `freebusy.query`; `calendar.events` không gọi được). Tạo sự kiện, mời khách, Meet: `calendar.events` đã có là đủ. Mọi người nối lại một lần (như `needs_reconsent` ở 10T). App Internal nên không phải thẩm định.
- Admin Google Workspace của công ty phải bật chia sẻ danh bạ (Directory > Sharing settings > Contact sharing); tắt thì ô tìm người chỉ tra danh sách tài khoản SoE và gõ đủ email.
- Đọc lịch người chỉ chia sẻ bận/rảnh: tài liệu Google không nói danh sách sự kiện trả gì. Đọc được chi tiết thì hiện chi tiết; bị từ chối thì chuyển sang `freebusy.query`. Kiểm khi nối Google thật.
- Bản test (`APP_ENV=test`, `ha-tang.md` mục 6) chặn mọi lệnh ghi lên Google như đã có, nên không gửi lời mời thật.

**AI**: menu riêng của Lịch trong Module 5 (Xem: đọc lịch mình và lịch người khác theo chia sẻ Google; Sửa: tạo, sửa, xoá, trả lời, mời khách). Dương 18/12: AI được tạo sự kiện, kể cả mời khách. Tool chọn lọc (xem lịch, lưu sự kiện) nếu còn chỗ trong trần 30, không thì qua `soe_call`.

**Tạo việc từ lịch và giao diện (Dương chốt 18/12/2026, 10U-E)**

- **Popup tạo nhanh có hai tab Sự kiện | Việc** (như Google Calendar). Tab Việc: tên, list (mặc định Inbox), ưu tiên; khoảng giờ vừa chọn thành **Lịch làm**; ô "Ghi vào Google Calendar" (dùng lại 10T). Tạo bằng `workspace.task.create`.
- **Nút "Tạo việc" trên thẻ sự kiện Google:** tạo **việc mới** chép tên, giờ sự kiện thành Lịch làm, deal tuỳ chọn; thay nút "Gắn vào deal" (gắn deal chỉ là một trường của hộp này). Bấm lại trên cùng sự kiện thì mở việc đã tạo.
- **Bố cục và thao tác theo Google Calendar:** nút **Tạo** (nút Chính chuẩn, icon Plus) ở top bar của app qua `PageTitle actions`; cột trái: lịch tháng nhỏ, Tìm người, nhóm "Lịch của tôi" (lịch Google mình sở hữu + Việc Workhub, MỘT màu: màu lịch chính; chưa biết thì indigo của app; phân biệt việc với sự kiện bằng vòng tròn tick) và nhóm "Lịch khác" (lịch đã đăng ký bên Google không sở hữu, mặc định không tick, cùng người thêm từ Tìm người; mỗi lịch một màu; đọc trực tiếp, không vào bộ đệm, không vào calendar_ids, không trừ sức chứa Workload). Hai nhóm gập được (nhớ trạng thái); ô tick là checkbox thật vẽ kiểu Google (viền màu lịch, đặc khi tick). Tên lịch chỉ có email thì tra tên trong danh bạ Google (một lần, nhớ ở server, không chặn); lịch chính theo tài khoản Google đã nối; thanh trên: Hôm nay, ‹ ›, tiêu đề khoảng ngày, chế độ xem; bấm ô trống hoặc kéo là mở **popup nhỏ cạnh khối** (khối tạm vẫn hiện trên lưới, mặc định 1 giờ khi bấm), Enter lưu, Esc đóng, "Thêm tuỳ chọn" mở hộp đầy đủ; thẻ chi tiết mở **cạnh khối** với hàng nút trên đầu (Sửa, Xoá, Tạo việc, Đóng); bấm tiêu đề ngày thì xuống chế độ Ngày; chế độ Tháng có "+N" khi đầy.
- **Luồng chính (Dương 18/12/2026):** kéo trên lưới (ví dụ 9:00-10:00), tab Việc, gõ tên, Enter là có việc trong Workhub với Lịch làm đúng giờ đó, thao tác y như tạo sự kiện ở Google Calendar. Popup nhớ tab dùng lần trước và ô "Ghi vào Google Calendar" (mặc định bật khi đã nối Google có quyền ghi); việc vừa tạo hiện ngay trên lưới, bấm mở ngăn việc, kéo đổi Lịch làm theo luật kéo thả của Workhub.

**Lưới xếp chồng, trạng thái tham dự và phân khối (Dương 18/12/2026, 10U-H)**

- **Xếp chồng như Google:** các khối trùng giờ đè lên nhau thay vì chia đều cột: khối sau nằm trên khối trước, thụt sang phải một bước, có viền mảnh màu thẻ để tách; khối giãn sang phải khi chỗ đó trống; khối bắt đầu muộn hơn hẳn (từ 45 phút) trên khối dài chỉ thụt một chút và chiếm gần hết bề ngang. Luôn chừa phần trái để đọc và bấm khối bên dưới; rê chuột hoặc focus thì khối nổi lên. Việc, sự kiện của mình, lịch người khác đi chung một phép xếp. Chữ luôn canh từ trên xuống: tên (nhiều dòng theo chiều cao), rồi giờ; khối 30 phút gộp "tên, giờ" một dòng.
- **Trạng thái tham dự, áp cho cả lịch của mình lẫn lịch người khác:** đã nhận hoặc không có khách là nền đặc; chưa trả lời là dạng viền (nền màu thẻ, viền và chữ theo màu lịch); có thể là dạng viền thêm "?" trước tên; từ chối là dạng viền, chữ gạch ngang. Trạng thái của lịch người khác là trả lời của CHỦ lịch đó (server chỉ trả trạng thái, không trả danh sách khách). Đây là ngoại lệ Dương chấp nhận cho luật "không nền trắng" của 10U-F.
- **Phân khối trên nền:** hai khối nền đặc kiểu thẻ (cột trái: lịch tháng, Tìm người, hai nhóm lịch; bên phải: thanh Hôm nay/chế độ xem và lưới) với khe và lề quanh để hình nền chỉ hiện ở đó. Chữ giờ, đường kẻ, hover đậm hơn một nấc.
- **Màu:** bảng đủ 24 màu lịch của Google (ánh xạ 24 màu của API cũ sang màu hiện đại, hai màu khác nhau bên Google ra hai màu khác nhau); người thêm từ Tìm người lấy màu chưa ai dùng; sự kiện có màu riêng (`colorId`, lưu trong bộ đệm) giữ màu đó.
- **Màu đặc theo bảng màu Google (Dương 18/12):** khối sự kiện, việc, "Hạn:", lịch người khác và "Bận" đều nền đặc màu đậm, chữ trắng (Chuối chữ tối); không màu nhạt, không trắng, không xám; sự kiện đã qua không làm mờ; chưa trả lời có sọc chéo mảnh tông đậm hơn, từ chối gạch ngang chữ; việc Workhub là màu chính của ứng dụng. Màu Google trả về (`colorId` hoặc màu lịch) được ánh xạ vào mười màu của `color-model.ts`. Tay kéo giãn chỉ hiện khi rê chuột; nhãn giờ thẳng

**Dời** (`update_v1.2.md`): Google tự báo về khi lịch đổi (`events.watch`: cần HTTPS có chứng chỉ thật, mỗi kênh phải tự gia hạn; đồng bộ lại khi mở màn đã đủ cho bản đầu); "Tìm giờ trống chung" cho nhiều người. **Không làm**: đặt phòng họp, tạo lịch phụ, cài đặt chia sẻ lịch (vào thẳng Google).

## 9. Giao diện

Menu **Workhub** (mọi người trừ Guest và Admin). Bố cục mặc định theo kiểu TickTick: thanh icon bên trái, thanh danh mục, **danh sách việc ở giữa và Lịch song song ở bên phải** (bật tắt được; ở 375px hai khối xếp thành hai tab).

### 9.1 Thanh danh mục

**Inbox** (đầu danh mục, tên do người dùng đặt, có số việc chưa phân loại), **Hôm nay**, **7 ngày tới**, **Việc của tôi** (Quá hạn / Hôm nay / 7 ngày tới / Sau đó; nhóm **Chờ tôi duyệt**), **Tôi giao** (nhóm theo người nhận và trạng thái; nổi bật `Chờ duyệt` và quá hạn), **Thư mục và Task list** (list đã ghim ở đầu; cây thư mục chung và riêng có icon; list của tôi, list đang theo dõi; sắp theo mức độ ưu tiên list hoặc thứ tự kéo tay; Manager thấy cả cây; có cờ cần chú ý), **Các list**, **Việc theo deal** (màn riêng, mục 5.1), **Họp** (việc loại Họp của tôi, theo ngày), **Bộ lọc** đã lưu, **Tag** dạng cây, **Nhân viên của tôi** (Leader, Manager; mục 4.2), **Summary**.

**Trang Các list:** mọi list người dùng xem được, mỗi list một dòng (icon, tên, thư mục, trạng thái, mức độ ưu tiên, Quản lý list, thời hạn, tiến độ %, cờ cần chú ý); lọc, nhóm, sắp theo trạng thái list, mức độ ưu tiên hoặc thư mục; chuyển sang **Kanban theo bốn trạng thái list** để kéo list giữa các trạng thái (Quản lý list, Manager). Đây là chỗ Quản lý list và Manager theo dõi nhiều list cùng lúc.

**Trang task list:** tab **Tổng quan** (mục tiêu, ghi chú, đội ngũ, người duyệt mặc định, trạng thái, tiến độ %, nhóm công việc dạng dải có thời hạn), tab **Việc** (đủ các dạng xem), tab **Tài liệu** (mục 2.5), tab **Hoạt động** (mục 3.8).

### 9.2 Các dạng xem

> **Kanban (Dương 18/12):** nút "Cột: …" chỉ có ở trang list và chỉ khi có từ hai cách chia cột có nghĩa (Nhóm khi list có nhóm; Trạng thái; Trường chọn một). List có nhóm mở theo Nhóm, list không nhóm mở theo Trạng thái (mặc định chốt lúc list hiện lần đầu, tạo nhóm lúc đang xem không tự nhảy cột); menu có dấu chọn ở mục đang dùng. Màn cá nhân luôn chia theo Trạng thái, không có nút. Khu Kanban lấp tới chân màn hình, trang không cuộn, chỉ danh sách thẻ trong từng cột cuộn; màn cá nhân có nút "Tải thêm" khi còn việc. Dấu "+" ở đầu cột (trang trí, không bấm được) đã bỏ.

> **Ma trận ở Việc của tôi (Dương chốt 18/12/2026):** màn Việc của tôi có thêm dạng **Ma trận Eisenhower**, gom việc tôi nhận từ mọi list, Inbox và việc không list (đúng tập việc của màn này, không thêm luật riêng). Luật chia ô, ô xếp riêng và kéo thả giống ma trận của list; một nơi tính ở server. Thẻ hiện tên list thay cho người nhận. Mỗi ô cuộn riêng, trang không cuộn. Các màn cá nhân khác (Tôi giao, 7 ngày tới…) không có dạng này. Nhãn dạng xem ở mọi nơi ghi "Ma trận Eisenhower".

> **Dương 18/12:** dạng xem Lịch đã bỏ khỏi Workhub. Màn cá nhân (Việc của tôi, Tôi giao, 7 ngày tới…) còn Danh sách và Kanban; trang list còn Danh sách, Bảng, Kanban, Gantt, Ma trận (phím 1–5). Dữ liệu cũ `default_view`, view đã lưu, mẫu list loại calendar thành gantt (migration 0080); đầu vào cũ "calendar" từ API/AI được nhận và ghi thành gantt.

Mỗi list và các trang tổng chuyển được giữa các dạng xem sau, **không có dạng nào làm riêng một nguồn dữ liệu khác**:

| Dạng xem               | Mô tả                                                                                                                                                                                                                                                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Danh sách**          | Nhóm theo ưu tiên (Cao / Trung bình / Thấp), thời hạn, trạng thái, người, tag, nhóm của list hoặc một custom field. Tạo nhanh một dòng. Tick hoàn thành trên dòng                                                                                                                                                                               |
| **Bảng**               | Mỗi việc một dòng, cột chọn được (kể cả custom field), sửa ngay trên ô, ghim cột, sắp xếp, tổng cuối cột số. Dạng xem này thêm vào so với TickTick vì custom field cần nơi hiện thành cột                                                                                                                                                       |
| **Lịch**               | Chế độ **Ngày**; **N ngày** (chọn 1–14, mặc định 5); **N tuần** (chọn 1–6; 1 tuần là chế độ Tuần); **Tháng** (lưới tháng, mỗi ngày hiện số việc và giờ, bấm ngày để xuống chế độ ngày). Hiện Lịch làm, khối họp [M], nghỉ trưa bị khoá, đường "bây giờ", dải việc không giờ ở đầu ngày                                                          |
| **Gantt**              | Thanh việc = Lịch làm, hoặc từ ngày tạo tới thời hạn nếu chưa có; **nhóm** = thanh tổng hợp kèm dấu thời hạn hình thoi, gập được; đường "hôm nay"; zoom ngày/tuần/tháng; **kéo thanh** đổi Lịch làm, **kéo mép** đổi độ dài; **phụ thuộc** ba kiểu: kết thúc-trước-bắt-đầu (mặc định), bắt đầu-bắt-đầu, kết thúc-kết-thúc (v1.2, Dương 16/12/2026); nối thanh A sang B tạo kiểu mặc định, bấm đường nối để đổi kiểu hoặc bỏ; cảnh báo không chặn khi B bắt đầu trước khi A kết thúc / B bắt đầu trước A / B kết thúc trước A theo kiểu. Đường găng dời (`update_v1.2.md`) |
| **Kanban**             | Cột theo trạng thái, theo nhóm, hoặc theo một trường chọn; kéo thẻ giữa các cột (với cột trạng thái, chỉ đi đúng luồng mục 3.4; cột không được phép không nhận thả và báo lý do)                                                                                                                                                                |
| **Ma trận Eisenhower** | Bốn ô theo Quan trọng (ưu tiên là Cao) và Gấp (thời hạn trong 2 ngày); kéo theo trục Quan trọng đổi ưu tiên (người có quyền sửa ưu tiên); kéo theo trục Gấp đổi thời hạn nếu là người giao, nếu không thì chỉ đổi ô xếp riêng                                                                                                               |

- Mỗi dạng xem có **bộ lọc, nhóm, sắp xếp** riêng; người dùng lưu thành **view đã lưu** của mình (riêng từng người), mỗi list đặt một dạng xem mặc định.
- Mọi dạng xem đọc cùng quyền xem việc (mục 4) và cùng hỗ trợ kéo thả khi quyền cho phép (mục 9.4).

### 9.3 Nhập nhanh và nhận diện ngày

- **Thêm nhanh** ở mọi màn bằng phím tắt `N` (hoặc `Ctrl+Alt+N`, web không có phím tắt toàn hệ điều hành) và ô "Thêm việc" đầu danh sách. Gõ một dòng, Enter tạo việc. **Không chọn list thì việc vào Inbox** (mục 2.1).
- **Nhận diện (Smart Recognition)** theo hướng TickTick: nhận ngày và giờ trong tên việc, đặt thành thời hạn (và Lịch làm nếu có khoảng giờ); cụm mơ hồ hiểu là thời điểm hợp lệ **gần nhất phía trước** (16:00 mà gõ "9pm" thì là 21:00 hôm nay); người dùng chọn có xoá cụm ngày khỏi tên hay không; bấm vào cụm được tô để bỏ nhận diện.
- **Cách viết tiếng Việt** (SoE thêm; đều có bản tiếng Anh tương đương):

| Gõ                                                                                                                                                                            | Nghĩa                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `hnay`, `hôm nay` · `td`, `today`                                                                                                                                             | Hôm nay                                                              |
| `mai`, `ngày mai` · `tmr`, `tomorrow`                                                                                                                                         | Ngày mai                                                             |
| `kia`, `ngày kia`                                                                                                                                                             | Ngày kia                                                             |
| `t2`…`t7`, `cn`; `thứ hai`…; `mon`…`sun`                                                                                                                                      | Thứ tương ứng sắp tới                                                |
| `tuần sau` · `next week`                                                                                                                                                      | Thứ Hai tuần sau                                                     |
| `3 ngày nữa` · `in 3 days`                                                                                                                                                    | Sau 3 ngày                                                           |
| `25/11`, `25/11/2026`                                                                                                                                                         | Ngày cụ thể (`dd/mm`, năm mặc định hiện tại, nếu đã qua thì năm sau) |
| `15h`, `15h30`, `3pm`                                                                                                                                                         | Giờ                                                                  |
| `15h-17h`, `3pm-5pm`                                                                                                                                                          | Khoảng giờ: đặt thành **Lịch làm**                                   |
| `30p`, `1h30`, `30m`                                                                                                                                                          | Giờ dự kiến                                                        |
| `hằng ngày`, `mỗi 2 tuần`, `mỗi t2`, `ngày 5 hằng tháng`, `thứ 2 đầu tiên của tháng`, `hằng năm`, `mỗi ngày làm việc` · `every day`, `every 2 weeks`, `every mon`, `weekdays` | Việc lặp (mục 3.7)                                                   |

- **Ký hiệu trong khi gõ:**

| Ký hiệu                                        | Ý nghĩa                                                                                       |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `#tên`, `#[tên có dấu cách]`, `#cha/con`       | Tag (mục 9.5); khớp tag riêng trước, rồi tag chung; chưa có thì hỏi tạo tag riêng             |
| `!cao`, `!tb`, `!thấp` (hoặc `!1`, `!2`, `!3`) | Ưu tiên                               |
| `@người`                                       | Người nhận (chỉ gợi ý người trong cây)                                                        |
| `~`                                            | Mở danh sách chọn list, giống TickTick; gõ tiếp để lọc danh sách. Không chọn thì việc ở Inbox |
| `$`                                            | Mở danh sách chọn deal làm dòng gắn (SoE thêm; chỉ deal mình xem được; dòng của bảng khác chọn trong ngăn chi tiết)                        |

- **Đối chiếu với TickTick (gõ thử Quick Add trên TickTick web ngày 26/11/2026, không lưu task nào).** Tài liệu công khai của TickTick chỉ nêu nguyên tắc, không liệt kê cú pháp, nên bảng dưới là kết quả gõ thử:

| Gõ vào TickTick                             | TickTick nhận                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `td 3pm-5pm`                                | Hôm nay 15:00–17:00 (khoảng giờ thành **một khối giờ**)                                                  |
| `tmr`, `tomorrow 9am`                       | Ngày mai, 09:00                                                                                          |
| `next mon 3pm`                              | Thứ Hai sắp tới, 15:00                                                                                   |
| `in 3 days at 14:30`                        | Sau 3 ngày, 14:30                                                                                        |
| `dec 5`                                     | 5/12                                                                                                     |
| `every 2 weeks`, `every weekday`, `monthly` | Việc lặp                                                                                                 |
| `#demo`, `#a/b`, `#[x y]`                   | Tag (`#cha/con` được nhận; `#[x y]` chỉ nhận phần `#[x`, **không** hỗ trợ tên có dấu cách theo kiểu này) |
| `!high`, `!1`, `!3`                         | Ưu tiên (mỗi việc một ưu tiên: gõ nhiều cái thì chỉ nhận một)                                            |
| `~`                                         | Mở danh sách chọn **list** (nơi chứa); gõ `~Tên` không tự nhận, phải chọn trong danh sách                |
| `^Doing`, `@me`, `30m`, `for 30m`           | **Không nhận**                                                                                           |

Hệ quả cho SoE: (1) mỗi việc chỉ nhận **một cụm ngày giờ** (cụm đầu tiên), các cụm sau để nguyên trong tên; (2) `~` mở bộ chọn list, `^` bỏ; (3) **giờ ước lượng, `@người` TickTick không có**, đây là phần SoE thêm; (4) tên tag có dấu cách cần cách viết riêng, ví dụ `#"tên tag"` hoặc chọn từ danh sách gợi ý (chốt khi viết spec).

- Bộ nhận diện chạy ở **server** (một hàm dùng chung cho web, AI, API) để mọi kênh cho cùng kết quả; múi giờ Asia/Ho_Chi_Minh. Có bảng ví dụ vào và ra làm kiểm thử (mục 13).

### 9.4 Kéo thả

Kéo thả có ở danh sách, lịch, Gantt, Kanban, ma trận. Mọi thao tác kéo là **cách khác để gọi cùng một thao tác ghi** (đi qua registry, kiểm quyền ở server), không có đường tắt:

| Kéo                                                                               | Hiệu lực                                                                                                                                                            |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Việc từ danh sách vào Lịch (giờ hoặc ngày)                                        | Đặt **Lịch làm**; thời hạn không đổi                                                                                                                                |
| Việc trên Lịch sang giờ/ngày khác; kéo mép đổi độ dài                             | Đổi Lịch làm                                                                                                                                                        |
| Thanh trên Gantt (kéo, kéo mép)                                                   | Đổi Lịch làm                                                                                                                                                        |
| Việc sang nhóm ngày sớm hơn hoặc bằng thời hạn trong danh sách                    | Đổi Lịch làm (ngày)                                                                                                                                                 |
| Việc sang ngày **muộn hơn thời hạn** (danh sách, Lịch hay Gantt)                  | Mở hộp **Xin dời hạn** điền sẵn; người giao kéo thì đổi thời hạn luôn                                                                                               |
| Giữa các ô ma trận                                                                | Đổi ưu tiên (nếu có quyền); trục Gấp đổi thời hạn nếu là người giao, nếu không chỉ đổi ô xếp riêng                                                             |
| Giữa các cột Kanban                                                               | Đổi trạng thái / nhóm / trường theo cột, theo luồng và quyền mục 3.4                                                                                                |
| Trong danh sách, đổi thứ tự                                                       | Thứ tự xếp riêng của người xem (không đổi dữ liệu của người khác)                                                                                                   |
| Việc sang list hoặc nhóm công việc khác (kể cả từ Inbox kéo vào list ở thanh bên) | Đổi list (người giao, Quản lý list; người nhận khi người giao chưa chọn list). Việc còn thiếu ưu tiên, thời hạn hoặc người nhận thì vẫn hiện ở Inbox cho tới khi đủ |
| List sang thư mục khác                                                            | Đổi thư mục (chủ list; thư mục riêng: chủ thư mục)                                                                                                                  |

- Mọi nơi kéo thả có **cách thay thế bằng nút hoặc phím** (`chuan-giao-dien.md` mục bàn phím): menu "Dời tới…", menu chuột phải và phím mũi tên khi đang chọn việc.
- **Menu chuột phải** trên mọi việc, ở Inbox, list và mọi dạng xem (và nhấn giữ trên điện thoại): đổi list, nhóm công việc, ưu tiên, thời hạn, Lịch làm, người nhận, người theo dõi, tag, deal; đánh dấu Đang làm, Báo xong; Xin dời hạn; bắt đầu Focus; mở thành Sticky note; sao chép link; nhân bản; Huỷ. Chọn nhiều việc thì menu áp cho cả nhóm đã chọn. Mục người dùng không có quyền vẫn hiện nhưng mờ đi, kèm lý do một dòng như khi thả sai chỗ.
- Thả vào chỗ không được phép: không nhận thả, hiện lý do một dòng (ví dụ "Chỉ người giao đổi được thời hạn").
- Kéo thả bằng dnd-kit (đã cài trong `apps/web`); lịch và Gantt dựng trên cùng lớp kéo thả.

### 9.5 Tag và bộ lọc

**Tag** có ba đặc điểm:

- **Hai tầng sở hữu:** _thư viện tag chung_ của cây (Manager, Leader, Quản lý list tạo, đổi tên, đổi màu; mọi người dùng) và _tag riêng_ của từng người (tự định nghĩa, chỉ chủ thấy và lọc được). Tag chung gắn lên việc thì mọi người thấy việc đều thấy tag; tag riêng gắn lên việc của người khác thì chỉ mình thấy.
- **Nhiều tầng cấp:** tag có cha và con, ví dụ `#khách/ngân-hàng/kỳ-1`. Lọc theo tag cha **gồm cả con**; kéo tag trong cây để đổi cha; cây tag hiện ở thanh danh mục.
- **Tiếng Việt đầy đủ:** tên tag có dấu, có dấu cách; gợi ý và tìm **không phân biệt dấu** (`khach` ra `khách`); chuẩn hoá Unicode NFC khi lưu (cột `name_norm` không dấu để tìm).
- Tag không đổi trách nhiệm hay thời hạn nên người giao, người nhận, Quản lý list đều gắn và gỡ được tag chung. Xoá tag chung: gỡ khỏi việc, có xác nhận kèm số việc đang dùng.

**Bộ lọc nâng cao:**

- Điều kiện: đang ở Inbox, list (có/không), deal, nguồn, thư mục, trạng thái list, nhóm công việc, tag (gồm con), thời hạn, Lịch làm, ưu tiên (kể cả "chưa đặt"), trạng thái, người nhận, người theo dõi, người giao, người duyệt hiện tại, có/không có giờ ước lượng, loại (có lặp, có Lịch làm), custom field (theo loại trường).
- Ghép bằng **AND / OR** theo nhóm điều kiện (nhóm trong nhóm một cấp), có chế độ nâng cao gõ biểu thức; xem trước số việc khớp.
- Lưu thành **bộ lọc** (riêng từng người) hiện ở thanh danh mục; dùng được như một list thông minh ở mọi dạng xem. Lọc chỉ trả về việc người dùng có quyền xem.

### 9.6 Focus và Sticky note · [Lõi]

**Focus** (đồng hồ tập trung): Pomodoro (mặc định 25 phút làm, 5 phút nghỉ, chỉnh được) và bấm giờ xuôi. Bắt đầu từ một việc (nút trên việc hoặc `Ctrl+K`) hoặc không gắn việc. Mỗi phiên ghi `ws_focus_sessions` (người, việc, bắt đầu, kết thúc, loại). Phiên là **dữ liệu riêng của người dùng**; trên việc, Leader chỉ thấy **tổng giờ Focus**, không thấy từng phiên (Opus 09/12: giữ như vậy; Focus trên việc riêng tư không ai khác thấy). Giờ Focus là nguồn cho ước giờ ở mục 8.1 và cho Summary. Quên bấm giờ thì thêm phiên bù thủ công.

**Sticky note:** biến một việc thành ghi chú dán (nút "Mở thành Sticky note" ở việc, hoặc tạo note trống). Hiện tên việc, checklist (tick được, đồng bộ với việc), vùng Mô tả rút gọn, và ô **"Ghi chú riêng"** gõ tự do (Dương chốt 12/12: lưu trong sticky, chỉ người tạo sticky thấy, không đổi việc; Mô tả của việc vẫn chỉ đọc ở sticky); đổi màu, đổi cỡ chữ; thu gọn thành **một dòng** (nhấp đúp thanh trên); mở nhiều note cùng lúc.

**Cửa sổ nổi, có ghim (áp dụng cho cả Focus và Sticky note):**

- Cả hai mở được thành **cửa sổ nổi** tách khỏi trang chính, thấy được khi dùng app khác.
- Công tắc **Ghim**: bật = luôn nổi trên mọi app (dùng Document Picture-in-Picture của Chrome và Edge); tắt = cửa sổ thường (`window.open` cửa sổ nhỏ), có thể bị che như mọi cửa sổ khác.
- Trình duyệt không hỗ trợ hoặc người dùng chặn (Firefox, Safari): hiện **nổi trong trang** và báo rõ lý do, không báo lỗi im lặng. Cửa sổ nổi đóng khi đóng trang chính, trừ khi có phiên Focus đang chạy (hỏi trước).
- Focus nổi gọn: giờ đếm, nút tạm dừng/xong, tên việc. Sticky nổi gọn: tên, checklist, màu.

### 9.7 Summary, Ctrl+K, phím tắt

- **Summary** theo khoảng (ngày, tuần, tháng, tuỳ chọn): số việc xong, việc quá hạn, giờ Focus theo việc/list/tag, giờ ước so với giờ thực, số lần dời hạn; có thể sao chép thành đoạn văn để dán vào báo cáo tuần. Chỉ tính việc của chính mình; Leader xem tổng theo nhân viên ở trang Nhân viên của tôi.
- **Ctrl+K** là **bảng lệnh chung của cả app** (Opus 09/12), Workhub dùng đầu tiên: nguồn trang (nhảy tới mọi mục menu) và nguồn Workhub; nguồn của module khác (datahub, form, dashboard) thêm sau theo câu hỏi mở về ⌘K trong `progress.md`. Ctrl+K mở menu lệnh: gõ tên list, thư mục, việc, tag, bộ lọc, **tài liệu** (tìm trong Tài liệu mọi list mình xem được) hay lệnh (thêm việc, bắt đầu Focus, mở Sticky, đổi dạng xem) để nhảy tới ngay. Phím **`?`** mở bảng phím tắt; phím đổi được ở cài đặt cá nhân.
- Phím gợi ý: `N` thêm việc, `F` bắt đầu Focus việc đang chọn, `1`–`6` đổi dạng xem, `T` về hôm nay, `Delete` Huỷ (có xác nhận). Chi tiết chốt khi viết spec.

### 9.8 Điện thoại (Dương chốt 09/12)

- **Phải chạy tốt ở 375px** (không chỉ "không vỡ"): Hôm nay, Inbox (kể cả phân loại nhanh), nhập nhanh, chi tiết việc (ba vùng, tick, bình luận), Focus. Thanh dưới cùng có nút **+** nhập nhanh. Nhấn giữ thay chuột phải.
- Các màn khác (Bảng, Gantt, Lịch tháng, Tài liệu, cài đặt list): theo quy định chung, ưu tiên thấp, chỉ cần không vỡ, không tràn ngang.
- Giao diện theo `chuan-giao-dien.md` và phong cách Module 12 (yên, không rối). Stage 10 dùng thành phần chung đã có; không làm lại giao diện riêng.

## 10. AI và MCP (Dương chốt 09/12: AI phải tự điền được việc)

Tình huống chuẩn: người dùng dán biên bản họp vào Claude, Claude tự tạo 5 việc cho 3 người, gắn đúng deal, đặt đúng hạn, ghi biên bản vào việc Họp.

- Menu **Workspace** của Module 5 (`workspace` trong `AI_MENUS` đã có). Mức Xem: đọc. Mức Sửa: tạo, sửa, giao, bình luận, báo xong, duyệt, tải tài liệu. Không thêm nhóm cấm mới; việc có cờ **chỉ người thật tick** bị từ chối đổi trạng thái qua mọi đường AI (mục 5.2).
- **Tool chọn lọc thêm** (tổng từ 7 lên 13, dưới trần 30 của Module 5):

| Tool | Làm gì |
|---|---|
| `ws_find` | Tìm người, list, nhóm, tag, deal (và dòng của bảng chỉ định) theo tên, không dấu. **Trùng hoặc mơ hồ thì trả danh sách ứng viên** để AI hỏi lại người dùng, không tự chọn |
| `tasks_list` | Lọc theo người nhận, người giao, list, dòng gắn, đang ở Inbox, trạng thái, thời hạn, loại, tag, custom field; trả gọn, có phân trang |
| `task_get` | Một việc đủ trường, Mô tả, Kết quả (markdown), việc con, bình luận gần nhất, chuỗi duyệt |
| `tasks_save` | Tạo hoặc sửa **tối đa 50 việc một lệnh**: mọi trường mục 3.1, việc con, loại Họp, dòng gắn, Mô tả/Kết quả bằng markdown, custom field. Nhận thêm ô `text` là câu tự do, chạy qua bộ nhận diện nhập nhanh (mục 9.3). Có `Idempotency-Key`; trả từng việc thành công hay lỗi kèm lý do |
| `task_action` | Báo xong, Duyệt, Chuyển tiếp, Duyệt và chuyển tiếp, Trả lại, Xin dời hạn, Đồng ý / Không đồng ý dời hạn, Huỷ, mở lại |
| `task_comment` | Bình luận, trả lời, nhắc tên trên việc, list hoặc dòng Datahub |

- List, thư mục, nhóm, mẫu, tài liệu, định nghĩa custom field, ma trận phân quyền đi qua `soe_call`.
- AI làm thay **đúng người sở hữu kết nối**: AI của mình thấy việc riêng tư của mình; AI của Leader không thấy việc riêng tư của nhân viên. Lịch Google và phiên Focus không lộ qua AI. Thông báo và lịch sử ghi "qua <tên kết nối>".
- Mô tả tool viết cho AI đọc: nói rõ thời hạn thuộc người giao, hỏi lại khi người hoặc deal mơ hồ, dùng `text` khi người dùng nói câu tự do.
- Kiểm thử cuối stage có một lượt thử thật bằng Claude Code với một biên bản họp mẫu (dữ liệu giả).

## 11. Chuyển giao (Module 1 mục 8)

`transferHandler` của Workhub:

- Việc **mở** người nguồn nhận → người đích nhận (việc đang ở Inbox của người nguồn tự hiện ở Inbox người đích, vì Inbox tính theo người nhận; việc người nguồn tạo mà chưa có người nhận → người đích thành người tạo). Việc người nguồn giao → người đích thành người giao. Việc người nguồn đang là người duyệt hiện tại → người đích. Người nguồn là người theo dõi của việc mở → thay bằng người đích. Người duyệt mặc định của list, nhóm công việc là người nguồn → người đích.
- Việc `Xong`, `Huỷ`, `Không làm`: giữ nguyên người nguồn.
- Vai trò trong đội ngũ list đang chạy, Quản lý list → chuyển sang người đích. Bình luận và lịch sử giữ tác giả cũ.
- **Dữ liệu riêng không chuyển:** việc riêng tư, list cá nhân, mẫu của tôi, tên và tiêu chí thêm của Inbox, thư mục riêng, tag riêng, list đã ghim, view đã lưu, bộ lọc, phiên Focus, Sticky, nối tài khoản Google (xoá token khi tài khoản bị khoá).

## 12. Dữ liệu và hiệu năng

### 12.1 Bảng

Mỗi bảng có chủ đăng ký `registerOwnedTable`; mọi truy vấn có điều kiện phạm vi (`ban-do-code.md`). Giữ phần lớn bảng của bản Khuê; khác biệt in đậm.

| Bảng | Ghi chú |
|---|---|
| `ws_tasks` | Cây, tên, **loại** (`task`/`meeting`), `list_id` + `section_id`, **`parent_id`** (việc con), **`row_table_id` + `row_id`** (dòng gắn), **`is_private`** (hệ thống tính, mục 4.0), **`human_only`** (cờ chỉ người thật tick), nguồn (`source_module`, `source_ref`), người tạo, người giao, người nhận, **`priority`** (một giá trị), thời hạn (`due_date`, `due_at`), `plan_start`, `plan_end`, trạng thái, `estimate_min`, `approval`, `current_approver_id`, `recurrence_id`, số lần dời, ngày xong, lý do huỷ, `version`. **Không chứa nội dung editor** |
| **`ws_task_contents`** | Nội dung hiện hành của Mô tả, Kết quả (JSON editor + văn bản thuần để tìm): việc, vùng, nội dung, `version`. Tách khỏi `ws_tasks` để bảng việc gọn (đo 09/12: nội dung chiếm 2,4/3,2 GB) |
| `ws_content_versions` | Phiên bản nội dung (việc, vùng, ghi chú list), giữ 365 ngày (mục 3.8) |
| `ws_task_access` (chỉ khi cần) | Quyền xem tính sẵn (người, việc), worker cập nhật qua outbox. **Không làm ở đợt 1** (Opus 09/12, đo lại ở 500.000 việc: truy vấn UNION 52 ms, dưới ngưỡng). Chỉ thêm khi load test cuối stage trượt ngưỡng. Đợt 1 dùng **một hàm quyền xem dùng chung** (UNION các nhánh mục 4) cho mọi màn, tìm kiếm, AI, nguồn chỉ số |
| `ws_lists` | Như bản Khuê, thêm **`kind`** (`team`/`personal`) |
| `ws_list_members`, `ws_list_permissions`, `ws_list_pins`, `ws_folders`, `ws_list_folder_links`, `ws_sections` | Như bản Khuê |
| **`ws_templates`** | Mẫu list (mục 2.7): chủ hoặc cây, nội dung mẫu (JSON: nhóm, trường, cài đặt duyệt, việc mẫu với hạn tương đối và người nhận theo vai trò) |
| `ws_list_documents`, `ws_document_acl` | Như bản Khuê; phiên bản file dùng thành phần chung của Module 0 (mục 2.5) |
| `ws_approval_steps`, `ws_due_requests`, `ws_task_deps`, `ws_recurrences` | Như bản Khuê; `ws_task_deps.kind` (`fs`/`ss`/`ff`, v1.2) |
| Chuỗi duyệt (v1.2) | `ws_lists.next_approver_ids` (người duyệt 2–5), `ws_tasks.pending_approver_ids` (phần chuỗi chốt lúc Báo xong) |
| `ws_task_watchers` | Việc, người |
| `ws_task_history` | Lịch sử thay đổi trường (mục 3.8), chỉ ghi thêm, giữ vĩnh viễn |
| `ws_field_defs`, `ws_field_values` | Custom field (mục 3.3) |
| `ws_tags`, `ws_task_tags`, `ws_views`, `ws_filters`, `ws_inbox_prefs` | Như bản Khuê |
| `ws_focus_sessions`, `ws_sticky_notes` | Riêng từng người |
| `ws_google_links`, `ws_calendar_events` | Nối Google (đổi tên từ `ws_calendar_links` vì gồm cả Drive): token mã hoá; bộ đệm họp không lưu mô tả, người tham dự |
| `ws_settings` | Theo cây (Manager): ngưỡng nhắc hạn, số ngày nguội, bộ trường mặc định. Cấu hình Workload (sức chứa, ca, nghỉ trưa, ngày làm việc, ngày nghỉ lễ, ngưỡng quá tải, bảng giờ mặc định) nằm ở `system_settings`, Admin sửa; ca của từng người lưu theo người |
| `comments` | Phần chung (mục 6): đối tượng (`task`/`list`/`row`), tác giả, nội dung, đính kèm, cha, `anchor`, `resolved` |
| `push_subscriptions` | Phần chung Web Push (Module 6 mục 8) |
| Module 0: phiên bản file, `file_texts` | Phần chung (mục 2.5) |

Partial index chính: việc mở theo người nhận và thời hạn; việc mở theo người giao; Inbox (việc mở thiếu nơi chứa, ưu tiên, thời hạn hoặc người nhận); việc theo list; việc theo dòng gắn; người theo dõi theo người; trigram trên tên việc.

### 12.2 Số đo và mốc load test

Đo 09/12/2026 trên máy dev (Apple M1 Pro 8 nhân, 32 GB, dữ liệu nằm trong RAM), DB thử riêng: 3 triệu việc (khoảng 50 người × 30 việc/ngày × 5 năm), 5,6 triệu dòng ưu tiên, 1,5 triệu người theo dõi, 6.000 list, 20.000 deal; mỗi người khoảng 1.000 việc mở (xấu hơn thực tế nhiều).

| Thao tác | Kết quả |
|---|---|
| Sửa một việc kèm một dòng lịch sử | 6.700 lần/giây, 1,2 ms |
| Tạo việc | 23.000 việc/giây |
| Sửa 300.000 việc rồi dọn (VACUUM) | Bảng 3,23 → 3,53 GB; lượt sửa thứ hai chỉ lên 3,60 GB (tái dùng chỗ trống) |
| Việc của tôi, Inbox, mở list, Workload | 0,1–12 ms |
| Leader xem việc mở của nhân viên | 27 ms |
| Việc của các deal mình xem được | 90–120 ms |
| Manager đếm quá hạn cả cây | 200 ms |
| Tìm trong "mọi việc mình thấy" | 2,1 s (một điều kiện OR) → 0,57 s (UNION) → **0,19 s** (bảng quyền tính sẵn) |

Hệ quả đã đưa vào thiết kế: nội dung ra bảng riêng, nhánh "xem được dòng" chỉ kiểm khi mở từ dòng, ưu tiên thành cột, quyền xem viết bằng UNION trong một hàm dùng chung.

**Đo lại ở 500.000 việc** (09/12, mỗi truy vấn một nhân, `work_mem` 4 MB, gồm cả nhánh "xem được deal" mà thiết kế đã bỏ khỏi tìm kiếm): Việc của tôi 2–3 ms; Inbox 2 ms; Leader 6–12 ms; Việc theo deal 20–24 ms; Manager đếm quá hạn 34–47 ms; tìm trong mọi việc mình thấy 52 ms (UNION), 213–257 ms (một điều kiện OR: cấm viết kiểu này). Nên đợt 1 chưa cần bảng quyền tính sẵn.

**Mốc load test trước khi phát hành** (như Module 0 mục 1; Dương 09/12: không có VPS, nên đo trên máy dev nhưng ép điều kiện giống VPS nhỏ và để dư):

- Dữ liệu: 500.000 việc, 20.000 deal, 100 người, phân bố như số đo trên.
- Postgres riêng cho load test, cấu hình như VPS 4 GB: `shared_buffers = 1GB`, `effective_cache_size = 2GB`, `work_mem = 4MB`, `max_parallel_workers_per_gather = 0` (mỗi truy vấn một nhân, như 2 vCPU đang bận).
- **Ngưỡng trên máy dev bằng một phần ba ngưỡng VPS** để bù máy mạnh hơn: mọi màn chính dưới **100 ms** phía server, tìm kiếm dưới **150 ms**, mỗi lệnh ghi dưới **20 ms**. Chưa đạt thì chưa đóng Stage 10.
- Script load test nằm trong repo (`apps/api/src/scripts/`), chạy lại được bằng một lệnh; kết quả và mã commit ghi vào `progress.md`.
- **Chấp nhận ở v1** (Opus 11/12/2026, 500k việc, p95 60 lượt, đợt 2): Workload nhân viên một trang 20 người của Manager 286 ms (Leader 142 ms); Ctrl+K tìm từ khoá khớp cùng lúc tag, list và việc 172 ms; trang Các list sắp theo cờ của Manager có 1.000 list 186 ms (trang 1 mặc định 13 ms); bộ lọc nâng cao, đếm và tổng của Manager cả cây tới 135 ms. Nguồn chỉ số Việc khi cache lạnh: Manager 956 ms, Leader 267 ms, User 120 ms; ngưỡng 100 ms áp cho màn đọc việc, không áp cho tính chỉ số. Để `update_v1.2.md`: tính sẵn tiến độ list và Workload theo nhóm, bảng chỉ số tính sẵn của nguồn Việc.

## 13. Kiểm thử

- Unit: quyền thấy việc (người giao, người nhận, người theo dõi, Leader của từng bên, Manager, đội ngũ list, người xem dòng gắn khi mở từ dòng; người ngoài không thấy; Admin không thấy); người nhận không đổi được thời hạn, ưu tiên, cài đặt duyệt và chỉ đi đúng luồng trạng thái; **duyệt theo ba cấp** (đúng ba ví dụ ở mục 3.5, chưa đặt thì theo cấp trên, Bỏ đặt trả về mặc định, việc tự giao không cần duyệt); Báo xong khi không cần duyệt thì thành Xong; **chuỗi duyệt** (Duyệt, Chuyển tiếp không ghi đã duyệt, Duyệt và chuyển tiếp giữ `Chờ duyệt`, Trả lại đóng chuỗi và lần sau bắt đầu chuỗi mới, không chuyển cho người nhận, tối đa 10 lượt, người được chuyển thành người theo dõi); Huỷ bắt buộc lý do; trường bắt buộc vùng Kết quả chặn Báo xong, vùng Duyệt chặn các nút duyệt; xoá trường chỉ ẩn; tiến độ list và nhóm bỏ việc Huỷ và Không làm; cờ nguội và thiếu việc tiếp theo; nhóm trễ; nhắc hạn chạy hai lần không trùng, chạy bù; bình luận nhắc tên người không xem được bị chặn; bình luận theo đoạn còn khi nội dung đổi; bình luận dòng Datahub theo khoá phân chia; chuyển giao.
- **Inbox:** việc gõ nhanh không list vào Inbox người nhận; việc thiếu một trong nơi chứa (list hoặc deal), ưu tiên, thời hạn, người nhận luôn hiện ở Inbox, đủ cả bốn thì tự rời; việc chỉ gắn deal (không list) đủ ưu tiên, thời hạn, người nhận thì rời Inbox; việc chưa có người nhận hiện ở Inbox người tạo; việc tạo từ deal mà thiếu ưu tiên vào Inbox người nhận và giữ deal; người xem được deal thấy việc gắn deal ở màn Việc theo deal; việc từ module khác qua `workspace.task.create` vào Inbox, chạy hai lần không sinh trùng; tiêu chí thêm chỉ mở rộng, không bỏ được tiêu chí tối thiểu; đổi tên Inbox không đổi kết quả lọc; người nhận chỉ điền được trường người giao để trống; việc ở Inbox có thời hạn vẫn vào Workload và có nhắc hạn.
- **Phân quyền:** ma trận chưa chỉnh cho kết quả đúng như bảng mục 4; bỏ tick "Thấy việc của người khác" thì thành viên chỉ thấy việc mình có vai trò, và Tài liệu từ việc ẩn, Hoạt động, Ctrl+K, tìm kiếm, `tasks_list` không lộ việc ẩn, tiến độ % vẫn đếm đủ; cột Quản lý list không bỏ tick được; Leader không mở được list không có tên mình, thấy việc của nhân viên ở trang Nhân viên của tôi, không sửa được việc trong list người khác quản lý (chỉ bình luận); Manager vẫn thấy cả cây.
- **Tick là xong:** tick việc cần duyệt sang `Chờ duyệt`, không cần duyệt sang `Xong`; thiếu trường Kết quả bắt buộc thì mở vùng Kết quả, không đổi trạng thái; bỏ tick khi không có quyền mở lại bị từ chối.
- **Người duyệt mặc định:** lượt duyệt đầu đúng thứ tự nhóm → list → người giao (đúng ba ví dụ ở mục 3.9); đổi người duyệt mặc định không đổi việc đang `Chờ duyệt`.
- **Việc từ module khác:** mỗi việc chỉ có một bản ở Workhub, module nguồn đọc lại đúng trạng thái; Onboarding tạo list "Onboarding – <tên>" và việc trong list, chạy hai lần không trùng; AI không tick được việc có cờ chỉ người thật tick; tick ở trang Onboarding và ở Workspace là cùng một Báo xong; checkpoint đếm đúng từ trạng thái việc; việc có form chỉ `Xong` khi nộp form; không nhắc hạn hai lần; Form chỉ tạo việc khi chủ form bật, vượt giới hạn mỗi ngày thì gom.
- **List:** tên list trùng (khác hoa thường, khác dấu) bị từ chối; list `Xong`, `Lưu trữ` không nhận việc mới.
- **Người theo dõi:** sửa được vùng Kết quả, không sửa trường khác, không Báo xong.
- **Tài liệu:** file đính kèm và link Drive tự vào Tài liệu của list; tải phiên bản mới giữ bản cũ; khôi phục phiên bản; tìm theo tên không dấu và theo nội dung trích; người ngoài đội ngũ không thấy; quyền riêng ghi đè: người bị bỏ ra không thấy dù xem được list, người ngoài list được thêm chỉ thấy tài liệu đó, không thấy list; áp cả ở đính kèm của việc; chặn tải về không trả link tải cho người bị chặn; xoá đi vào thùng rác; dán link Drive khi chưa nối Google thì hiện link thường.
- **Lịch sử:** mỗi thay đổi trường có một dòng; phiên bản nội dung gộp các lần sửa trong 5 phút; khôi phục tạo phiên bản mới; lịch sử không sửa, không xoá tay được; job dọn xoá đúng theo thời hạn lưu, không đụng bản mới nhất và bản hiện hành.
- **Thư mục:** thư mục chung chỉ Manager, Leader sửa; thư mục riêng không lộ; thư mục không cấp quyền xem list; xoá thư mục không xoá list.
- **Nhận diện nhập nhanh:** bảng ví dụ vào và ra (mỗi dòng ở mục 9.3, cộng 16:00 gõ "9pm", `15h-17h` thành Lịch làm, `#khách/ngân-hàng`, `@Linh`, `~list`); tag riêng không lộ cho người khác, tag cha gồm con, tìm không dấu.
- **Workload:** quá tải theo ngưỡng 0,25 giờ; nghỉ trưa không tính; ước giờ theo đúng thứ tự tầng; đề xuất dời không vượt thời hạn; chưa nối lịch thì không trừ họp.
- **Kéo thả:** kéo lên Lịch hoặc Gantt không đổi thời hạn; kéo quá thời hạn mở Xin dời hạn; kéo trong ma trận chỉ đổi ưu tiên của người kéo; thả sai quyền bị server từ chối; menu chuột phải làm mờ mục không có quyền, server vẫn từ chối nếu gọi thẳng.
- **Việc lặp:** ngày; tuần nhiều thứ; tháng "thứ X thứ N" và ngày cuối tháng; tính từ thời hạn và từ ngày hoàn thành; điều kiện kết thúc; sửa "chỉ lần này" và "từ lần này"; chạy hai lần không sinh trùng.
- e2e: Leader giao việc từ ngăn chi tiết deal, chưa đặt ưu tiên → việc vào Inbox member → member chọn ưu tiên, việc rời Inbox (không cần list), thấy ở Việc của tôi và trong deal → điền Kết quả → Báo xong → Leader Duyệt và chuyển tiếp cho Manager → Manager Duyệt; gõ nhanh một việc vào Inbox rồi Xử lý Inbox chuyển vào list; Quản lý list tạo list có 2 nhóm và một custom field vùng Kết quả bắt buộc, giao việc kèm file đính kèm, file xuất hiện và tìm được ở Tài liệu, kéo trên Gantt; Việc của tôi ổn ở 375px.
- **Thêm theo quyết định 09/12:**
  - **Riêng tư:** việc tự giao chưa có list là riêng tư; thêm người theo dõi, vào list của team, gắn deal thì thành việc công; Leader, Manager, Admin không thấy việc riêng tư ở mọi đường (danh sách, tìm, Ctrl+K, `tasks_list` của AI người khác, nguồn chỉ số, xuất file); Workload Leader chỉ thấy tổng giờ việc riêng.
  - **List cá nhân:** không nhận việc người khác giao, không gắn dòng Quản lý Deal; đổi sang list của team hỏi xác nhận.
  - **Việc con:** hạn không quá việc cha; tick việc cha khi còn việc con mở; quyền xem việc cha của người nhận việc con.
  - **Dòng gắn và cột Việc tiếp theo:** đúng việc sớm nhất, cập nhật khi đổi hạn, trạng thái, gỡ gắn; người xem được deal thấy việc ở ngăn chi tiết nhưng không thấy ở tìm kiếm nếu không có vai trò.
  - **Nguồn chỉ số:** chỉ đếm việc công; cùng một người ra cùng số khi người đó, Leader, Manager xem.
  - **Hàm quyền xem dùng chung:** test so kết quả với luật mục 4 trên dữ liệu ngẫu nhiên (mọi vai trò, riêng tư, ma trận, Leader, Manager); mọi màn, tìm kiếm, `tasks_list`, nguồn chỉ số đi qua hàm này.
  - **Mẫu:** áp mẫu vào deal đúng hạn tương đối, người nhận theo vai trò; chạy hai lần không trùng.
  - **MCP:** `tasks_save` 50 việc một lệnh, lỗi từng việc trả riêng; `ws_find` trả danh sách khi tên trùng.
  - **Web Push:** đăng ký, gửi thử, giờ yên lặng (unit + e2e Chrome).
  - **Load test** theo mục 12.2.
- e2e điện thoại: Hôm nay, Inbox (phân loại nhanh), nhập nhanh, chi tiết việc ở 375px.

## 14. Thêm vì hệ thống cần (không có file mẫu)

| Thứ thêm                                                                                                            | Lý do                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Inbox theo tiêu chí cho mỗi người (thiếu list, ưu tiên, thời hạn hoặc người nhận), đổi tên được, thêm tiêu chí được | Việc từ mọi nguồn có một chỗ để phân loại nhanh; đủ thông tin thì tự rời nên Inbox luôn phản ánh đúng việc còn phải dọn                                        |
| Dòng Datahub (thường là deal) ngang hàng với list làm nơi chứa, có mục Việc ở ngăn chi tiết dòng và màn Việc theo deal | Việc của deal không bắt buộc tạo list riêng cho từng khách; dùng được cho mọi bảng (đợt thanh toán, dòng datahub riêng) |
| Icon cho thư mục và list                                                                                            | Thanh bên dài vẫn nhận ra list nhanh; dùng bộ `lucide-react` đã có                                                                                             |
| Sáu trạng thái việc (Cần làm, Đang làm, Chờ duyệt, Xong, Không làm, Huỷ)                                            | Có bước người duyệt xem lại trước khi xong (khi cần duyệt); Không làm cho việc tự giao bỏ ngang mà không cần lý do; Huỷ để không xoá việc                      |
| Người duyệt mặc định ở list và nhóm công việc                                                                       | Phân biệt rõ ai làm, ai chịu trách nhiệm, ai góp ý, ai chỉ cần biết mà không tốn thêm thao tác; một thứ tự lấy A cho cả duyệt nên không có hai luật chồng nhau |
| Ghi chú của list thay ô Phạm vi                                                                                     | Đội ngũ cần một chỗ ghi tự do mọi thứ của list, không chỉ phạm vi                                                                                              |
| Mức độ ưu tiên và ghim cho list, thay công tắc cờ cần chú ý                                                         | Sắp list theo mức quan trọng; ghim list đang làm lên đầu; cờ cần chú ý luôn bật nên không cần công tắc                                                         |
| Phân quyền ghi đè và chặn tải trên từng tài liệu                                                                    | Có tài liệu chỉ vài người được xem, hoặc cần cho người ngoài list xem riêng, hoặc không nên tải về (báo giá, hợp đồng)                                         |
| Ma trận phân quyền của list, có tuỳ chọn ẩn việc của người khác                                                     | Mỗi list có cách làm khác nhau; list nhạy cảm cần mỗi người chỉ thấy việc của mình                                                                             |
| Trang Nhân viên của tôi; Leader không mở list mình không có tên | Leader theo dõi việc của nhân viên mà không thấy toàn bộ list người khác quản lý |
| Tick là xong                                                                                                        | Người nhận không phải chọn trạng thái; hệ thống tự biết cần duyệt hay không                                                                                    |
| Đính kèm link Google Drive có hộp chọn file                                                                         | Phần lớn tài liệu của team nằm trên Drive; chọn file ngay trong SoE Hub nhanh hơn chép link                                                                    |
| Giờ Focus thực tế / giờ ước lượng trên từng việc                                                                    | Đối chiếu nhanh việc nào đang vượt giờ ước                                                                                                                     |
| Chuỗi duyệt với bốn hành động                                                                                       | Việc quan trọng thường qua nhiều người duyệt; Chuyển tiếp để uỷ quyền, Duyệt và chuyển tiếp để duyệt theo cấp                                                  |
| Một ưu tiên trên việc, người nhận sở hữu | Người làm tự xếp việc của mình (như TickTick); Inbox truy vấn nhanh (Dương chốt 09/12) |
| Thời hạn và Lịch làm tách riêng                                                                                     | Người giao quản thời hạn, người nhận quản cách làm; kéo thả kiểu TickTick không phá luật Xin dời hạn                                                           |
| Duyệt ba cấp, mặc định theo cấp trên                                                                                | Việc nhỏ không bị kẹt chờ duyệt, việc quan trọng vẫn có duyệt; đặt một lần ở list thay vì từng việc                                                            |
| Ba vùng Mô tả / Kết quả / Comment và custom field theo vùng                                                         | Tách việc cần làm khỏi cái đã làm ra và khỏi trao đổi; mỗi list ghi đúng thông tin nó cần                                                                      |
| Tài liệu của list có tìm kiếm và phiên bản                                                                          | File rải rác ở từng việc rất khó tìm lại; một kho theo list và bản cũ giữ được                                                                                 |
| Lịch sử chỉnh sửa có phiên bản nội dung, có thời hạn lưu                                                            | Biết ai sửa gì, khôi phục được khi sửa nhầm; dọn sau 90–365 ngày để nhẹ dung lượng                                                                             |
| Thư mục tuỳ chỉnh thay cho loại cố định                                                                             | Mỗi cây tự sắp list theo cách của mình, không bị gò vào vài loại có sẵn                                                                                        |
| Một khái niệm Nhóm công việc (gộp cả giai đoạn có hạn)                                                              | Không có hai cách chia phần song song; nhóm có thời hạn là đủ                                                                                                  |
| Ba mức ưu tiên                                                                                                      | Ba mức đủ để xếp, ít hơn thì không xếp được                                                                                                                    |
| Thiếu thời hạn thì việc ở Inbox; ô giờ luôn hiện nhưng không bắt buộc                                               | Việc không ngày là việc bị quên; giờ có sẵn để điền nhanh khi cần, để trống là cả ngày                                                                         |
| Một người nhận chính (để trống được khi còn ở Inbox)                                                                | Rõ ai làm; người khác vào người theo dõi; việc từ module khác chưa biết giao ai vẫn tạo được                                                                   |
| Sức chứa 8 giờ, ba ca làm, nghỉ trưa 12:00–13:30, quá tải 0,25 giờ, giờ mặc định theo loại (Họp 2 giờ, catchup 30 phút, setup 7 giờ, việc khác 30 phút); Dương cho số 09/12                                    | Số thật của team; cấu hình hệ thống, Admin sửa (Dương 09/12)                                                                       |
| Số ngày nguội 14, ngưỡng nhắc hạn                                                                                   | Giá trị khởi đầu; đều là cấu hình theo cây, Manager đổi được                                                                                                   |
| Ba vai trò đội ngũ list (Quản lý list, Thành viên, Theo dõi)                                                        | Đủ để chia quyền trên list; người góp ý chuyên môn vào đội ngũ với vai trò Thành viên hoặc Theo dõi                                                            |
| Dạng xem Bảng                                                                                                       | Custom field cần nơi hiện thành cột (TickTick không có)                                                                                                        |
| Việc riêng tư, list cá nhân | Người dùng ghi việc cá nhân mà Leader, Manager không thấy (Dương chốt 09/12) |
| Việc con một cấp | Việc lớn trong deal cần chia cho nhiều người, mỗi phần có hạn riêng |
| Loại việc Họp | Đếm họp khách theo deal và theo ngày (báo cáo Key 1); biên bản họp nằm cùng chỗ với việc |
| Cột Việc tiếp theo, Hạn việc tiếp theo; view "Chưa có việc tiếp theo" | Deal nguội thường là deal không ai có việc phải làm; thay cột gõ tay dễ quên cập nhật |
| Mẫu list, áp mẫu vào deal | Quy trình lặp lại (bàn giao sau Won) không phải gõ lại |
| Cờ chỉ người thật tick | Giữ luật cấm AI của Onboarding khi việc onboard nằm ở Workhub |
| Ngày nghỉ lễ chung (Admin đặt) | Workload và việc lặp "ngày làm việc" không rơi vào ngày lễ |
| Bảng quyền tính sẵn, nội dung tách bảng | Số đo 09/12 (mục 12.2) |

## 15. Không làm, để sau

Ghi cùng ở `update_v1.2.md` mục Module 10.

| Việc | Lý do / khi nào cần |
|---|---|
| Habit, Countdown | Chưa có nhu cầu của team; không chạm mô hình dữ liệu, thêm lúc nào cũng được |
| Đồng soạn thời gian thực trong editor | Cần Yjs; hiện chống ghi đè bằng `version` |
| Tự động tạo việc theo sự kiện (deal Won tự áp mẫu…) | Thuộc Automation (đang hoãn); hiện áp mẫu bằng tay |
| Việc đổ về từ Gmail, thông báo và nhắc việc của Base | Cần nối thêm từng nguồn ngoài; dùng lại `workspace.task.create` |
| Nhập việc từ công cụ khác | Team đang làm tay (Dương 09/12) |
| Đường găng trên Gantt | Dời 16/12/2026: thanh Gantt phần lớn chưa theo Lịch làm thật nên dễ sai (`update_v1.2.md`) |
| Chạy offline | PWA chỉ để cài và nhận Web Push |
| OCR file ảnh, xem trước DOCX/XLSX giữ định dạng cho người bị chặn tải | Cần công cụ nặng trên VPS; hiện xem bằng văn bản trích |
| Nguồn Ctrl+K của datahub, form, dashboard | Câu hỏi mở ⌘K trong `progress.md` |

## 16. Phạm vi và chia đợt

Làm trọn trong v1, code liền ba đợt, không dời sang update sau (Dương 09/12). Trước khi giao mỗi bước con, Opus rà phạm vi theo `kinh-nghiem-quyet-dinh.md` và đưa Dương ước token (`CLAUDE.md` "Thiết kế" bước 5). Chưa có số ước đáng tin: ước sau khi rà.

**Đợt 1: giao việc và deal** (rà phạm vi 09/12, Dương chốt). Việc, list của team và list cá nhân, thư mục, nhóm, đội ngũ; Inbox, Hôm nay, Việc của tôi, Tôi giao; dạng xem **Danh sách, Kanban, Lịch** (Ngày, N ngày, Tuần, Tháng) **kèm kéo thả** trên ba dạng này (Lịch làm, xin dời hạn khi kéo quá thời hạn, đổi trạng thái/nhóm trên Kanban; Dương giữ Lịch ở đợt 1); nhập nhanh có nhận diện, tag chung và riêng (một tầng); trạng thái, tick là xong, duyệt một lượt kèm Trả lại và cài đặt duyệt ba cấp, xin dời hạn, việc lặp, việc con, Họp; **đính kèm file thường** vào việc (kho file Module 0, chưa phiên bản); quyền mục 4 kèm việc riêng tư, bằng một hàm quyền xem dùng chung; ma trận phân quyền list **chỉ công tắc "Thấy việc của người khác"** (dữ liệu đủ cả ma trận; Dương chốt 09/12); dòng gắn, mục Việc ở ngăn chi tiết dòng, màn Việc theo deal, cột Việc tiếp theo, view "Chưa có việc tiếp theo"; bình luận chung; thông báo, nhắc hạn (tổng quát engine Module 6), bản tin, **Web Push**; **Onboarding thành lớp hiển thị** (sửa Module 9); `workspace.task.create`; MCP mục 10; chuyển giao; lịch sử trường; trang Nhân viên của tôi (tab Việc); điện thoại mục 9.8.

| Bước con | Nội dung | Ước (chưa đo) |
|---|---|---|
| 10A | Lõi việc (server): bảng `ws_*`, việc, việc con, Họp, trạng thái, riêng tư, hàm quyền xem, Inbox, list/thư mục/nhóm/đội ngũ, lịch sử trường, `workspace.task.create`, chuyển giao | 40–50M |
| 10B | Luồng giao việc (server): duyệt, xin dời hạn, việc lặp, nhận diện nhập nhanh, tag, đính kèm, thông báo, nhắc hạn, bản tin | 30–35M |
| 10C1 | Web lõi: Inbox, Hôm nay, Việc của tôi, Tôi giao, ngăn chi tiết việc, nhập nhanh, đính kèm, Nhân viên của tôi, 375px | 35–45M |
| 10C2 | Trang list; Danh sách, Kanban, Lịch kèm kéo thả | 25–35M |
| 10D | Dòng gắn, mục Việc ở ngăn chi tiết dòng, Việc theo deal, cột Việc tiếp theo (+ template, bù cột, view), bình luận chung | 30–35M |
| 10E | Onboarding thành lớp hiển thị (Module 9), cờ chỉ người thật tick, seed | 20–25M |
| 10F | Web Push, 6 tool MCP, OpenAPI, Bruno | 25–30M |
| 10G | Kiểm thử đợt 1 | 15–20M |
| | Tổng đợt 1 | khoảng 220–275M |

**Đợt 2: chất TickTick** (Dương 10/12: làm hết, không dời; bước con 10H–10P ở `progress.md`). Editor kiểu Notion (dùng chung với Knowledge), phiên bản nội dung, comment theo đoạn; custom field ba vùng; chuỗi duyệt bốn hành động, người duyệt mặc định; dạng xem Bảng, Gantt, Ma trận; kéo thả ở các dạng còn lại, menu chuột phải, chọn nhiều và thao tác hàng loạt, màn Xử lý Inbox, mục "Việc của người đã rời" ở Nhân viên của tôi; việc onboarding gắn form tự Xong khi nộp form; các ô còn lại của ma trận phân quyền list; Focus, Sticky, cửa sổ nổi; Ctrl+K, Summary, phím tắt; bộ lọc nâng cao, view đã lưu, tag nhiều tầng; mẫu list, áp mẫu vào deal; Workload (chưa trừ họp Google), tab Workload; trang Các list, cờ cần chú ý; nguồn chỉ số (mục 5.5).

**Đợt 3: tài liệu và Google.** Phiên bản file và trích văn bản ở Module 0; Tài liệu của list (tự gom, tìm trong nội dung, quyền riêng, chặn tải); Form tạo việc; nối Google (Calendar chỉ đọc, Drive picker, "Gắn vào deal" cho họp Google) — cần domain thật và Google Cloud project.

**Kiểm thử** (Dương chốt 09/12, `CLAUDE.md` "Test tối giản từ Stage 10"): bước con chỉ typecheck, lint, unit test phần vừa viết; **cuối mỗi đợt** e2e đúng phần của đợt và phần bị ảnh hưởng; **đóng v1** mới chạy vitest và e2e cả bộ một lần, load test (mục 12.2), lượt thử Claude Code với biên bản họp mẫu.

Mỗi đợt chia bước con hai agent Sonnet như mọi stage; kế hoạch bước con ghi vào `progress.md` khi bắt đầu đợt.

## 17. Thay đổi so với quy định đã chốt

Đã sửa các file dưới đây cùng commit với bản này (09/12), trừ dòng ghi "khi code".

| Quy định cũ | Đổi thành | File |
|---|---|---|
| `quy-dinh-chung.md`: hạn chế phụ thuộc Google; mục 8.2: khối [M] chỉ đọc, Leader/Manager không thấy lịch người khác (18/12) | Menu Lịch là ngoại lệ: Google giữ dữ liệu gốc, SoE là giao diện; sự kiện Google sửa được; lịch người khác xem theo chia sẻ của Google (trong SoE vẫn không ai thấy lịch người khác) | `quy-dinh-chung.md`, mục 8.3 |
| `quy-dinh-chung.md` Phạm vi: "Workspace làm gọn… Không thay thế công cụ cá nhân" | Workhub là nơi làm việc hằng ngày toàn năng, mạnh nhất ở việc theo deal | `quy-dinh-chung.md` |
| Module 1 mục 4.1: Leader xem được dữ liệu của người trong team | Ở Workhub: Leader thấy mọi việc công của nhân viên, không thấy việc riêng tư, không mở list không có tên; Manager cũng không thấy việc riêng tư; Admin không xem Workhub | Module 1 (ghi chú đầu file) |
| Module 1 mục 8: việc được giao chuyển sang người đích | Chi tiết mục 11; việc riêng tư, list cá nhân không chuyển | Module 1 |
| Module 1 mục 6.7, `ha-tang.md` mục 4: Google chỉ để đăng nhập, loại External | Thêm nối Google tuỳ chọn (Calendar `calendar.readonly`, Drive `drive.file`); ứng dụng Google chuyển sang loại **Internal** (mục 8.2) | `ha-tang.md` (khi code đợt 3) |
| Module 0 mục file: upload, hạn mức, thùng rác | Thêm phiên bản file và trích văn bản (thành phần chung) | Module 0 (khi code đợt 3) |
| Module 2: bộ kiểu cột cho Datahub và Form | Custom field của Workhub dùng chung bộ kiểu cột (tách thành phần dùng chung nếu cần); thêm kiểu cột hệ thống Việc tiếp theo, Hạn việc tiếp theo; bình luận cho mọi dòng | Module 2 (ghi chú đầu file) |
| Module 3: nguồn chỉ số là bảng Datahub | Thêm nguồn hệ thống "Việc" (chỉ việc công) | Module 3 (ghi chú đầu file) |
| Module 4: không gắn việc; cột "Việc tiếp theo" gõ tay, không trong template | Mục Việc và Bình luận ở ngăn chi tiết deal; template có Việc tiếp theo, Hạn việc tiếp theo (hệ thống điền); view "Chưa có việc tiếp theo"; màn Việc theo deal | Module 4 (ghi chú đầu file) |
| Module 5 mục 12: 7 tool chọn lọc | Thêm 6 tool Workhub (mục 10) | Module 5 (ghi chú đầu file) |
| Module 6 mục 14: Web Push dời; nhắc hạn chỉ cho Deals/KPI; bản tin "sau này: việc đến hạn (M10)" | Web Push làm ở Stage 10 cho mọi thông báo; nhắc hạn đọc thêm bảng việc; bản tin thêm mục Workhub; nhắc hẹn gắn việc, "Tạo thành việc" | Module 6 (ghi chú đầu file), `update_v1.2.md` |
| Module 7: form không tạo gì ngoài dòng phản hồi | Tuỳ chọn "Mỗi phiếu gửi tạo một việc" | Module 7 (ghi chú đầu file) |
| Module 8: Knowledge dùng Tiptap riêng | Editor kiểu Notion của Workhub làm thành gói dùng chung, Knowledge chuyển sang dùng (đợt 2) | Module 8 (ghi chú đầu file) |
| Module 9 mục 4, 9: Onboarding tự lưu hoàn thành, tự nhắc; "không làm sẵn gì ở Workspace" | Onboarding là lớp hiển thị; việc onboard là việc Workhub trong list "Onboarding – <tên>", cờ chỉ người thật tick | Module 9 (ghi chú đầu file) |
| `update_v1.2.md`: Web Push, bình luận theo dòng Datahub dời | Gỡ khỏi `update_v1.2.md`, làm ở Stage 10; thêm mục Module 10 cho phần dời (mục 15) | `update_v1.2.md` |
| `CLAUDE.md` bảng Stage: M10 cần 4, 6; thiết kế "Chưa" | Cần 0, 1, 2, 3, 4, 5, 6, 7, 9; "Đã chốt" | `CLAUDE.md` |

## 18. Câu hỏi còn mở

- Chưa còn câu nào (09/12). Google đã chốt Internal (mục 8.2), Workload dùng số Dương cho (mục 8.1), không có VPS nên load test theo mục 12.2.

