# Module 13 — Automation

**Đã chốt 12/12/2026** (Dương). Đề xuất và phản biện trong chat 11–12/12/2026. Nguồn tham khảo: Base Automation (`~/Downloads/for_working/Base Inc/knowledge/base-inc-app-automation-3.0.md`, ngoài repo), CNV CDP Automation (đọc từ bundle công khai của hub.cnvcdp.com), Goflow (`../Goflow`, kiến trúc và hiệu năng).

> Đổi bởi Module 13: Module 0 mục 19 (action không gồm thao tác lớn và nhóm cấm), Module 6 mục 6.6 (nhắc hạn Deal chuyển thành automation mẫu), quy định chung "Admin không có quyền nghiệp vụ" (ngoại lệ: sửa automation của Quản lý Deal). Chi tiết ở mục 14.

## 0. Quyết định chính

| # | Quyết định | Ai chốt |
|---|---|---|
| 1 | **Engine giữ luật, automation giữ quy trình.** Luật com, Won chỉ khi tiền về, trần % com, khoá kỳ, chốt kỳ, sinh Sổ com nằm ở engine, không lên canvas. Automation chỉ là lớp "khi có thêm mới / thay đổi / tới lịch thì làm gì đó" | Dương 12/12 |
| 2 | Kiểu luồng "trigger → chuỗi bước có điều kiện, rẽ nhánh, lặp, trì hoãn theo thời gian". Không có bước chờ người (chờ duyệt dùng chuỗi duyệt Workhub + trigger "việc được duyệt") | Dương 11/12 |
| 3 | Có canvas vẽ luồng; menu Automation là một chức năng bình thường cho mọi người | Dương 11–12/12 |
| 4 | Có node **JavaScript** cho việc node có sẵn không làm được (chạy trong hộp cách ly, mục 6.5) | Dương 12/12 |
| 5 | Không có node AI. Có thì làm sau | Dương 12/12 |
| 6 | Hai loại automation: **của Quản lý Deal** (mỗi cây một bộ, chỉ Admin hoặc chủ cây sửa) và **cá nhân** (ai cũng tạo trên dữ liệu của mình). Không có automation theo team | Dương 12/12 |
| 7 | Nhắc hạn Deal chuyển thành automation mẫu của cây | Dương 12/12 |
| 8 | Google Sheet bản đầu: người dùng tự viết Apps Script bắn vào webhook của automation, và automation gọi HTTP sang Apps Script. Node Google Sheet làm sau | Dương 12/12 (mục 12) |
| 9 | Nháp → Phát hành → Phiên bản; mỗi lượt chạy giữ đúng bản đã chạy (theo Base, không khoá cấu trúc kiểu CNV) | Opus |
| 10 | Làm trọn module một lần, không chia cầu BPM riêng | Dương 12/12 |

## 1. Mục đích và ranh giới

- Automation nối các module với nhau và với bên ngoài: Datahub, Quản lý Deal, Workhub, Form, Thông báo, hệ thống ngoài (BPM của Base, Google Sheet qua Apps Script, app khác qua HTTP/webhook).
- Mục tiêu dài hạn: quy trình đổi thì sửa canvas, không gọi người sửa code.
- **Câu kiểm** một việc có nên là automation: (a) là phản ứng sau một sự kiện hoặc theo lịch; (b) tắt nó hay nó lỗi thì số tiền và số liệu không sai; (c) mỗi cây hoặc mỗi người có thể muốn làm khác. Đủ ba điều thì là automation; còn lại ở engine.
- **Không làm bằng automation:** chốt kỳ, mở lại kỳ, điều chỉnh com, sinh Sổ com, đặt Won, sửa template cả cây/team, chuyển vai trò cột, chính sách com. Tham số (trọng số ghép tiền, ngưỡng BANT, ngưỡng màn chốt kỳ) là cài đặt, không phải node.

## 2. Quy trình một deal hiện tại và phần automation gánh

As-is (đọc code 12/12): Manager tạo deal tay → gán người tham gia và % → SoE cập nhật Status/BANT → Manager lập lịch đợt → tiền về, Manager dò UNC và xác nhận → đợt đầu thành Won, sinh Sổ com (engine) → cuối tháng chốt kỳ. Thủ công lặp lại: nhập deal từ phiếu, nhắc chia com, việc sau Won, dọn việc khi deal đóng, đón tiền về, đồng bộ ra ngoài.

| Bước | Ở đâu | Automation mẫu của cây (mục 9) |
|---|---|---|
| Deal vào từ BPM, form, Google Sheet, app ngoài | Automation | Webhook vào → ánh xạ trường → Upsert deal theo Mã ngoài → báo Manager |
| Deal mới chưa chia % com | Automation | Deal tạo, 1 ngày sau vẫn chưa chia → nhắc Manager |
| Deal đóng (Lost, Disqualified, Convert) | Automation | Đóng các việc đang mở của deal, báo Leader, bắn trạng thái ra ngoài |
| Won | Engine đặt Won; sau Won là automation | Áp mẫu list "Bàn giao sau Won" cho Leading, báo team |
| Trạng thái đổi → hệ thống ngoài | Automation | HTTP / webhook có ký |
| Tiền về | Xác nhận và sinh com ở engine; đón tiền về là automation | Webhook ngân hàng/Sheet → `payment.match_candidates` → đúng một đợt khớp mạnh thì `payment.confirm` (vẫn Tạm tính, phải "Đã kiểm" lúc chốt kỳ), còn lại tạo việc cho Manager |
| Nhắc hạn deal, nhắc đợt | Automation (đổi Module 6) | Hai automation mẫu thay hai quy tắc viết cứng trong `deal/due.ts` |
| Nhắc chốt kỳ, báo kỳ khoá/mở | Automation | Lịch / sự kiện |
| Chốt kỳ, điều chỉnh, Sổ com, trần %, khoá kỳ, Index, snapshot, BANT | Engine / công thức | Không |

## 3. Loại automation và quyền

| | Automation của Quản lý Deal | Automation cá nhân |
|---|---|---|
| Thuộc về | Cây (như key API của cây), không thuộc người | Người tạo |
| Ai tạo, sửa, phát hành, bật/tắt | **Admin** hoặc **chủ cây** (Manager gốc của cây) | Chủ |
| Ai xem | Admin, chủ cây | Chủ |
| Chạy bằng quyền | Quyền Manager của cây trên dữ liệu của cây (bảng template Deals, Đợt, Sổ com…, list Workhub của cây) | Quyền của chủ lúc chạy |
| Đổi Manager / chủ rời | Vẫn chạy (thuộc cây) | Tạm dừng, báo chủ; chuyển giao (Module 1) chuyển cùng datahub |

- **Ngoại lệ có chủ đích:** Admin sửa được automation của Quản lý Deal, dù Admin không có quyền nghiệp vụ (quy định chung). Hệ quả: qua automation Admin ghi gián tiếp được dữ liệu deal của cây. Bù lại: mọi lần sửa, phát hành, bật/tắt ghi audit và báo chủ cây.
- Mọi bước gọi qua executor chung (`OperationExecutor.execute`), actor `via = automation`, kèm `automationId`, `runId`, độ sâu chuỗi. Bước chịu đúng kiểm tra quyền, khoá kỳ, guard trạng thái, trần %, audit, lịch sử dòng như người thật. **Không bao giờ chạy kiểu `system: true`.**
- **Luật cứng:** thao tác có `aiAllowed: false`, thao tác lớn (Module 5 mục 3.4), nhóm cấm AI, việc `human_only` thì automation cũng không gọi được. Danh mục node không hiện các thao tác đó; publish-check chặn; executor chặn lần nữa.
- Việc riêng tư Workhub: trigger bỏ qua, node không đọc được.
- Lịch sử dòng và lịch sử việc hiện "Automation: <tên>".
- Giới hạn: mỗi người 20 automation cá nhân (Admin chỉnh); mỗi automation tối đa 60 node.

## 4. Màn hình

Menu trái **Automation** (mọi người dùng): Tổng quan · Cần xử lý (lượt lỗi, automation bị tạm dừng) · Lượt chạy · Automation (lọc: Của tôi / Quản lý Deal) · Mẫu · Kết nối.

Builder: tab **Luồng · Đã phát hành · Phiên bản · Lượt chạy · Cài đặt**; nút **Chạy thử · Phát hành**; trạng thái `Nháp` / `Đang chạy` / `Tạm dừng`.

- Canvas dọc tự xếp: TRIGGER → các bước → KẾT THÚC. Chèn bằng "+" giữa hai node; menu ⋯ của node: Đổi node · Nhân bản · Dán sau · Xoá. Điều kiện có hai nhánh "Đúng" / "Sai"; Lặp có nhánh "Mỗi phần tử" và "Xong". Bố cục vẫn tự xếp (không lưu toạ độ, không nối dây tay), nhưng thao tác mượt (Dương 17/12, đổi quy định 12/12): kéo một bước hoặc cả nhánh để đổi chỗ, thả vào khe "+" sáng lên; kéo loại bước từ khay trái thả vào khe; thẻ trượt về chỗ mới khi chèn/xoá/đổi chỗ; kéo nền để di chuyển, cuộn hai ngón/pinch để zoom, bản đồ thu nhỏ, gập nhánh; đường nối bo cong, chạy thử có chấm chạy dọc đường đã đi, rê vào đường nối hiện "+". Chi tiết: quyết định khi code 13J. Dùng React Flow (`@xyflow/react`, MIT) để vẽ, vị trí do bộ xếp tự tính.
- Panel phải 360px cấu hình node. Ô chọn datahub, bảng, cột, người, list, mẫu là ô chọn từ danh sách (chuẩn giao diện "chọn thay vì gõ"). Ô văn bản chèn biến bằng nút **Chèn biến** (chip). Ô giá trị đổi được giữa **Cố định** và **Công thức**.
- Cài đặt: chạy lại cho cùng bản ghi (cho / không), bỏ qua thay đổi do chính automation này gây ra (mặc định bật), chạy với dữ liệu nhập hàng loạt (mặc định tắt), trần lượt chạy mỗi giờ, báo lỗi (ngay, tối đa 1 lần/giờ).
- Lượt chạy: danh sách (lọc trạng thái, thời gian), chi tiết lượt mở canvas tô màu từng node, đầu vào/đầu ra từng bước, lỗi, nút **Chạy lại**.
- Kết nối: lưu khoá cho HTTP (API key ở header, Bearer, Basic), mã hoá ở server, chỉ nhập trên web, không bao giờ trả lại giá trị.
- Điện thoại: xem danh sách, lượt chạy, canvas chỉ xem.

## 5. Trigger

Trigger trả **dòng đầy đủ** (đọc theo quyền của automation) và với sửa thì có thêm `cũ → mới` của các cột đổi (đọc `row_history` cùng giao dịch, như thông báo đang làm).

| Nhóm | Trigger | Ghi chú |
|---|---|---|
| Dòng Datahub (gồm bảng template Deal) | Có dòng mới · Dòng thay đổi (chọn cột phải đổi) · Mới hoặc thay đổi · Dòng bị xoá | Điều kiện kèm; tuỳ chọn "chỉ khi chuyển từ không khớp sang khớp". Cột công thức đổi: nghe `datahub.formula.recalculated`, chỉ khi có automation nghe đúng cột đó; đợi tính xong (`consistent_after`) trước khi xét |
| Quản lý Deal | Deal đổi trạng thái (theo nghĩa open/won/lost/disqualified/converted/cancelled, không theo tên) · Tiền về đợt · Người tham gia đổi | Sự kiện mới `deal.status.changed` (mục 11) |
| Form | Có phiếu nộp | Sự kiện mới `form.response.submitted` |
| Workhub | Việc được tạo · Việc đổi trạng thái · Việc được duyệt / trả lại | Bỏ qua việc riêng tư |
| Theo thời gian | Mốc theo cột ngày (trước/sau N ngày/giờ) · Lịch định kỳ (ngày, tuần, tháng, giờ) | Mốc theo cột dùng engine lịch chung (`notification/due-engine.ts`): chống gửi trùng, chạy bù 24 giờ |
| Ngoài | Webhook vào (mục 7) | |
| Thủ công | Nút trên dòng · Chạy hàng loạt trên các dòng khớp bộ lọc (tối đa 1.000 dòng mỗi lần) | |

## 6. Node

### 6.1 Logic

Điều kiện (Đúng/Sai; giao diện lọc hoặc công thức) · Chỉ đi tiếp nếu · Lặp (danh sách hoặc số lần; tối đa 500 phần tử; danh sách rỗng đi thẳng "Xong") · Trì hoãn (phút → tháng, hoặc tới giờ cụ thể; tổng trì hoãn một lượt ≤ 30 ngày) · Đặt biến · Dừng.

### 6.2 Dữ liệu

Tìm một dòng · Tìm nhiều dòng (≤ 500) · Thêm dòng · Sửa dòng · Upsert dòng (theo cột Duy nhất) · Xoá dòng (xoá mềm). Tất cả qua `applyRowOps`.

### 6.3 Module

- **Quản lý Deal:** Upsert deal theo Mã ngoài (`deal.upsert`, kèm người tham gia theo email); Gợi ý ghép tiền về (`payment.match_candidates`); Xác nhận tiền về (`payment.confirm`, dòng ghi "Nguồn nhập: Automation", phải "Đã kiểm" khi chốt kỳ). Không có node đặt Won, chốt kỳ, điều chỉnh.
- **Workhub:** Tạo việc · Áp mẫu list vào dòng · Đổi trạng thái việc · Bình luận. Việc do automation tạo mang `source_module = automation` (không báo "được giao" từng việc; áp mẫu gom một thông báo).
- **Thông báo:** Gửi thông báo (người nhận: người cụ thể, người trong cột Người dùng, Leading của deal, Leader, Manager; nội dung có biến; người nhận không xem được cột thì phần đó thành "—", Module 6 mục 0).
- **Gọi thao tác:** chỉ các lệnh trong danh sách cho phép khai ở một chỗ trên server (`policy.ts` `AUTOMATION_OPERATIONS`), không phải mọi lệnh registry (Dương 17/12, đổi quy định 12/12; bảng giữ/loại ở quyết định khi code 13J-E). Lệnh ngoài danh sách không hiện, publish-check và executor chặn. Không gồm cấu hình/quản trị, xoá cấu trúc, đọc cho giao diện, lệnh trùng node riêng, và phần engine tiền com (snapshot, lịch thanh toán, chốt kỳ). Thêm thao tác = thêm vào danh sách; AI không sửa được danh sách. Form cấu hình sinh từ schema Zod của lệnh.

### 6.4 Ngoài

HTTP (GET/POST/PUT/PATCH/DELETE, header, body JSON/form, chọn Kết nối; ký HMAC tuỳ chọn; đầu ra khai bằng JSON mẫu) · Trả lời webhook (đặt mã và body trả về cho lượt webhook đồng bộ, mục 7).

### 6.5 JavaScript

- Hàm thuần: nhận `input` (các biến người dùng chọn) → trả JSON. Không mạng, không file, không hẹn giờ, không đọc DB.
- Chạy trong **QuickJS biên dịch WebAssembly** (`quickjs-emscripten`), trong pool `worker_threads` riêng của worker (2–4 luồng), không chạy trong luồng chính. Giới hạn: 1 giây mặc định (tối đa 5), bộ nhớ 32 MB, đầu ra ≤ 256 KB.
- Lý do chọn QuickJS/WASM: cách ly thật (`node:vm` không phải hộp cách ly); Base gặp lỗi "Timeout exceed" khi nhiều lượt JS chạy cùng lúc, nên tách pool và đặt giới hạn theo từng lượt.
- Đầu ra khai bằng JSON mẫu để bước sau chèn biến.

### 6.6 Biến và biểu thức

- Ô văn bản: chip biến `{<id node>.<đường dẫn>}` (lưu theo id node và mã cột, không theo tên).
- Ô điều kiện và ô giá trị chế độ Công thức: ngôn ngữ công thức Datahub (`packages/formula`), tham chiếu `[Tên bước.Trường]`; lưu dạng mã như công thức cột (`toStoredFormula`).
- Server trả danh mục node kèm schema đầu ra của từng node (sinh từ registry và cấu hình), giao diện dùng để dựng bộ chọn biến; ô chọn lấy lựa chọn từ server.

### 6.7 Lỗi từng bước

Mỗi node có "Khi lỗi": Dừng lượt (mặc định) · Bỏ qua và đi tiếp · Thử lại (tối đa 3 lần, giãn dần có ngẫu nhiên; chỉ cho node đọc, HTTP, JS; node ghi chỉ thử lại khi có khoá chống trùng).

## 7. Webhook vào

- Mỗi trigger webhook có URL riêng `/hooks/<mã>` và một secret (header `X-SoE-Secret` hoặc chữ ký HMAC `X-SoE-Signature`). Đổi secret được.
- Body JSON ≤ 1 MB; 60 lần/phút mỗi webhook; header `Idempotency-Key` (hoặc trường chọn trong body) chống chạy trùng.
- Mặc định trả **202** ngay kèm mã lượt và xử lý nền. Tuỳ chọn "đồng bộ" (đợi tối đa 10 giây, trả theo node Trả lời webhook) cho người gọi cần kết quả.
- Khai trường bằng dán JSON mẫu.

## 8. Engine

### 8.1 Dữ liệu

`automations` (loại cây/cá nhân, chủ hoặc cây, tên, trạng thái, cài đặt, bản phát hành hiện tại) · `automation_versions` (luồng JSON, số phiên bản, người phát hành) · `automation_runs` (bản chạy, trigger, khoá chống trùng duy nhất `(automation, trigger_key)`, trạng thái `queued/running/waiting/succeeded/failed/skipped/cancelled`, lý do, thời gian) · `automation_run_steps` (từng bước: trạng thái, đầu vào/đầu ra đã che và cắt 16 KB, thời gian, số lần thử) · `automation_connections` (khoá mã hoá bằng `auth/crypto.ts`) · `automation_webhooks`.

### 8.2 Luồng chạy

1. **Bộ khớp** là subscriber outbox (làn riêng `automation`), giữ trong bộ nhớ chỉ mục các trigger đang bật theo loại sự kiện + bảng; nạp lại khi phát hành/bật/tắt (qua sự kiện, không đệm 60 giây). Sự kiện không ai nghe thì bỏ ngay, không chạm DB.
2. Khớp thì **chỉ ghi một dòng `automation_runs`** (ON CONFLICT bỏ qua) và đẩy job pg-boss `automation-run`. Không chạy bước nào trong subscriber.
3. **Hàng đợi:** xếp hàng, không từ chối. Tối đa 4 lượt chạy đồng thời toàn hệ thống (cài đặt). Cùng automation + cùng bản ghi chạy tuần tự (khoá singleton) để trạng thái bắn ra ngoài đúng thứ tự.
4. **Bộ chạy** đọc phiên bản đã ghim của lượt, chạy từng node, **ghi từng bước ngay** (không đợi cuối lượt). Mỗi bước gọi lệnh qua executor với `Idempotency-Key = run:<id>:<node>:<lần lặp>`, nên worker chết giữa chừng chạy lại không ghi trùng.
5. **Trì hoãn:** lưu trạng thái lượt (`waiting`, node kế tiếp, biến), hẹn job pg-boss tới giờ; không giữ tài nguyên.
6. Worker khởi động: lượt `running` quá 10 phút → chạy tiếp từ bước chưa xong (nhờ khoá chống trùng).

### 8.3 Chống vòng lặp và quá tải

- Actor và outbox mang **độ sâu chuỗi**; lượt sinh ra từ thay đổi do automation gây ra có độ sâu +1; **tối đa 3**, vượt thì lượt `skipped` kèm lý do.
- Mặc định bỏ qua thay đổi do chính automation đó gây ra.
- Trần lượt chạy mỗi giờ mỗi automation (mặc định 1.000): vượt thì **tự tạm dừng** và báo chủ (lý do hiện ở Cần xử lý). Trần số bước mỗi lượt 1.000.
- Mặc định không chạy với thay đổi từ import hàng loạt.
- Deal ghi vào kỳ đã khoá: bước lỗi `period_locked`, không thử lại.

### 8.4 HTTP ra

Timeout 10 giây; phản hồi ≤ 1 MB; chặn địa chỉ nội bộ/loopback/link-local (kiểm sau khi phân giải tên miền và ở mỗi lần chuyển hướng, tối đa 3); Admin có công tắc tắt HTTP ra toàn hệ thống; dùng chung lớp này với nguồn "API bên ngoài" của Form (Module 7 mục 2.5) khi làm.

### 8.5 Chạy thử

- **Chạy thử cả luồng** trên một bản ghi mẫu (chọn dòng thật, hoặc dán JSON cho webhook): chạy trong **một transaction rồi rollback**. Đọc, ghi, thông báo nội bộ chạy thật để kiểm quyền và dữ liệu, rồi huỷ hết. HTTP ra **không gọi**, trả đầu ra mẫu đã khai; Trì hoãn bỏ qua; JS chạy thật.
- **Thử một node** dùng đầu ra của lần chạy thử gần nhất.
- Canvas tô màu kết quả từng node; không ghi `automation_runs` thật.

### 8.6 Phát hành

`publish-check`: trigger đủ cấu hình, mọi ô bắt buộc có giá trị, biến trỏ tới node phía trên, không node bị cấm, không vượt giới hạn. Phát hành tạo phiên bản mới; lượt đang chờ (Trì hoãn) chạy tiếp theo phiên bản cũ.

### 8.7 Lưu trữ và mục tiêu hiệu năng

- Giữ lượt chạy 30 ngày và tối đa 10.000 lượt mỗi automation; dọn theo lô hằng đêm. Lượt lỗi giữ tới khi xử lý hoặc 90 ngày.
- Mục tiêu (đo bằng load test, chưa hứa số): từ sự kiện tới lúc lượt bắt đầu p95 < 2 giây khi bình thường; dồn 5.000 lượt (ví dụ đổi trạng thái 5.000 deal) thì lệnh đọc/ghi của người dùng không chậm quá ngưỡng hiện có (Module 10 mục 12); không mất sự kiện.

## 9. Automation mẫu

- **Mẫu hệ thống của cây** (sinh cho mỗi cây, như template Deals): Nhắc ngày dự kiến chốt · Nhắc đợt thanh toán (thay hai quy tắc của `deal/due.ts`, giữ đúng mốc và người nhận đang cài) — **bật sẵn**; Deal mới chưa chia com → nhắc Manager · Won → áp mẫu "Bàn giao sau Won" · Deal đóng → đóng việc mở, báo Leader · Trạng thái deal → webhook ra · Tiền về từ webhook → ghép và xác nhận khi khớp duy nhất · Nhắc chốt kỳ — **tắt sẵn**, chủ cây bật và điền cấu hình.
- Chuyển nhắc hạn: migration chép cài đặt nhắc hạn đang có của từng cây sang hai automation mẫu; tắt quy tắc deal trong `due.ts` khi automation mẫu đã chạy. Bản tin buổi sáng giữ nguyên.
- **Thư viện mẫu** cho automation cá nhân: dòng mới ở bảng → thông báo; form nộp → tạo việc; mốc theo cột ngày → nhắc; Apps Script → webhook → thêm dòng.

## 10. JSON và AI

- Automation xuất/nhập JSON `soe-automation/1` (luồng, cài đặt; không kèm secret).
- AI (MCP) tạo và sửa **bản nháp** được; **phát hành, bật, nhập secret, sửa Kết nối: `aiAllowed: false`** (một automation sai ghi được hàng nghìn dòng).

## 11. Thay đổi ở module khác (engine)

- **Module 0:** actor/outbox thêm `chainDepth` (và `runId`); làn outbox `automation`; `via = automation` đi qua `checkAccess` và ai-gate với luật mục 3.
- **Module 2:** trigger đọc `cũ → mới` từ `row_history`; test DB đặt tên được qua biến môi trường (để chạy song song).
- **Module 4:** vai trò cột `ma_ngoai` cho Deals (thêm cột cho cây đang có), lệnh `deal.upsert` (theo `source` + `external_id`, người tham gia theo email, không đặt Won), sự kiện `deal.status.changed` theo `meaning`. Sửa thêm: công thức mặc định so tên trạng thái (`"Won"`) trong khi lệnh so nghĩa → ghi vào "Còn nợ", không làm trong module này.
- **Module 6:** nhắc hạn Deal thành automation mẫu (mục 9).
- **Module 7:** sự kiện `form.response.submitted`.
- **Module 10:** `source_module = automation`; trigger việc.

## 12. Google Sheet

- Bản đầu: Apps Script `onEdit`/hẹn giờ → `UrlFetchApp` bắn vào webhook automation; automation → node HTTP gọi Apps Script Web App (`doPost`). Hướng dẫn kèm script mẫu ở `docs/automation-google-sheet.md`. Không tốn công làm thêm.
- Node Google Sheet riêng làm sau: đã có kết nối Google của Workhub (`workspace/google/client.ts`), cần thêm quyền `spreadsheets`, node Đọc/Thêm/Sửa dòng, trigger "dòng mới" bằng hỏi định kỳ, và Google Cloud project của công ty (Dương lo). Ghi ở `update_v1.2.md`.

## 13. Không làm, để sau

| Việc | Lý do / khi nào |
|---|---|
| Node AI | Dương 12/12: sau này |
| Node Google Sheet, Gmail, Slack, Lark | Bản đầu đi qua webhook/HTTP |
| Chờ người duyệt trong luồng | Dùng chuỗi duyệt Workhub + trigger |
| Gộp nhánh (Merge), rẽ theo tỉ lệ (A/B) | Luồng hình cây đủ cho nhu cầu hiện có |
| Thư mục automation | Số automation còn ít |
| Kéo thả tự do trên canvas (lưu toạ độ, nối dây tay) | Luồng là cây, tự xếp không bao giờ rối; nối dây tay biến luồng thành đồ thị, phải sửa engine. Thay bằng tự xếp + kéo đổi chỗ, khay kéo thả, hiệu ứng (Dương 17/12) |

## 14. Đổi quy định đã chốt

| Quy định cũ | Đổi thành | Ảnh hưởng |
|---|---|---|
| Module 0 mục 19: action là mọi command | Mọi command trừ `aiAllowed: false`, thao tác lớn, nhóm cấm, `human_only` | Module 0 |
| Module 6 mục 6.6: nhắc hạn Deal không chuyển thành Automation | Nhắc hạn Deal là automation mẫu của cây | Module 6, `deal/due.ts` |
| Quy định chung: Admin không có quyền nghiệp vụ | Ngoại lệ: Admin sửa được automation của Quản lý Deal (có audit, báo chủ cây) | quy-dinh-chung |
| Quy định chung: hệ thống không tiêu thụ AI | Giữ nguyên (không có node AI) | — |

## 15. Chia bước con (rà phạm vi 12/12)

Mỗi bước con hai agent Sonnet (A/B). Test tối giản (`CLAUDE.md`). Làm trên worktree riêng nhánh `automation` tách từ `dev` (phiên giao diện V1 đang chạy song song trên `dev`), DB test riêng. Ước chưa đo.

| Bước | Nội dung | Ước |
|---|---|---|
| 13A | Engine server: bảng, lệnh CRUD/phát hành/phiên bản, bộ khớp outbox, hàng đợi, bộ chạy, ghi từng bước, chống vòng, trần, dọn; node logic, dữ liệu, thông báo, gọi thao tác; trigger dòng, lịch, thủ công; chạy thử rollback | 45–55M |
| 13B | Node và trigger còn lại server: webhook vào, HTTP + Kết nối + chặn địa chỉ nội bộ, JavaScript (QuickJS pool), Trì hoãn, Lặp; Deal (`ma_ngoai`, `deal.upsert`, `deal.status.changed`), Form, Workhub, mốc theo cột ngày; automation mẫu + chuyển nhắc hạn | 45–55M |
| 13C | Web: menu, danh sách, builder canvas, panel cấu hình từ danh mục node, chèn biến, chạy thử, phát hành, phiên bản, cài đặt | 45–55M |
| 13D | Web: lượt chạy, chi tiết lượt, Cần xử lý, Kết nối, webhook, mẫu; tài liệu Apps Script | 25–35M |
| 13E | Kiểm thử: e2e automation, load test hàng đợi, Bruno | 20–30M |

## 16. Trigger theo ứng dụng và Google Sheet (Dương duyệt 18/12/2026, v1.2; thay dòng "Node Google Sheet" ở mục 12, 13)

### 16.1 Chọn trigger theo ứng dụng

- Màn chọn trigger (hộp Tạo automation và đổi trigger trong builder) đi theo **ứng dụng → sự kiện**, cùng kiểu với màn chọn hành động. Ứng dụng: Datahub (dòng mới, thay đổi, mới hoặc thay đổi, bị xoá, trước hoặc sau ngày đã chọn), Google Sheet (có dòng mới), Quản lý Deal, Workhub, Form. Nhóm riêng "Khác": Lịch định kỳ, Webhook vào, Chạy tay.
- Không gộp thành một trigger "Có dòng mới" đổi được nguồn: Game, Workhub không có "dòng", và cấu hình mỗi nguồn khác nhau (Dương đồng ý 18/12).
- Server khai `app` ngay ở danh mục node (`node-catalog.ts`); web chỉ đọc, không tự suy từ tên kiểu. Thêm ứng dụng sau này (Game) = khai thêm node. Kiểu node đang có giữ nguyên tên, automation đang chạy không đổi.

### 16.2 File Google Sheet và quyền

- Chọn file bằng Google Picker (quyền `drive.file` sẵn có, không xin thêm). Mỗi file đã chọn là một bản ghi "nguồn Sheet" theo mẫu khoá API (`connections.ts`): người chọn, mã file, tên, phạm vi (automation cá nhân của người đó, hoặc cây Quản lý Deal). Node chỉ giữ mã bản ghi; token Google không bao giờ ra web hay vào JSON.
- Chạy bằng tài khoản Google của NGƯỜI CHỌN FILE. Server tự ghi người chọn từ phiên đăng nhập, không nhận từ client; nhập JSON, nhân bản, chuyển người khác không mượn được file của người khác: phải chọn lại.
- Người đó ngắt Google, bị khoá tài khoản, hoặc mất quyền file: lượt lỗi có câu rõ, trigger dừng, báo qua "Cần xử lý" một lần.
- Trang tính nhớ theo mã (`sheetId`), đổi tên vẫn chạy. Dòng 1 là tên cột; cột tham chiếu theo tên; tên trống thì bỏ qua, trùng tên thì báo khi phát hành.
- Lệnh chọn file cấm AI như các lệnh nối Google.

### 16.3 Ba hành động

- **Tìm dòng:** một cột bằng một giá trị, trả dòng đầu tiên khớp, `found`, số dòng khớp và các cột. Không thấy không phải lỗi.
- **Thêm dòng:** thêm vào cuối, điền theo cột.
- **Sửa dòng:** tìm theo cột khoá rồi sửa các cột đã chọn, cột khác giữ nguyên. Không thấy: lỗi. Nhiều hơn một dòng khớp: lỗi, không sửa dòng nào. Không sửa theo số dòng vì dòng dễ bị xê dịch.
- Không có Xoá dòng (Dương 18/12).
- Ghi giá trị: chữ luôn ghi thành chữ (số điện thoại giữ số 0 đầu, chữ bắt đầu bằng "=" không thành công thức); số, ngày, đúng/sai ghi đúng kiểu.
- Thêm dòng không tự thử lại khi không rõ Google đã ghi chưa (tránh thêm hai lần); Google từ chối rõ ràng (quá nhịp, 503) thì thử lại theo luật chung.
- Giới hạn đọc: 20.000 dòng, 100 cột mỗi trang tính; quá thì báo lỗi rõ.

### 16.4 Trigger "Có dòng mới"

- Hỏi 5 phút một lần, rải đều giữa các automation, gộp khi nhiều automation cùng một file và người chọn. Chỉ dòng thêm ở CUỐI; không bắt sửa dòng cũ hay chèn giữa.
- Lúc phát hành hoặc bật lại: lấy mốc ở cuối sheet hiện tại, không chạy cho dòng có sẵn.
- Dòng đang gõ dở: thấy dòng mới thì đọc lại sau khoảng 1 phút, dòng không đổi mới chạy; còn đổi thì để lần hỏi sau.
- Xoá bớt dòng ở trên làm sheet ngắn lại: hạ mốc theo, không chạy lại dòng cũ. Mỗi lần hỏi tối đa 100 dòng mỗi automation, còn lại để lần sau. Một dòng không chạy hai lần khi hai worker cùng hỏi.
- Đầu ra: các cột của dòng, số dòng. Có ô "Điều kiện" như trigger Datahub nếu dùng lại được bộ lọc, không thì dùng bước Điều kiện.

### 16.5 Bước con

- **13K-S1 (server):** danh mục theo ứng dụng, nguồn Sheet, ba hành động, trigger, test bằng Google giả. **13K-S2 (web):** màn chọn theo ứng dụng, chọn file và trang tính, chọn cột, e2e.
