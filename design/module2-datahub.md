# Module 2 — Datahub

> Trạng thái: **Đã chốt** · 18/11/2026
> Đổi bởi [Module 10](module10-workspace.md) (chốt 09/12/2026): Bình luận cho mọi dòng (Module 10 mục 6); mục Việc ở ngăn chi tiết dòng (mục 5.1); kiểu cột hệ thống **Việc tiếp theo**, **Hạn việc tiếp theo** (mục 5.1); custom field của Workhub dùng chung bộ kiểu cột (mục 3.3).
> Phụ thuộc: [Module 0](module0-nen-tang.md) (registry, lịch sử dòng, bộ lọc, keyset, outbox, thùng rác), [Module 1](module1-tai-khoan-phan-quyen.md) (chủ sở hữu, chia sẻ, phạm vi dữ liệu).
> **Sửa 19/11/2026 (Dương chốt, theo Module 4):** chia sẻ thống nhất cho mọi bảng: thành viên Xem/Sửa, **khoá phân chia** bật/tắt, cho phép sửa theo từng cột, ô Người dùng chỉ nhận thành viên (mục 4, 10). Code ở bước con đầu của Stage 4.
> Để module sau: Dashboard (Module 3); bảng Deals và ba nguồn cột (Module 4); MCP (Module 5); Form ghi vào bảng (Module 7).

Datahub là linh hồn của hệ thống: mọi dữ liệu người dùng tự định nghĩa đều nằm ở đây, mọi API gọi đến hay mang đi đều là "Datahub A – Bảng 1 của User X".

## 1. Khái niệm

| Khái niệm | Tương đương | Ghi chú |
|---|---|---|
| Datahub | Một file Google Sheets / một Base trong Lark | Thuộc về một người |
| Bảng | Một sheet | Một datahub có nhiều bảng |
| Cột | Field có kiểu | Công thức áp cho cả cột |
| Dòng | Record | Có `id` riêng, không đổi |
| View | View của Lark Base | Cách nhìn một bảng: lọc, sắp xếp, nhóm, ẩn/cố định cột, độ rộng cột. **Tự lưu** |

Quản lý Deal là chức năng riêng chạy trên engine này, **không** tính vào giới hạn datahub.

## 2. Tên

- **Tên datahub không trùng** trong các datahub của cùng một chủ.
- **Tên bảng không trùng** trong cùng một datahub.
- **Tên cột không trùng** trong cùng một bảng.
- So trùng không phân biệt hoa thường, bỏ khoảng trắng thừa ở đầu và cuối (`Doanh thu` trùng `doanh thu `).
- Tên không được chứa `[` và `]`, vì hai ký tự này dùng trong cú pháp công thức. Độ dài 1–100 ký tự.
- Datahub được người khác chia sẻ cho mình có thể trùng tên với datahub của mình. Danh sách hiển thị kèm tên chủ. Không có nhập nhằng trong công thức, vì công thức không được dùng datahub của người khác.

Lý do: khi viết công thức `[Datahub B].[Thanh toán].[Số tiền]`, mỗi tên phải chỉ đúng một đối tượng, giống tên file trong một thư mục.

## 3. Cách lưu

- Mọi dòng của mọi bảng nằm chung bảng `dh_rows`. Các trường của một dòng:
  - `id`: UUIDv7.
  - `row_no`: số thứ tự dễ đọc theo bảng, ví dụ `#1024`.
  - `data`: giá trị lưu trong JSONB, theo **mã cột cố định** (không theo tên). Đổi tên cột không ảnh hưởng dữ liệu hay công thức.
  - Các cột chuẩn của Module 0.
- **Kết quả công thức được tính sẵn và lưu vào database** cùng dòng (mục 6.5). Mở bảng, lọc, sắp xếp, xuất file, gọi API đều đọc giá trị đã lưu.
- Cột chữ được gom vào một trường tìm kiếm, có index trigram và không phân biệt dấu.
- Cột hay bị lọc hoặc sắp xếp trên bảng lớn được tự tạo index (Module 0 mục 6.2).
- **Xuất bằng một câu SQL:** mỗi bảng có một view tự sinh trong schema `dh_views`, tên cột đúng tên người dùng đặt. Ví dụ: `SELECT * FROM dh_views."linh.nguyen – Theo dõi lead – Bảng 1";`. Đổi cấu trúc bảng thì worker sinh lại view. Chỉ tài khoản database quản trị đọc được schema này.
- **Hai nguồn cột** (để Module 4 dùng): cột lưu trong `data` (mặc định); giá trị riêng theo từng người (cột cá nhân). Engine đọc, ghi, lọc, sắp xếp, tính công thức như nhau với cả hai nguồn. (Sửa 19/11/2026: bỏ nguồn "cột thật của bảng hệ thống". Bảng Deals và mọi bảng template của Module 4 cũng lưu ở `dh_rows`; chức năng lõi tìm cột theo vai trò cột, Module 4 mục 3.5, 3.7.)

## 4. Kiểu cột

| Nhóm | Kiểu |
|---|---|
| Cơ bản | Văn bản, Văn bản dài, Số, Tiền (VND), Phần trăm, Ngày, Ngày giờ, Checkbox, Đánh giá (sao) |
| Lựa chọn | Một lựa chọn, Nhiều lựa chọn. Mỗi lựa chọn có màu và **thứ tự** do người dùng sắp |
| Liên hệ | Người dùng, Email, Điện thoại, URL |
| File | Đính kèm |
| Liên kết | Liên kết dòng (sang bảng khác của cùng chủ), Lookup (kéo một cột qua liên kết), Rollup (tổng hợp qua liên kết) |
| Tính toán | Công thức, Số tự tăng |
| Hệ thống | Mã dòng, Ngày tạo, Người tạo, Ngày sửa, Người sửa, **Ngày sửa của cột…** (chọn 1–5 cột theo dõi; như `LAST_MODIFIED_TIME({Cột})` của Airtable; Dương chốt 19/11/2026) |

- Thuộc tính cột: bắt buộc, duy nhất, giá trị mặc định, mô tả, định dạng hiển thị (số chữ số thập phân, dấu phân cách, đơn vị), **cho phép sửa** (mục 10).
- **Ô Người dùng chỉ nhận thành viên của bảng** (chủ bảng và người trong danh sách chia sẻ, mục 10). Ô chọn chỉ gợi ý những người này. Muốn tag người mới thì chủ thêm người đó vào danh sách chia sẻ trước. API, MCP, import, form ghi người ngoài danh sách thì nhận lỗi có cấu trúc.
- Server kiểm tra giá trị theo kiểu ở **mọi kênh** (web, API, MCP, import, form).
- Đổi kiểu cột: hệ thống chuyển đổi giá trị nếu được. Giá trị nào không chuyển được thì báo trước khi làm, và lưu lại trong lịch sử để khôi phục.

## 5. View (theo kiểu Lark Base)

### 5.1 Chức năng

- Các view là các tab trên đầu bảng. Thêm, đổi tên, sao chép, xoá, kéo đổi thứ tự.
- Thanh công cụ: **Lọc**, **Sắp xếp**, **Nhóm**, **Ẩn cột**, **Chiều cao dòng**, **Tô màu theo điều kiện**.
- **Độ rộng cột:** kéo mép tiêu đề.
- **Cố định cột:** kéo vạch cố định, hoặc chọn "Cố định đến cột này". Các cột bên trái đứng yên khi cuộn ngang.
- Kéo tiêu đề để đổi thứ tự cột trong view.
- **Lọc theo điều kiện:** nhiều điều kiện, chọn "thoả tất cả" hoặc "thoả một trong", có nhóm lồng nhau. Dùng cú pháp lọc của Module 0, có toán tử ngày tương đối (tháng này, quý trước, 30 ngày qua…).
- **Sắp xếp nhiều cấp:** ví dụ theo Ưu tiên, rồi theo Hạn việc tiếp theo, rồi theo Doanh thu.
- Nhóm theo một hoặc nhiều cột, có dòng tổng của mỗi nhóm (đếm, tổng, trung bình…).
  - **Thu gọn tất cả** (Dương chốt 19/11/2026): một nút thu mọi nhóm, chỉ còn dòng nhóm (giá trị cột nhóm, số dòng, các ô tổng), thành một bảng tổng hợp. Trạng thái thu gọn (tất cả, hoặc từng nhóm) **lưu vào view** như lọc, sắp xếp. Mỗi cột một phép tính như Lark Base; không làm loại view riêng.
  - **Xuất theo dạng đang xem:** view đang thu gọn tất cả thì XLSX/CSV xuất các dòng nhóm (cột nhóm, số dòng, ô tổng, giữ thứ tự nhóm lồng nhau), không xuất dòng chi tiết; hộp thoại xuất cho chọn "Dòng nhóm" hoặc "Mọi dòng". Ví dụ nhóm Sổ com theo Người, thu gọn, xuất bảng com tháng.
  - Dòng tổng và xuất tổng hợp chỉ tính trên dòng người xem thấy (mục 10).
- Bản đầu chỉ có **dạng bảng**. Kanban và Lịch làm ở giai đoạn làm đẹp.

### 5.2 Tự lưu

Mọi thay đổi trên view được lưu ngay, không có nút "Lưu": lọc, sắp xếp, nhóm, ẩn cột, độ rộng, cố định, thứ tự cột, tô màu. Lần sau mở lại thấy đúng như lúc rời đi.

| Ai đổi view | Lưu vào đâu |
|---|---|
| Chủ bảng, trên view chung | View chung, mọi người thấy |
| Người khác (được chia sẻ), trên view chung | **Bản riêng của người đó**, đè lên view chung. Không ảnh hưởng ai. Có nút "Về mặc định" |
| Bất kỳ ai, trên view cá nhân | View cá nhân của người đó |

Bảng cũng nhớ view cuối cùng mỗi người đã mở.

### 5.3 Sắp xếp theo điều kiện

Đây là nền cho việc sắp xếp deal theo BANT (Module 4 dùng lại):

- **Theo thứ tự lựa chọn:** cột Một lựa chọn sắp theo thứ tự người dùng đã xếp các lựa chọn, không theo chữ cái. Ví dụ `P1 – Ưu tiên cao` → `P2` → `P3` → `Chưa đủ dữ liệu` → `Không đánh giá`.
- **Theo cột công thức:** muốn sắp theo một quy tắc phức tạp thì tạo cột công thức (có thể ẩn) rồi sắp theo cột đó. Ví dụ điểm ưu tiên kết hợp BANT, hạn chốt và doanh thu.
- **Vị trí ô trống:** chọn ô trống nằm đầu hay cuối.
- Sắp xếp nhiều cấp kết hợp được với cả hai kiểu trên.

Ví dụ view "Ưu tiên hôm nay" của Deals: lọc deal đang theo dõi, sắp theo `Mức ưu tiên (BANT)` (thứ tự lựa chọn) rồi theo `Hạn việc tiếp theo` (tăng dần, ô trống cuối).

### 5.4 Lọc theo thời gian

Bổ sung ngày 18/11/2026 theo yêu cầu của Dương, làm ở phần 2C.

- Mỗi bảng có ô **Thời gian** cố định trên thanh công cụ, cạnh nút Lọc. Không cần mở hộp lọc điều kiện.
- Chọn cột ngày để lọc: mọi cột Ngày, Ngày giờ, kể cả Ngày tạo, Ngày sửa. Mặc định là cột ngày đầu tiên của bảng. Bảng không có cột ngày thì ẩn ô này.
- Chọn được nhiều cột ngày cùng lúc, nghĩa là "một trong các cột rơi vào khoảng". Ví dụ ngày nhận **hoặc** ngày chốt.
- Khoảng có sẵn: Hôm nay, Tuần này, Tuần trước, Tháng này, Tháng trước, Quý này, Quý trước, Năm nay, Năm trước, N ngày qua, Từ ngày – đến ngày.
- Chọn được một kỳ cụ thể (tháng, quý hoặc năm), có nút ‹ › để lùi hoặc tiến một kỳ.
- Khoảng tương đối tự trôi theo ngày hiện tại ("Tháng này" sang tháng sau là tháng mới). Kỳ cụ thể đứng yên.
- Kết hợp **và** với bộ lọc điều kiện. Khoảng đang lọc hiện thành chip trên đầu bảng, bấm × để bỏ. Số dòng và dòng tổng của nhóm tính theo khoảng đang lọc.
- Tự lưu vào view như mọi thiết lập khác (mục 5.2), trong `config.time_filter`.
- Server dịch thành cú pháp lọc của Module 0: `between` và toán tử ngày tương đối, theo giờ Việt Nam, tuần bắt đầu thứ Hai, quý theo cài đặt năm tài chính.
- API và MCP gửi `time_filter` cùng `filter`, hoặc dùng thẳng toán tử ngày trong `filter`.
- Cột ngày hay bị lọc được tự tạo index như mục 3.
- Dashboard đã có khoảng thời gian trong bộ lọc chung (Module 3 mục 8). Quản lý Deal có thanh chọn kỳ dùng chung (Module 4 mục 11a).

## 6. Công thức

### 6.1 Cú pháp

```
=IF([Doanh thu] > 1000000000, "Trên 1 tỷ", "Dưới 1 tỷ")              ← cùng bảng
=XLOOKUP([Mã KH], [Khách hàng].[Mã], [Khách hàng].[Tên])            ← bảng khác, cùng datahub
=SUMIFS([Datahub B].[Thanh toán].[Số tiền],
        [Datahub B].[Thanh toán].[Mã deal], [Mã deal])              ← datahub khác, cùng chủ
```

- `[Cột]` là giá trị của dòng hiện tại. `[Bảng].[Cột]` và `[Datahub].[Bảng].[Cột]` là cả cột của bảng đó, dùng trong các hàm tra cứu và tổng hợp.
- Khi lưu, tên được đổi thành mã. Đổi tên thì công thức tự hiện tên mới.
- **Chữ trong công thức không đổi theo:** so sánh với tên lựa chọn (`[Status]="Won"`) là so chữ. Đổi tên lựa chọn thì hộp thoại liệt kê các công thức so cột đó với tên cũ và mặc định cập nhật cả chúng; bỏ chọn thì cảnh báo công thức sẽ ra sai im lặng (không báo lỗi). Áp dụng cả chỉ số, bộ lọc view lưu theo tên.
- Không có tham chiếu ô kiểu `A1`, không có công thức theo từng ô.

### 6.2 Hàm (khoảng 100)

| Nhóm | Hàm |
|---|---|
| Logic | IF, IFS, SWITCH, AND, OR, NOT, XOR, IFERROR, IFNA, ISBLANK, ISNUMBER, ISTEXT, ISERROR |
| Toán | SUM, PRODUCT, SUMPRODUCT, ROUND, ROUNDUP, ROUNDDOWN, INT, ABS, MOD, POWER, SQRT, CEILING, FLOOR, LOG, EXP |
| Thống kê | COUNT, COUNTA, COUNTBLANK, COUNTIF, COUNTIFS, SUMIF, SUMIFS, AVERAGE, AVERAGEIF, AVERAGEIFS, MIN, MAX, MINIFS, MAXIFS, MEDIAN, PERCENTILE, QUARTILE, STDEV, MODE, RANK, LARGE, SMALL, COUNTUNIQUE |
| Chuỗi | CONCAT, TEXTJOIN, LEFT, RIGHT, MID, LEN, LOWER, UPPER, PROPER, TRIM, SUBSTITUTE, REPLACE, FIND, SEARCH, TEXT, VALUE, REGEXMATCH, REGEXEXTRACT, REGEXREPLACE |
| Ngày | TODAY, NOW, DATE, DATEVALUE, YEAR, MONTH, DAY, QUARTER, WEEKDAY, WEEKNUM, EOMONTH, EDATE, DATEDIF, DAYS, NETWORKDAYS, WORKDAY |
| Tra cứu | XLOOKUP, VLOOKUP, INDEX, MATCH, XMATCH, FILTER, UNIQUE, SORT |
| Thông tin dòng | ROW_ID, ROW_NO, CREATED_TIME, MODIFIED_TIME |
| Người xem (Dương chốt 22/11/2026) | ME, ISME, ATTR, INSCOPE, ATTRSUM |

- Mọi công thức trong file deal mẫu (COUNTIFS, SUMIFS, DATEDIF, IFS, EOMONTH, ROUNDUP…) phải chạy được. Golden test kiểm việc này.
- Toán tử: `+ - * / ^ &`, so sánh `= <> < <= > >=`, điều kiện dạng chuỗi kiểu Excel (`">="&[Ngày]`, `"POD*"` có ký tự đại diện).
- **Hàm người xem** (Dương chốt 22/11/2026). Mục đích: bảng linh hoạt, Manager đổi cách bố trí cột (một cột Người tham gia có thuộc tính, hai cột Leading/Associate, bốn cột người và %) mà không phải sửa code.
  - `ME()`: người đang xem. Chủ bảng là chủ; người được chia sẻ là chính họ; export, API, MCP, dashboard là người gọi.
  - `ISME(ô Người dùng)`: có/không, người xem có nằm trong ô đó không.
  - `ATTR(ô Người dùng có thuộc tính, người, "tên thuộc tính")`: thuộc tính của một người trong ô. Ví dụ `ATTR([Người tham gia], ME(), "% com")`. Người không có trong ô thì trống.
  - Cột dùng `ME()` hoặc `ISME()` (trực tiếp hay qua cột khác) là **cột phụ thuộc người xem**, cùng loại với cột đọc dòng bảng có khoá phân chia hay cột mỗi người một giá trị (mục 10). Hệ thống tự suy ra, tính và lưu theo người như các cột đó.
  - `INSCOPE(ô Người dùng)`: có/không, ô có người nằm trong phạm vi của người xem (chính họ và cấp dưới: team của Leader, cây của Manager).
  - `ATTRSUM(ô Người dùng có thuộc tính, "thuộc tính", ["của tôi"])`: tổng thuộc tính số của những người trong ô. Bỏ đối số thứ ba: cộng mọi người trong ô, không phụ thuộc người xem. `"của tôi"`: chỉ cộng người trong phạm vi của người xem (cột phụ thuộc người xem).
  - Ví dụ bốn cột: `% com của tôi = IF([Leading] = ME(), [Leading %], IF([Associate] = ME(), [Associate %], 0))`.

### 6.3 Trình soạn công thức

- Gõ `[` thì gợi ý datahub, bảng, cột. Gõ tên hàm thì gợi ý hàm và hiện cú pháp, tham số đang nhập được tô đậm.
- Mỗi hàm có mô tả tiếng Việt ngắn và một ví dụ.
- **Xem trước kết quả trên 5 dòng đầu** ngay khi gõ.
- Lỗi tô đỏ đúng chỗ, kèm câu giải thích dễ hiểu.
- Kiểu kết quả (số, tiền, ngày, chữ…) được tự nhận biết, người dùng đổi được định dạng hiển thị.
- **Thư viện công thức mẫu**: phân loại deal size, số ngày cycle, quý của ngày chốt, com theo bảng tra, tra cứu từ bảng khác, đếm theo điều kiện… Bấm là chèn, sửa tên cột cho phù hợp.

Engine công thức (`packages/formula`) chạy được cả trong trình duyệt (xem trước) và ở server (tính thật). Kết quả của server là kết quả chính thức.

### 6.4 Luật phân quyền

- Công thức chỉ được tham chiếu bảng thuộc datahub **cùng chủ** với bảng chứa công thức. Kiểm tra khi lưu và mỗi lần tính.
- Bảng hay datahub được người khác chia sẻ **không** dùng được trong công thức.
- Vi phạm thì báo `#PERM!`.

### 6.5 Lưu và tính lại

Giá trị công thức **luôn được tính sẵn và lưu trong database**, không tính lúc mở bảng.

| Khi nào | Ai tính | Bao lâu |
|---|---|---|
| Sửa một dòng, công thức chỉ dùng cột cùng dòng | API, ngay trong lúc lưu dòng | Tức thì |
| Bảng nguồn ở bảng/datahub khác thay đổi | Worker tính lại các cột phụ thuộc rồi lưu | Vài giây. Ô đang chờ hiện biểu tượng "đang tính" |
| Tạo hoặc sửa công thức | Worker tính lại cả cột | Có thanh tiến độ |
| Công thức có `TODAY()` | Worker tính lại lúc 00:05 mỗi ngày (giờ Việt Nam), kéo theo mọi cột phụ thuộc | Vài giây đến vài phút |
| Công thức có `NOW()` | Worker tính lại **mỗi giờ** | — |

Ghi chú về hàm theo thời gian:

- Trong vài phút đầu ngày, trước khi job 00:05 chạy xong, ô có `TODAY()` còn giữ giá trị hôm qua. Ô đó hiện biểu tượng "đang tính" cho đến khi xong.
- Lọc theo ngày tương đối ("tháng này", "30 ngày qua", "quá hạn") **không** dùng giá trị lưu sẵn mà tính ngay lúc truy vấn, nên luôn đúng theo giờ hiện tại. Phần lớn nhu cầu kiểu "deal nào quá hạn" nên dùng bộ lọc, không cần cột công thức `TODAY()`.
- Server khởi động lại sau khi bỏ lỡ lịch 00:05 thì job chạy bù ngay khi worker lên.

- Mỗi lần tính lại, giá trị mới được **ghi đè vào database**. Ô có giá trị không đổi thì bỏ qua, không ghi.
- Ghi do tính lại **không** tạo bản ghi trong lịch sử dòng, không ghi nhật ký, không đổi `version` và "Ngày sửa" của dòng. Lịch sử chỉ ghi dữ liệu do người, API hay form nhập vào, vì giá trị công thức luôn tính lại được từ dữ liệu đó. Nếu không làm vậy, riêng cột `TODAY()` trên 10.000 deal sẽ sinh 10.000 bản lịch sử mỗi ngày.
- Bảng đang mở vẫn nhận tín hiệu SSE khi ô công thức đổi giá trị.
- Vòng lặp (A dùng B, B dùng A) bị chặn ngay khi lưu công thức.
- Lỗi hiện giống Excel: `#DIV/0!`, `#N/A`, `#VALUE!`, `#REF!` (cột/bảng bị xoá), `#CYCLE!`, `#PERM!`.

### 6.6 Bảng lớn

- Hàm tra cứu và tổng hợp có điều kiện bằng (`XLOOKUP`, `SUMIFS`, `COUNTIFS`… với điều kiện `=`) được dịch thành **một câu SQL gom nhóm cho cả cột**, không lặp từng dòng. Mục tiêu: 100.000 × 100.000 dòng tính xong trong vài giây.
- Điều kiện không dịch được sang SQL (regex, so sánh chuỗi phức tạp) chỉ dùng được khi bảng nguồn ≤ 20.000 dòng. Vượt ngưỡng thì báo lúc lưu công thức.

### 6.7 Tính lại theo phần, nhật ký thay đổi, đợi tính xong

*Chốt 18/11/2026, thay quyết định "tính lại cả cột khi nguồn đổi" của 2B. Lý do: chuẩn bị cho Automation (đọc đúng dòng đổi, không đọc số cũ) và để sửa một dòng nguồn không phải tính lại 100.000 dòng.*

**Tính lại theo phần.** Khi nguồn đổi, worker chỉ tính lại những dòng có thể bị ảnh hưởng:

| Loại phụ thuộc | Cách tìm dòng bị ảnh hưởng |
|---|---|
| Công thức chỉ dùng cột cùng dòng | Như 2B: tính ngay trong lúc lưu dòng |
| Liên kết, lookup, rollup | Tra ngược bằng **index GIN trên `dh_rows`** cho từng cột Liên kết (chỉ trên dòng của bảng đó, tạo khi thêm cột, bỏ khi xoá cột). Không có bảng nối riêng: ô Liên kết trong `dh_rows` là nguồn duy nhất |
| Hàm gom nhóm điều kiện bằng (`SUMIFS`, `COUNTIFS`, `XLOOKUP`…), phía dòng hiện tại là một cột | Lấy **khoá cũ và khoá mới** của các dòng nguồn vừa đổi (kể cả thêm, xoá, khôi phục); chỉ tính lại các nhóm đó và chỉ cập nhật dòng có khoá thuộc các nhóm đó |
| Chuỗi phụ thuộc (B đọc A) | Danh sách thay đổi của A là đầu vào thay đổi của B |
| Điều kiện có toán tử/ký tự đại diện, phía dòng hiện tại là biểu thức, duyệt từng dòng, tạo/sửa công thức, `TODAY()`/`NOW()`, đổi kiểu cột, import lớn | Tính cả cột |

- Phần bị ảnh hưởng vượt khoảng 20% số dòng của bảng thì tính cả cột (rẻ hơn).
- Hàm tổng cả cột không điều kiện tính một lần nhưng mọi dòng đổi theo; con số chung của cả bảng nên đặt ở Metric (Module 3). Thư viện công thức mẫu (2C) hướng dẫn tạo cột trung gian `[Mã]&"-"&[Năm]` thay cho biểu thức ở phía dòng hiện tại.
- Thay đổi chờ tính được **cộng dồn** vào một hàng đợi (một bảng dùng chung cho cả hệ thống, tính xong thì xoá); một cột chỉ chạy một lần cho cả đợt.
- Worker tính **song song** nhiều cột độc lập (mặc định 2, Admin chỉnh trong cài đặt, tối đa 4); cột phụ thuộc nhau vẫn theo thứ tự.
- Ô có giá trị không đổi thì không ghi và không phát sự kiện, dù tính theo phần hay cả cột.

**Nhật ký thay đổi.** Mỗi lần tính lại phát sự kiện kèm danh sách `dòng, cột, giá trị cũ → mới` (giá trị hoặc mã lỗi). Nhiều dòng thì chia thành nhiều sự kiện, mỗi sự kiện tối đa 500 dòng; không có trường hợp "tải lại cả bảng" không kèm danh sách. Đây là sự kiện cho bên nghe (Automation, SSE, cột phụ thuộc), **không** phải lịch sử dòng: luật "thay đổi do công thức không sinh log" giữ nguyên. SSE của grid dùng chung nguồn này.

**Đợi tính xong.** Mỗi lần ghi dữ liệu nguồn nhận một **số thứ tự thay đổi** tăng dần trên toàn hệ thống (trả về trong kết quả ghi). Mỗi cột tính toán nhớ đã tính tới số nào. Ai cần số chắc chắn mới thì đợi tới số đó rồi mới đọc, có giới hạn thời gian chờ:
- API/MCP đọc dòng: tuỳ chọn `consistent_after=<số>` (hoặc `consistent=true` = số mới nhất lúc gọi); hết thời gian chờ thì trả giá trị hiện có kèm cờ `stale` và các cột chưa xong.
- Automation (sau này) đợi các cột nó đọc tính xong trước khi xét điều kiện.
- Trạng thái "đang tính" hiện được **theo ô**: dòng nằm trong hàng đợi của cột đó.

**Lưới an toàn.**
- Test so sánh: nhiều nghìn lần sửa ngẫu nhiên, sau mỗi lần kết quả tính theo phần phải giống hệt tính cả cột.
- Job đối soát hằng đêm: tính lại cả cột cho một phần các bảng, so với giá trị đang lưu. Lệch thì ghi giá trị đúng và **báo lỗi cho Admin** (số ô lệch, cột nào). Lệch là bug phải sửa tận gốc; job không dùng để che bug.

## 7. Sửa dữ liệu

- Sửa ngay trên ô, di chuyển bằng bàn phím như bảng tính.
- **Dán cả vùng từ Excel/Sheets**; tự chuyển kiểu (ngày `dd/mm/yyyy`, số `156,000,000`).
- Kéo để điền xuống; sửa hàng loạt các dòng đã chọn.
- Hoàn tác/làm lại (dựa trên lịch sử dòng).
- Mở chi tiết một dòng: đủ mọi cột và lịch sử thay đổi.
- **Gộp sửa:** hai người sửa hai ô khác nhau của cùng một dòng thì server gộp. Chỉ báo xung đột khi cùng một ô đã bị người khác sửa sau lúc mình đọc.
- Bảng đang mở tự cập nhật khi người khác sửa (tín hiệu SSE).

## 7a. Tìm dòng trùng

Công cụ dọn bảng đã có dữ liệu trùng (ví dụ sau khi import từ Google Sheet cũ). Bổ sung ngày 18/11/2026, làm ở phần 2C.

- Chọn một hoặc vài cột làm khoá, ví dụ `MST`, hoặc `Tên công ty` + `Ngày nhận`.
- So khớp có chuẩn hoá: bỏ dấu, không phân biệt hoa thường, bỏ khoảng trắng thừa ("Công ty Thuận Phát " trùng "cong ty thuan phat").
- Hiện các nhóm trùng, mỗi nhóm liệt kê các dòng.
- Với mỗi nhóm, người dùng chọn: giữ một dòng và xoá các dòng còn lại, hoặc **gộp** (chọn giá trị từng ô từ các dòng, rồi xoá các dòng thừa). Có thao tác áp một cách xử lý cho mọi nhóm.
- Dòng bị xoá vào thùng rác; việc gộp ghi lịch sử dòng như sửa tay.
- Chỉ chủ và người có quyền "Sửa dữ liệu" dùng được. Có API tương ứng.

Cách chặn trùng từ gốc vẫn là: cột **Duy nhất**, import kiểu **cập nhật theo cột khoá**, và không chép cùng một thứ ra nhiều bảng (dùng cột liên kết). Chống trùng khi gộp nhiều bảng: Bảng gộp ở [Module 3](module3-metric-dashboard.md) mục 4.

## 8. Import

Import vào bảng của người khác chỉ được khi chủ bật "Thành viên được thêm dòng hàng loạt" (mục 10). Chủ bảng luôn import được.

### 8.1 Các bước

1. Chọn nguồn: file `.xlsx`, `.csv`, dán trực tiếp, hoặc link Google Sheets đang để "ai có link đều xem được". Không kết nối Google bằng OAuth.
2. Chọn sheet (được chọn nhiều sheet một lần, mỗi sheet thành một bảng) và dòng tiêu đề.
3. Xem trước. Ghép mỗi cột vào cột có sẵn hoặc tạo cột mới. Hệ thống tự đoán kiểu.
4. Chọn cách nhập: **thêm mới**, **cập nhật theo cột khoá**, **thay toàn bộ**.
5. Xem báo cáo trước khi chạy: số dòng hợp lệ, dòng lỗi và lý do.
6. Chạy nền, có thanh tiến độ; chịu được 100.000 dòng.

### 8.2 Import công thức

Với cột có công thức trong file gốc, người dùng chọn: **chỉ lấy giá trị** (mặc định) hoặc **lấy công thức**.

Chọn lấy công thức thì cột đó thành cột công thức, nếu dịch được. Điều kiện dịch được:

- Công thức giống nhau trên mọi dòng, chỉ khác số dòng (`=P2*20%` ở dòng 2, `=P3*20%` ở dòng 3 → `=[Doanh thu]*20%`).
- Mọi tham chiếu trỏ tới cột có trong lần import: cùng sheet → cùng bảng; sheet khác cùng file → bảng import cùng lúc; tham chiếu bảng Excel kiểu `Deals[Start date]` → `[Deals].[Start date]`.
- Mọi hàm đều có trong danh sách hàm.

Không dịch được thì cột đó nhập **giá trị**, và báo cáo ghi rõ lý do từng cột:

| Lý do | Ví dụ |
|---|---|
| Công thức khác nhau giữa các dòng | Dòng 2 `=A2+B2`, dòng 3 `=A3*2` |
| Tham chiếu bảng không tồn tại | Trỏ tới sheet `Index` không được chọn import |
| Tham chiếu dữ liệu không tồn tại | Trỏ tới cột/ô không có trong lần import |
| Tham chiếu ô cố định | `$D$7` (một ô tham số, không phải một cột) |
| Hàm không hỗ trợ | `INDIRECT`, `OFFSET`, `ARRAYFORMULA`, `QUERY` |
| Công thức lỗi trong file gốc | `#REF!` |

Ví dụ thực tế: sheet `Index` của file deal mẫu, mỗi dòng là một tháng với `COUNTIFS(Deals[Start date], ">="&$A2, …)`, dịch được thành cột công thức `=COUNTIFS([Deals].[Start date], ">="&[Thời gian], …)` nếu import cùng lúc với sheet `Deals`. Còn sheet `Plan` dùng ô tham số `$D$7` thì báo không dịch được.

## 9. Export

- Định dạng: CSV, XLSX, JSON. Xuất theo view đang lọc hoặc toàn bộ bảng; XLSX xuất được cả datahub (mỗi bảng một sheet).
- File xuất chứa **giá trị** đã tính. XLSX có thêm một sheet `Công thức` liệt kê công thức của từng cột công thức, để người nhận biết số được tính thế nào.
- File có watermark (người xuất, thời điểm); việc xuất ghi nhật ký.
- Xuất được qua giao diện, API, và SQL (view ở mục 3).

## 10. Chia sẻ

Một cơ chế chia sẻ cho **mọi bảng** của mọi datahub, kể cả bảng template của Module 4 (sửa 19/11/2026).

| Cách chia sẻ | Người nhận thấy |
|---|---|
| Cả datahub | Mọi bảng, kể cả bảng tạo sau này |
| Từng bảng | Datahub hiện trong mục "Được chia sẻ với tôi", **chỉ thấy các bảng được chia sẻ**, không thấy bảng khác |

**Danh sách thành viên.** Mỗi người có quyền **Xem** hoặc **Sửa**. Sửa gồm thêm dòng, sửa ô, xoá dòng mình thấy. Chỉ chủ sửa được cấu trúc (bảng, cột, công thức, view chung).

**Cho phép sửa theo cột.** Chủ đặt cho từng cột: cho phép hay không cho phép sửa (mặc định cho phép với bảng thường, không cho phép với bảng template). Một người sửa được ô khi có quyền Sửa **và** cột được cho phép. Chủ luôn sửa được. Cột công thức không ai sửa ô.

**Khoá phân chia (bật/tắt, mặc định tắt).**

- Tắt: thành viên thấy mọi dòng của bảng.
- Bật: chủ chọn **1 đến 5 cột khoá**, bắt buộc kiểu **Người dùng**, và một **cột khoá chính**. Mỗi cột khoá có một index; lọc dòng là phép OR qua các cột khoá, chạy ở server như mọi bộ lọc.
- **Ai thấy dòng khi bật:** chủ thấy mọi dòng. Thành viên thấy dòng có tên **mình hoặc người mình quản lý** (theo cây tổ chức hiện tại: Leader với team, Manager với cả cây) ở bất kỳ cột khoá nào. Luật này chỉ áp cho người đã là thành viên, nên datahub riêng vẫn riêng tư.
- Sửa dòng của cấp dưới: Manager sửa được; Leader chỉ sửa khi người đó bật "Cho phép leader sửa" (Module 1 mục 4.1); trong mọi trường hợp vẫn phải có quyền Sửa và cột được cho phép.
- Thành viên thêm dòng: tên người thêm được tự điền vào cột khoá chính (để họ thấy dòng mình vừa thêm).

**Thêm dòng hàng loạt (tuỳ chọn "Thành viên được thêm dòng hàng loạt", Dương chốt 19/11/2026).** Thêm hàng loạt là mọi thao tác tạo **hơn một dòng mới** trong một lần: import file, dán vào grid làm sinh dòng mới, API/MCP tạo hoặc upsert nhiều dòng một lần (upsert chỉ sửa dòng có sẵn thì không tính).

- Chủ bảng luôn làm được.
- Thành viên làm được khi chủ bật tuỳ chọn. Mặc định **bật** với bảng thường (giữ hành vi Stage 2), **tắt** với bảng template (kể cả Deals). Tắt thì thành viên chỉ tạo từng dòng (giao diện, hoặc API/MCP mỗi lần một dòng).
- Dán để sửa các ô đã có luôn được (theo quyền Sửa và cột cho phép).
- Mục đích là chặn nhầm lẫn (import nhầm file vào bảng cả cây dùng), không phải chặn bảo mật: mọi dòng vẫn qua đủ kiểm tra quyền như thêm tay.
- Bị gỡ khỏi mọi cột khoá: dòng biến mất khỏi bảng của người đó. Giá trị cột riêng họ đã nhập được giữ lại, gắn lại thì hiện lại.
- Tổng hợp (nhóm, dòng tổng, dashboard, export, API, MCP) chỉ tính trên các dòng người đọc thấy.
- **Lookup, Rollup và công thức đọc sang bảng có khoá phân chia được tính theo từng người đọc** (Dương chốt 19/11/2026): mỗi thành viên nhận kết quả chỉ tính trên các dòng họ thấy, để không lộ tổng của dòng bị ẩn. Kết quả vẫn tính sẵn và lưu, theo nguồn cột cá nhân (mục 3, mỗi thành viên một giá trị). Bảng nguồn đổi dòng hoặc đổi cột khoá thì tính lại theo phần cho những thành viên bị ảnh hưởng (mục 6.7). Chủ bảng nhận kết quả trên mọi dòng.

**Gỡ một thành viên** đang được tag ở các dòng: trước khi gỡ, hệ thống báo "Người này đang được tag ở N dòng". Gỡ xong, tag giữ nguyên để không mất lịch sử, ô hiện "không còn quyền"; người bị gỡ không còn xem được bảng.

**Luật cũ giữ nguyên**

- Bảng được chia sẻ có cột Liên kết/Lookup/công thức lấy từ bảng không được chia sẻ: người nhận thấy **giá trị** trong bảng được chia sẻ, nhưng không mở được dòng ở bảng kia.
- Người nhận không dùng bảng được chia sẻ trong công thức của mình.
- Leader, Manager, Admin **không** thấy datahub của người khác nếu không được chia sẻ (Module 1 mục 4.2).

## 11. Giới hạn

Admin cài trong Cài đặt giới hạn, mặc định cho mọi người và chỉnh riêng được cho từng người:

| Giới hạn | Mặc định | Trần |
|---|---|---|
| Datahub mỗi người | 5 | Admin đặt |
| Bảng mỗi datahub | 10 | Admin đặt |
| Cột mỗi bảng | **70** | **200** |
| Cột mỗi bảng có form ghi vào (Module 7 mục 1.1a; cài đặt `form.table_max_columns`) | **150** (lấy mức lớn hơn giữa giới hạn của người và mức này) | **200** |
| Dòng | Không giới hạn | — |
| Dung lượng file | Theo Module 0 | — |

## 12. API

- REST đầy đủ cho datahub, bảng, cột, dòng, view, chia sẻ, import, export.
- Dòng: tạo/sửa/xoá đơn lẻ; hàng loạt tối đa 500 dòng mỗi lần (tạo nhiều dòng mới theo tuỳ chọn "Thành viên được thêm dòng hàng loạt", mục 10); upsert theo cột khoá; lọc bằng cú pháp Module 0; chọn cột bằng `fields=`; lịch sử một dòng.
- Tham chiếu cột qua API bằng mã cột hoặc tên cột (tên được dịch sang mã).
- Thùng rác 7 ngày cho dòng, bảng, datahub; khôi phục qua giao diện và API.

## 13. Giao diện tối thiểu (Stage 2)

- Danh sách datahub: của tôi, được chia sẻ với tôi.
- Trang datahub: tab bảng, tab view, grid ảo hoá, thanh công cụ view, chi tiết dòng, lịch sử dòng.
- Quản lý cột: thêm/sửa/xoá, kiểu, thuộc tính, trình soạn công thức có gợi ý và xem trước, thư viện công thức mẫu.
- Import (các bước ở mục 8), export, chia sẻ, thùng rác.
- Admin: cài đặt giới hạn.

## Quyết định khi code

Nằm ở file riêng [module2-quyet-dinh-khi-code.md](module2-quyet-dinh-khi-code.md) (2A, 2B, 2B+, 2C-1, 2C-2…). Bước con mới ghi quyết định vào cuối file đó.
