# Module 12 — Giao diện (Luminous Bento)

Đã chốt: 27/11/2026 (Dương).

Thống nhất concept giao diện cho Stage 12. File này ngắn, chỉ nói cái mới; mọi quy định trong `chuan-giao-dien.md` vẫn giữ, trừ các điểm ghi "đổi" ở mục 3.

## 1. Nguồn

- Mockup và mô tả phong cách: `design/giao_dien_mau/` (8 màn HTML + `Luminous Bento Workspace.md`). Dữ liệu trong mockup là giả (Dương xác nhận 27/11/2026), commit cùng repo.
- **Mockup chỉ để hình dung cách trình bày, không phải đặc tả chức năng.** Chức năng theo thiết kế module đã chốt. Mockup có mà thiết kế không có thì không làm (ví dụ: việc của tôi, tải việc đội ngũ, người trực tuyến, tim/lưu bài, ghế, webhook, nút "Lưu thay đổi" chung). Ngoại lệ: tiện ích thuần giao diện, làm nhanh, không đổi dữ liệu hay quyền (ví dụ thu gọn sidebar, bản đồ câu hỏi ở form) thì được làm, ghi vào quyết định khi code.
- **Cải thiện trải nghiệm** (Dương cho phép 27/11/2026): trong Stage 12, Opus được tự thêm cải thiện thuần giao diện giúp dùng nhanh, dễ hơn (lối tắt, nhớ lựa chọn, hoàn tác, trạng thái rỗng có việc nên làm tiếp…) khi rẻ và không đổi dữ liệu, quyền, cách tính hay luồng nghiệp vụ. Mỗi cái ghi vào `module12-quyet-dinh-khi-code.md` và báo Dương ở cuối giai đoạn. Cái tốn công (ước trên khoảng 5M token) hoặc chạm server thì hỏi trước.
- **Tự do bố cục** (Dương cho phép 28/11/2026): trong Stage 12, Opus được tự sắp xếp lại mọi thứ trên màn (vị trí nút, thanh công cụ, nhóm thao tác, menu, tab, panel, mật độ thông tin) theo mockup hoặc theo cách của sản phẩm chuẩn (Lark Base, Airtable, Linear, Notion) để trực quan, dễ dùng, dễ nhìn, gọn và đẹp. Giới hạn: không bỏ chức năng đã chốt (chỉ được giấu vào menu "•••" hay panel), không đổi dữ liệu, quyền, cách tính; mỗi màn vẫn một nút chính; thay đổi lớn ghi vào quyết định khi code và báo Dương cuối giai đoạn.
- **Nút và lối tắt** (Dương cho phép 28/11/2026): chỗ nào thao tác hay dùng hoặc nơi hay vào đang bị giấu sâu thì được đưa ra thành nút, hoặc thêm lối tắt truy cập (link nhảy thẳng tới nơi cần, mục truy cập nhanh, "mở gần đây", nút đi tới màn liên quan). Lối tắt chỉ dẫn tới nơi người dùng có quyền vào.
- **Không chồng tiêu đề** (Dương chốt 28/11/2026): breadcrumb ở top bar đã nói trang đang ở đâu thì trang không hiện lại tiêu đề lớn trùng tên. Giữ `h1` cho trình đọc màn hình (ẩn bằng `sr-only`) để đúng thứ tự tiêu đề. Nút của tiêu đề cũ (ví dụ "Tạo datahub") chuyển lên top bar bên phải hoặc vào thanh công cụ của trang. Trang có nội dung riêng mà breadcrumb không nói (tên datahub, tên form đang sửa) thì tên đó nằm ở breadcrumb, không lặp thêm dòng.
- **Dashboard trong Datahub phải khác hẳn bảng** (Dương 28/11/2026; tab Dashboard hiện trông như một tab bảng, khó phân biệt). Cách làm (Opus chọn, tham khảo Lark Base "Dashboard" và Airtable "Interface"): đầu trang datahub có **công tắc hai chế độ "Dữ liệu | Dashboard"** (nút phân đoạn, icon bảng / icon biểu đồ) ghim trái, thay cho tab Dashboard nằm chung dải tab bảng. Chế độ Dữ liệu: dải tab bảng + thanh công cụ dữ liệu như cũ. Chế độ Dashboard: dải tab bảng ẩn, thay bằng thanh của dashboard (chọn kỳ/thời gian, lọc chung, "Thêm biểu đồ", "Sửa bố cục", chia sẻ); nền là lưới bento (thẻ biểu đồ trắng bo 16px trên nền xám rất nhạt, khoảng cách đều), hàng thẻ KPI lớn ở trên nếu có, biểu đồ xếp lưới 2 cột, thẻ có tiêu đề + nguồn bảng nhỏ + menu "•••". Chế độ đang mở lưu trên URL. Trạng thái rỗng của dashboard có gợi ý mẫu biểu đồ nên tạo từ bảng đang có.
- **Dải tab bảng phải đọc được khi nhiều bảng** (Dương 28/11/2026; mockup một hàng tab cuộn ngang chưa đủ: datahub Deal có 9 bảng, tab cuối bị khuất, không biết còn bao nhiêu bảng). Opus chọn theo Airtable: đầu dải có nút **"Bảng ▾ (9)"** mở danh sách mọi bảng (ô tìm, icon, số dòng, bảng đang mở có dấu, bảng chung/riêng có chip; kéo để đổi thứ tự nếu đã hỗ trợ); dải tab vẫn hiện các bảng vừa đủ chỗ, tab đang mở luôn cuộn vào tầm nhìn, hai mép có bóng mờ + mũi tên khi còn tab khuất; tên dài cắt kèm tooltip.
- **Grid Datahub, cột số thứ tự** (Dương 28/11/2026): bấm chuột trái vào số thứ tự dòng (1, 2, 3…) mở chi tiết dòng (ngăn kéo phải); bấm chuột phải vào số thứ tự thì chọn dòng (giữ Shift/Cmd để chọn nhiều như hiện có) và hiện menu thao tác với các dòng đã chọn nếu grid đã có menu đó. Trên cảm ứng: chạm số thứ tự mở chi tiết, nhấn giữ để chọn.
- **Thanh công cụ Datahub phải gọn** (Dương 28/11/2026, bản 12C-1 còn lộn xộn): nút cùng một kiểu (nút trơn không viền, icon + chữ, cao 32px, cách đều), chia nhóm bằng vạch mảnh: [chọn view] · [Thêm dòng] · [Lọc · Sắp xếp · Nhóm · Ẩn cột · Tô màu · Thời gian] · khoảng trống · [ô tìm · mật độ · •••]. Hoàn tác/Làm lại vào "•••" (vẫn dùng Cmd+Z). Nút đang áp hiện số và nền primary nhạt. Không trộn nút có viền và nút trơn trong cùng thanh.
- **Chi tiết/cấu hình cột** (Dương 28/11/2026: popover/hộp thoại cột hiện chật, kích thước và khoảng cách khác mockup): mở bằng ngăn kéo phải 480px (đúng quy tắc "ngăn kéo thay popup chật" của mockup), lề trong 20–24px, chia mục có tiêu đề nhỏ (Cơ bản · Định dạng · Thuộc tính · Nâng cao), thuộc tính bật/tắt dùng công tắc gạt như cột phải của mockup Dynamic Form, nút Lưu/Huỷ ghim đáy. Áp cùng kiểu cho trình sửa công thức nếu đang là popover chật. Menu nhanh khi bấm đầu cột (đổi tên, sắp xếp, ẩn, chèn…) vẫn là menu nhỏ.
- **Điện thoại** (Dương chốt 28/11/2026): chỉ trang điền form cần đẹp và đủ ở 375px; màn khác không tốn token, lỗi nhẹ không sửa (xem `kiem-thu.md` mục 4).
- **Kiểm thử 12G thêm** (Dương 28/11/2026): so cỡ chữ và màu chữ từng loại (tiêu đề, nhãn, chữ phụ, số, chữ trong bảng, chip) với mockup và thang cỡ chữ của chuẩn; lệch thì sửa ở token/thành phần chung.
- **Lối tắt đã duyệt** (Dương 28/11/2026), làm trong giai đoạn của màn đó:
  - 12D Tổng quan: khu "Mở gần đây" (datahub, form, dashboard vừa mở, bấm vào thẳng; lưu theo người ở server, dùng chung bảng tuỳ chọn người dùng của 12D để đổi máy vẫn giữ; chỉ hiện thứ còn quyền mở).
  - 12D Quản lý Deal: từ dòng deal đi thẳng tới đợt thanh toán / com của deal đó; bấm tên người mở thẻ người.
  - 12E Dynamic Form: form đã nối Datahub có nút đi thẳng tới bảng phản hồi.
  - 12F Onboarding: mỗi checkpoint có link tới đúng bài test hoặc form cần làm.
- Màn chưa có mockup (Onboarding, AI Hub, Duyệt bài, đăng nhập, chuông, ngăn kéo chi tiết, điện thoại của app) dựng theo concept ở mục 2. **Ở các màn này Opus được sáng tạo nhiều nhất** (Dương 28/11/2026): bố cục chuẩn production, dễ dùng, trực quan, sinh động; không bị bó vào kiểu "danh sách thẻ". Ví dụ Onboarding là một **hành trình**: lộ trình hiện như con đường theo tuần với các mốc (checkpoint), thấy mình đang ở đâu, đã qua gì, mốc tiếp theo cần gì, có cảm giác tiến lên và muốn khám phá; không phải đống thẻ việc. Chức năng và số liệu vẫn theo thiết kế Module 9.
- **Mockup đề xuất đã chốt** (Dương 28/11/2026): `design/giao_dien_mau/de_xuat/onboarding_hanh_trinh.html` (Opus được tinh chỉnh thêm khi code) và `de_xuat/tong_quan.html`. AI Hub theo mockup gốc `soe_hub_knowledge_ai_hub.html` (bấm AI Hub), nhưng nội dung theo Module 8: skill là **gói Agent Skills** (SKILL.md, zip), không phải prompt để chép. Ô "System prompt mẫu" của thẻ thành đoạn đầu `description`/SKILL.md; "Chép Skill" thành "Sao chép lệnh cài" (Claude Code); "Dùng thử" thành "Xem" mở ngăn kéo (cách cài từng client, cây file, phiên bản; nội dung ngăn kéo theo `de_xuat/ai_hub_chuc_nang.html`, Dương xác nhận đúng chức năng); tab client là Claude Code / Claude Desktop / claude.ai / Khác; bỏ dòng tiêu đề lớn trùng breadcrumb.
- **Màn sáng tạo lớn làm mockup trước:** với màn đổi hẳn cách trình bày (Onboarding, AI Hub, Tổng quan), Opus dựng một mockup HTML tĩnh (cùng token màu, dữ liệu giả) cho Dương xem và chốt, rồi mới giao code. Rẻ hơn nhiều so với code xong rồi làm lại.
- Những gì đã chốt và đã code (menu sau khi gom vào chuông và Tổng quan, tên "Dynamic Form", dropdown riêng thay `<select>`, thẻ người…) giữ nguyên; mockup lệch thì theo cái đã chốt.

## 2. Concept

- **Ba lớp:** nền sáng có hai quầng màu nhạt → khung app trắng nổi (bo 20px, bóng nhẹ ánh tím than) → thẻ và bảng trắng (bo 16px, viền 1px) trên vùng làm việc xám rất nhạt.
- **Sidebar** cột icon 84px (12H-43, thay bản 220px/thu gọn 64px): icon trên nhãn dưới, mục đang mở có vùng tròn nền primary-soft sau icon; ngăn kéo điện thoại vẫn là danh sách ngang. Đáy sidebar: Cài đặt, Đăng xuất. Các trang quản trị gom vào trang Cài đặt hai cột (menu nhóm bên trái, nội dung bên phải) như mockup Settings.
- **Top bar** một dòng 48px: breadcrumb trái; nút chính, chuông, tài khoản phải. Không chồng hai ba tầng header.
- **Trang dữ liệu:** dải tab với Dashboard và "+" ghim trái → thanh công cụ một dòng (thao tác hay dùng trái; một ô tìm, mật độ dòng, menu "•••" cho việc ít dùng bên phải) → bảng → xem chi tiết bằng ngăn kéo trượt phải 420–560px.
- **Trang báo cáo:** thanh chọn kỳ một hàng → hàng thẻ KPI → lưới biểu đồ 2 cột.
- **Trang thư viện** (Knowledge, AI Hub): một ô tìm → tab phân loại một chạm + dải thẻ phổ biến → lưới thẻ 2–3 cột.
- **Form:** trình soạn 4 bước (Thiết kế · Thiết lập · Chia sẻ · Phản hồi), giữa là tờ form thật, phải là thuộc tính. **Không kéo thả** (thay việc "kéo khối vào vị trí" trong `stage12.md`, Dương chốt 27/11/2026; **đổi 19/12/2026: kéo thả bằng tay nắm ở mỗi khối để xếp hàng nhiều cột, Module 7 mục 7S-1; "+" và nút lên/xuống vẫn dùng được**): giữa hai câu có vạch chèn với nút "+", bấm mở bảng chọn loại câu (lưới 2 cột, nhóm theo màu) và chèn đúng chỗ đó; cuối form có nút "Thêm câu hỏi"; đổi thứ tự bằng nút lên/xuống trên câu đang chọn. Vạch "+" hiện khi di chuột trên desktop; trên cảm ứng và khi focus bằng bàn phím luôn bấm được. Form công khai: thanh tiến độ ghim đỉnh, dải bìa, bản đồ câu bên phải (điện thoại: ẩn bản đồ); không làm phím tắt A–D.
- **Màu theo nghĩa** dùng thống nhất từ bảng tới biểu đồ tới thẻ: xanh lá = xong/đạt, xanh dương = đang xử lý, hổ phách = chờ/sắp hạn, đỏ hồng = quá hạn/lỗi, tím = nhóm đặc thù/AI. Mỗi màu gồm nền, chữ, viền, chấm (mã ở mockup md mục 2.2), tương phản AA.
- **Điện thoại:** khung app tràn sát mép (bỏ lề và bo góc ngoài), sidebar thành ngăn kéo.

## 3. Token và thương hiệu

- **Tên:** SoE HUB. **Slogan:** Solution of Excellence (dòng dưới tên ở sidebar, trang đăng nhập, tiêu đề trang). Thay "Internal Workspace" trong mockup.
- **Font:** giữ như chuẩn: Be Vietnam Pro cho chữ, chữ số "SoE Number" (Roboto). Không dùng Inter, Plus Jakarta Sans, JetBrains Mono của mockup.
- **Đổi** màu token trong `apps/web/src/index.css` (thay xám trung tính và primary xanh than): primary `#4F46E5` (hover `#4338CA`), primary nhạt `#EEF0FF`, chữ chính `#1E1B3A`, chữ phụ `#646A82`, chữ mờ `#94A3B8` (chỉ cho chữ lớn hoặc vô hiệu, chữ thường phụ dùng `#646A82` để đạt AA), viền `#E2E8F0` / `#ECEEF5`, nền `#F4F5FA` / `#F8F9FC` / sidebar `#FAF9FE`. Vẫn chỉ dùng token, không mã màu cứng trong component.
- **Bo góc:** khung 20px, thẻ 16px, ô và nút 10px.
- **Đổi** hai điều cấm của chuẩn, chỉ trong phạm vi này: kính mờ được dùng ở top bar (nội dung cuộn dưới nó); gradient chỉ ở quầng nền, thanh tiến độ 3px và dải bìa form. Các điều cấm khác giữ: không viền màu dày bên trái thẻ (mockup Deal/Knowledge có, thay bằng chip màu), không chữ gradient, không thẻ lồng thẻ.
- Mỗi màn một nút chính đặc màu, kể cả khi mockup có hai.

## Sửa sau dùng thử (Dương chốt 28/11/2026) — bước 12H

### 12H-61 Thông báo chung thành hộp thoại (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_popup_gui_thong_bao_chung.html` (hai chế độ: danh sách Đã nhận/Đã gửi và Soạn mới). Thay trang `/thong-bao-chung` (`apps/web/src/pages/notify/announcements.tsx`) bằng hộp thoại dùng `Modal` kiểu có đầu/chân (12H-59). Không đổi lệnh, quyền, phạm vi gửi (Module 6 mục 7).

- **Mở:** "Gửi thông báo chung" ở chân hộp chuông mở hộp ở chế độ **Soạn mới**; "Xem tất cả" ở thẻ Thông báo chung của Tổng quan mở chế độ **danh sách**. Mở tại chỗ. Đường dẫn cũ `/thong-bao-chung` hiện trang `/thong-bao` với hộp mở sẵn (danh sách); đóng thì ở lại `/thong-bao`.
- **Đầu hộp:** icon gửi + "Thông báo chung" + dòng phụ "Quản lý thông báo nội bộ & theo dõi trạng thái người nhận"; nút chính "+ Soạn mới" (chỉ người có quyền gửi, chỉ ở chế độ danh sách); ✕.
- **Danh sách:** nút phân đoạn "Đã nhận n" / "Đã gửi n" (tab Đã gửi chỉ người có quyền gửi). Mỗi thông báo: tiêu đề đậm, giờ gửi, nội dung; quan trọng có chip "Quan trọng". Đã gửi: chip xanh "Đã đọc x/y" (bấm mở danh sách chưa đọc như hiện tại) và nút "Thu hồi" (hỏi xác nhận như hiện tại); đã thu hồi ghi chip "Đã thu hồi". Đã nhận: người gửi, chấm chưa đọc như hiện tại.
- **Soạn mới:** dải trên "‹ Quay lại danh sách". "Đối tượng nhận *" là các thẻ chọn: **Toàn bộ** (chỉ hiện khi người gửi được gửi toàn bộ như hiện tại; dòng phụ số người nếu có sẵn, không thì bỏ), **Theo cây / team** (dòng phụ tên vài cây/team; chọn thì hiện dải chip "Cả cây của …", "Team của …" bật/tắt, đúng danh sách cây/team người gửi được gửi như hiện tại), **Chọn cá nhân** (chọn thì hiện ô chọn người `PeopleField` như hiện tại). Cây/team và cá nhân bật cùng lúc được (giữ khả năng gửi kết hợp như hiện tại); Toàn bộ thì tắt hai thẻ kia. Tiêu đề * có "n / 120"; Nội dung (không bắt buộc, như server) có "n / 5000". Hàng công tắc **"Quan trọng"** dòng phụ "Ghim đầu hộp thông báo tới khi người nhận đọc, có toast" (thay "Ghim lên đầu bảng tin 48 giờ" của mockup, vì cờ thật là `important`). Chân: "Huỷ bỏ" bên trái, "Gửi thông báo" (icon gửi, nút chính) bên phải; gửi xong về chế độ danh sách tab Đã gửi, thông báo như hiện tại.
- Dữ liệu mẫu của mockup (28 thành viên, Sales/CSKH/Tech) không dùng; mọi tên lấy từ dữ liệu thật.
- 375px: hộp trượt từ đáy như 12H-59.

### 12H-60 Trang Thông báo theo mockup (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_thong_bao_chung.html`. Trang `/thong-bao` ("Xem tất cả" từ chuông; `NotificationsPage` trong `apps/web/src/pages/notify/inbox.tsx`). Không đổi quyền, cách đánh dấu đọc.

- **Top bar:** "Thông báo" + chip "n chưa đọc" (số chưa đọc đã có); bên phải ba nút viền: "Nhắc hẹn" (icon đồng hồ, tới `/nhac-hen`), "Cài đặt" (icon bánh răng, tới cài đặt thông báo), "Đánh dấu tất cả đã đọc" (nền primary nhạt, icon ✓; mờ khi không còn chưa đọc). Bỏ tiêu đề lớn trong trang.
- **Hàng lọc:** dropdown "Mọi nhóm" (dropdown chung; các nhóm như hiện tại; không hiện số cạnh từng nhóm vì server không đếm theo nhóm) · nút bật/tắt "Chưa đọc" kèm số chưa đọc (cùng kiểu chip 12H-56) · ô tìm bên phải "Tìm tiêu đề, tên deal, nội dung…".
- **Tìm:** thêm tham số `q` cho lệnh `notification.list` (server, chỉ trong thông báo của chính người xem như hiện tại; khớp không phân biệt hoa thường trên tiêu đề và nội dung; tối đa 100 ký tự). Web gõ xong chờ khoảng 300ms rồi tải lại. Thêm vào OpenAPI tự sinh; MCP không đổi.
- **Danh sách:** nhóm theo mốc như hiện tại (tiêu đề nhóm chữ hoa nhỏ, ví dụ "HÔM NAY", "TRƯỚC ĐÓ"), bên phải dòng nhóm đầu "Hiển thị n thông báo" (số đã tải). Một thẻ lớn, mỗi thông báo một hàng: chấm màu theo nhóm (chưa đọc mới có chấm; màu như 12H-49), tiêu đề đậm + chip nhóm nhỏ (ví dụ "Nhắc hẹn"), thời gian bên phải, nội dung dưới với số in đậm (dùng lại cách của 12H-49). Chưa đọc chữ đậm hơn; đã đọc chữ thường.
- **Thao tác hàng:** bấm mở link liên quan và đánh dấu đã đọc như hiện tại; rê vào hàng chưa đọc hiện nút nhỏ "Đánh dấu đã đọc" (icon ✓) bên phải. **Không làm ngăn kéo chi tiết** của mockup: nội dung thông báo ngắn, đã hiện đủ trên hàng; ngăn kéo thêm một bước trước khi tới nơi cần.
- "Tải thêm" giữ ở cuối khi còn trang.
- 375px: nút top bar gom vào menu "…" như các trang khác; ô tìm xuống hàng riêng.

### 12H-59 Tải lên skill thành hộp thoại (Dương 04/12/2026)

Dương: trang "Tải lên skill" làm thành popup. **Mockup chính: `design/giao_dien_mau/soe_hub_ai_hub_popup_tai_len_skill.html`** (Dương thêm 04/12, đúng luồng gói skill; theo nó khi khác các dòng dưới: đầu hộp có icon + "Tải lên skill" + dòng phụ, thẻ "Gói skill" viền đứt, thẻ trường, Client là bốn ô chọn dạng thẻ, chân có dòng nhắc bên trái và Huỷ · Kiểm tra · Gửi duyệt). Mockup cũ `soe_hub_ai_hub_skill_cua_toi.html` (hộp "Tải lên Skill mới") chỉ còn tham khảo khung. Lấy **khung** của mockup (hộp giữa màn khoảng 560px, bo lớn, nền mờ sau, tiêu đề + nút ✕, chân có Huỷ và nút chính); **nội dung theo luồng hiện có của Module 8** (gói skill zip/thư mục, như quyết định 12H-53), không làm ô slug/mô tả/phân hệ của mockup vì tên và mô tả lấy từ SKILL.md. Không đổi lệnh, quyền, trường dữ liệu, cách kiểm tra.

- **Mở từ** mọi nút đang dẫn tới `/ai-hub/tai-len`: "Tải lên skill" ở AI Hub và Skill của tôi; "Sửa" (gửi bản mới) ở Skill của tôi và trang chi tiết skill mở hộp với skill đó. Hộp mở tại chỗ, không đổi trang.
- **Tiêu đề:** "Tải lên Skill mới"; gửi bản mới: "Gửi bản mới của skill" + tên skill.
- **Thân hộp** (cuộn bên trong khi dài, cao tối đa gần hết màn): ô thả gói (zip hoặc thư mục, kéo thả hoặc nút chọn) gọn; khi đã chọn hiện "Đã chọn: tên gói" và nút đổi. Rồi các trường như hiện tại, theo thứ tự: Nhóm và Phiên bản một hàng; Thẻ; Client dùng được (chip bật/tắt thay checkbox); Phiên bản mới của skill đã có; Ghi chú thay đổi. Kết quả kiểm tra hiện ngay trên chân hộp (lỗi, cảnh báo, "Đạt kiểm tra").
- **Chân:** Huỷ · Kiểm tra (phụ) · Gửi duyệt (nút chính). Giữ chữ "Gửi duyệt" thay "Xuất bản skill" của mockup vì skill qua duyệt (server tự xuất bản khi người gửi được phép, thông báo như hiện tại).
- **Gửi xong:** đóng hộp, thông báo như hiện tại, làm mới danh sách đang xem; ở lại trang.
- **Đóng:** ✕, Huỷ, Esc, bấm nền; không hỏi lại.
- **Đường dẫn cũ** `/ai-hub/tai-len` và `/ai-hub/tai-len/$id` (link trong thông báo, đánh dấu) vẫn chạy: hiện trang AI Hub với hộp mở sẵn; đóng thì về `/ai-hub`.
- 375px: hộp gần toàn màn, chân dính đáy.

### 12H-58 Trang Viết bài theo mockup (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_knowledge_viet_bai.html`. Áp cho `/knowledge/soan` và `/knowledge/soan/$id` (`apps/web/src/pages/knowledge/editor.tsx`). Không đổi lệnh, quyền, trường dữ liệu, cách kiểm tra. Sidebar của mockup là kiểu cũ: giữ cột icon 12H-43.

- **Top bar:** breadcrumb "Knowledge › Bài của tôi › Viết bài" (sửa bài: "Sửa bài"), theo 12H-22 không có mũi tên quay lại; chip trạng thái cạnh breadcrumb: "Bản nháp mới" khi chưa lưu, sau đó trạng thái của bài (Nháp, Chờ duyệt, Đã xuất bản…, chữ như ở Bài viết của tôi). Bỏ `BackLink` và tiêu đề lớn trùng breadcrumb.
- **Bố cục:** hai cột rộng hết vùng như mockup (cột phải khoảng 420px, dính khi cuộn); dưới 1024px một cột.
- **Cột trái, một thẻ:** mỗi trường có hàng nhãn (tên + * đỏ bên trái, bộ đếm muted bên phải): Tiêu đề "n / 150 ký tự"; Tóm tắt "n / 300 ký tự · hiện ở thẻ bài và kết quả tìm"; Nội dung "n từ" + nút nhỏ "Xem trước". Bộ đếm vượt giới hạn thì màu đỏ (giới hạn vẫn do server kiểm). Placeholder theo mockup. Bỏ các hint cũ dưới ô (đã nằm ở bộ đếm).
- **Trình soạn:** khung viền bo, thanh công cụ nền nhạt là nút chữ theo nhóm có vạch ngăn: H2 H3 | Đậm Nghiêng | Danh sách Số thứ tự | Ghi chú Khối code Bảng | Link Ảnh; nút đang bật chữ primary (không nền đặc). Ô địa chỉ link/ảnh đang nằm trên thanh công cụ chuyển vào popover nhỏ mở khi bấm Link hoặc Ảnh (ô URL + nút Chèn; Link có thêm Bỏ link khi đang ở link). Vùng soạn cao tối thiểu khoảng 340px.
- **Xem trước:** bật thì vùng soạn thay bằng nội dung hiển thị đúng như trang đọc bài (dùng lại cách render của `read.tsx`), nút đổi thành "Sửa"; chỉ là xem, không lưu gì.
- **Cột phải, thẻ "Thuộc tính"** (bên phải tiêu đề: "Bắt buộc (*)" muted): Danh mục, Loại bài dùng dropdown chung, placeholder "Chọn danh mục…", "Chọn loại bài…"; Thẻ có "n / 10" bên phải nhãn, dòng dưới "Cách nhau dấu phẩy, tối đa 10 thẻ", gợi ý thẻ như hiện tại; vạch ngăn; "Cho sale" là hàng công tắc gạt, dòng phụ "Guest mẫu Sale đọc được bài này"; vạch ngăn; "File đính kèm": file đã tải là danh sách (tên, nút xoá icon), dưới là ô viền đứt (icon kẹp giấy, "Chọn tệp đính kèm…", nút "Chọn tệp"), kéo thả file vào ô cũng tải lên.
- **Thẻ thao tác** dưới: kết quả kiểm tra như hiện tại; ba nút một hàng rộng đều: Lưu nháp (phụ), Kiểm tra (nền primary nhạt), Gửi duyệt (nút chính). Giữ dòng "Bấm "Kiểm tra"…" khi chưa kiểm tra (có trong mockup).
- Lỗi kiểm tra theo trường vẫn hiện ngay dưới trường đó.

### 12H-53 Skill của tôi và Bài viết của tôi theo mockup (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_ai_hub_skill_cua_toi.html`. Áp cho cả `/ai-hub/cua-toi` và `/knowledge/cua-toi` (cùng thành phần `MineList` ở `apps/web/src/pages/knowledge/mine.tsx`).

- **Thanh trên:** breadcrumb "AI Hub › Skill của tôi" / "Knowledge › Bài viết của tôi", nút chính "Tải lên skill" / "Viết bài" (mở luồng tạo đã có).
- **Ba thẻ số:** Đang xuất bản (n, chip "Đang hoạt động"); Tổng lượt xem (skill: xem + tải; bài viết: xem) trên mọi bài/skill của mình; Được xem nhiều nhất (tên + chip lượt). Số lấy từ `view_count`/`download_count` đã lưu; **được phép** thêm các trường này vào đầu ra của lệnh danh sách của tôi (chỉ đọc cột có sẵn, cập nhật OpenAPI), không thêm bảng hay đếm mới.
- **Lọc:** nút phân đoạn theo trạng thái có số (Đã xuất bản / Chờ duyệt / Bị trả lại / Nháp / Đã lưu trữ / Tất cả; ẩn nhóm có số 0 trừ Tất cả), ô tìm bên phải.
- **Mỗi dòng là một thẻ:** icon (skill: `<>`, bài: tài liệu), tên (skill dùng chữ đơn cách như mockup), chip trạng thái, chip phân hệ/nhóm; một dòng mô tả; dòng phụ "Cập nhật dd/mm/yyyy hh:mm · n lượt xem · vX". Bên phải: Xem, Sửa, Lưu trữ (hoặc Bỏ lưu trữ) theo đúng quyền và lệnh đã có (`post.archive`…); nút nào không áp được cho trạng thái thì không hiện.
- Không làm hộp "Tải lên skill" kiểu form trong mockup (slug, mô tả, phân hệ) vì skill là gói zip theo Module 8: nút mở luồng tải lên hiện có.

### 12H-52 Bộ lọc dashboard không chiếm một hàng riêng (Dương 04/12/2026)

Bộ lọc dashboard (`apps/web/src/pages/datahub/dashboard/filter-bar.tsx`: chọn thời gian, "Chọn cột…", thêm/bỏ ô lọc, lưu mặc định, "Về mặc định") đang là một hàng riêng dưới dải tab ở Tổng quan và ở dashboard trong datahub. Gọn lại:

- **Đưa lên cùng hàng với dải tab dashboard**, bên phải (trước "Mở dashboard", "…", "Ghim dashboard" ở Tổng quan; trước các nút của dashboard trong datahub). Không còn hàng riêng.
- **Kiểu gọn:** nút cao 28px, chữ 12px như thanh công cụ bảng: chip thời gian "Mọi thời gian ▾"; nút "Lọc" (icon phễu) kèm số ô lọc đang bật, bấm mở bảng nổi chứa các ô lọc theo cột (thêm, sửa, bỏ) và "Lưu làm mặc định" của chủ; "Về mặc định" chỉ là icon ↺ có tooltip, **chỉ hiện khi** người xem đã đổi so với mặc định.
- Dải tab hẹp: tab cuộn ngang như hiện tại, cụm lọc giữ cố định bên phải. Điện thoại: cụm lọc xuống dòng dưới tab, vẫn kiểu gọn.
- Chức năng, dữ liệu lưu (bản riêng của người xem, mặc định của chủ) giữ nguyên.

### 12H-51 Thanh cuộn không chạy lên thanh trên (Dương 04/12/2026)

Thanh cuộn của trang đang nằm cả trên thanh trên cùng (top bar), vì top bar là `sticky` bên trong khối cuộn `shell-main` (`apps/web/src/pages/shell.tsx`). Sửa: top bar nằm **ngoài** khối cuộn (anh em, không co giãn), chỉ vùng nội dung dưới nó cuộn; thanh cuộn bắt đầu dưới top bar. Giữ `data-scroll-restoration-id="shell-main"` trên khối cuộn, giữ các trường hợp trang rộng/Cài đặt/trình soạn form tự cuộn bên trong. Bỏ `sticky` và nền mờ không còn cần.

### 12H-50 Xem trước form là nút mở hộp (Dương 04/12/2026)

Thanh bước của trình soạn form (`apps/web/src/pages/form/editor.tsx`): thay cụm phân đoạn "Xem trước | 📱" bằng **một nút "Xem trước"** (icon mắt hoặc màn hình). Bấm mở **hộp xem trước lớn** (gần đầy màn, nền mờ như Modal chung): đầu hộp có tên form, ở giữa **nút trượt hai icon Máy tính / Điện thoại** (`Segmented` chỉ icon, có `aria-label`) để đổi khung xem, nút đóng. Thân hộp vẽ `FormRenderer` như xem trước hiện tại (điện thoại: khung 375px giữa hộp), câu trả lời thử không lưu. Bỏ chế độ xem trước tại chỗ trong trang (chip "Thoát xem trước"). Mặc định mở ở Máy tính. Esc đóng.

### 12H-49 Trung tâm thông báo theo mockup (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_trung_tam_thong_bao.html`. Hộp mở từ chuông trên thanh trên (`BellButton`, `apps/web/src/pages/notify/inbox.tsx`). Chỉ đổi giao diện; dữ liệu, lệnh đọc/đánh dấu/tạo nhắc hẹn giữ nguyên.

- **Hộp** rộng khoảng 440px, bo lớn, bóng như mockup, cao tối đa gần hết màn, danh sách cuộn bên trong.
- **Đầu hộp:** "Thông báo" + chip số chưa đọc; bên phải "Đọc tất cả" và nút "+" mở hộp **Tạo nhắc hẹn mới** (Nội dung, Thời gian; Huỷ / Lưu nhắc hẹn) dùng đúng lệnh `reminder.create`.
- **Dải lọc:** nút phân đoạn Tất cả / Nhắc hẹn / Thông báo chung (lọc theo nhóm `category` của thông báo) và công tắc "Chưa đọc" bên phải.
- **Mỗi thông báo:** chấm màu theo nhóm (nhắc hẹn: primary; thông báo chung: xanh lá; bản tin, nhắc hạn: hổ phách; còn lại: primary nhạt; chỉ dùng token), tiêu đề đậm (nhắc hẹn có tiền tố "Nhắc hẹn · "), giờ tương đối bên phải, nội dung bên dưới với **các con số in đậm** (chỉ trình bày, không đổi chữ). Chưa đọc: nền nhạt hơn; đã đọc: chữ nhạt hơn. Bấm mở link và đánh dấu đã đọc như hiện tại.
- Giữ lối tới trang đầy đủ `/thong-bao` (dòng cuối danh sách "Xem tất cả") và trang Nhắc hẹn; trang `/thong-bao` dùng cùng kiểu dòng.
- Không có màu riêng kiểu "số quá hạn màu đỏ" của mockup (là luật riêng cho một loại thông báo).

### 12H-48 Thùng rác Datahub theo mockup (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_thung_rac.html`. Trang `/datahub/thung-rac` (`apps/web/src/pages/datahub/trash.tsx`). Chỉ đổi giao diện; dữ liệu và lệnh khôi phục giữ nguyên.

- **Breadcrumb** "Datahub › Thùng rác datahub" có mũi tên về.
- **Dải chính sách** nền hổ phách nhạt: "Chính sách lưu giữ tự động: Mục trong thùng rác được giữ **n ngày** rồi xoá hẳn. Cột và dòng đã xoá xem trong thùng rác của từng bảng." (n đọc từ cài đặt số ngày giữ thùng rác, không viết cứng), nút "← Về Datahub" bên phải. Đây là dải trong mockup Dương duyệt nên giữ, khác quy ước bỏ dòng giải thích.
- **Tiêu đề** "Bảng đã xoá" + chip số; bên phải ô tìm tên bảng hoặc datahub và nút "Khôi phục tất cả" (đổi thành "Khôi phục (n)" khi có dòng được tick).
- **Bảng**: ô tick (có tick tất cả), Bảng (icon + tên), Datahub (chip), Đã xoá (ngày giờ), Hạn lưu giữ (chip hổ phách "Xoá hẳn dd/mm/yyyy" = ngày xoá + n ngày), Thao tác (nút "Khôi phục"). Datahub bị xoá cả cái (nếu thùng rác hiện có) cũng là một dòng cùng bảng, icon datahub, cột Datahub ghi "Cả datahub".
- **Khôi phục nhiều**: web gọi lần lượt lệnh khôi phục đã có cho từng mục; mục trùng tên thì hỏi tên mới như hiện tại; cuối cùng báo số đã khôi phục / lỗi.
- **Trống**: icon, "Thùng rác datahub đang trống"; bỏ câu giải thích và nút "Khôi phục dữ liệu mẫu" của mockup (không có chức năng đó).
- Thùng rác cột/dòng của từng bảng (cùng file) đổi theo cùng kiểu bảng nếu dùng chung thành phần.

### 12H-47 Giao diện cá nhân: màu nhấn, nền, ảnh nền, chế độ tối (Dương chốt 04/12/2026)

Mỗi người tự chọn trong **Cài đặt → Cá nhân → Giao diện**; không có mặc định theo công ty. Đổi là thấy ngay, có "Về mặc định".

- **Mặc định tên "Classic"** = giao diện hiện tại (tím `#4F46E5`, nền sau app xám nhạt có hai vệt sáng, nền trong trang `#F4F5FA`, chế độ sáng).
- **Chế độ:** Sáng / Tối / Theo hệ thống.
- **Màu nhấn:** chỉ chọn trong bảng có sẵn (Dương: không có ô tự nhập mã màu), 8 màu: Tím (Classic), Xanh dương, Xanh ngọc, Xanh lá, Cam, Hồng, Đỏ đô, Xám than. Mỗi màu khai báo sẵn cả bộ cho sáng và tối (`primary`, `primary-hover`, `primary-soft`, `primary-border`, `ring`, hai vệt sáng), đạt tương phản AA (chữ trắng trên nút, chữ màu nhấn trên thẻ). Không tính màu lúc chạy.
- **Nền sau app** (**đã bỏ, Dương 12/12/2026, cùng nền ngoài; bản cũ còn khoá `backdrop` thì bỏ qua**; mô tả dưới đây chỉ để tra lịch sử): Classic; 6 màu trơn; 4 dải màu chuyển nhẹ; **8 ảnh có sẵn như Gmail** (không cho tải ảnh lên). Ảnh là tranh trừu tượng **tự làm** (dải màu, sóng, hình khối mềm), không lấy ảnh có bản quyền vì repo public; WebP rộng 2560px, mỗi ảnh ≤ 250KB, kèm ảnh nhỏ cho ô chọn, để ở `apps/web/public/themes/`, chỉ tải ảnh đang dùng. Ở chế độ tối ảnh phủ lớp tối để khung không chói.
- **Nền trong trang** (vùng sau các thẻ): Classic + 5 tông rất nhạt; chế độ tối có bộ tông tối tương ứng. Thẻ vẫn là `card`.
- **Lưu:** `user_prefs` khoá `theme` = `{ mode, accent, page }` (lưu **mã lựa chọn**, không lưu mã màu, để sau chỉnh bảng màu không phải sửa dữ liệu); thêm khoá vào danh sách được ghi của `home.prefs.set`, server kiểm giá trị thuộc danh sách. Web giữ thêm bản ở `localStorage` và áp trong `index.html` trước khi React chạy để không chớp màu.
- **Chế độ tối** áp toàn app: bộ token tối trong `index.css` (`[data-theme=dark]`); bỏ mọi mã màu cứng và lớp màu Tailwind cố định (`bg-white`, `text-slate-*`, `text-[#…]`…) trong `apps/web/src` sang token; lưới Glide đọc màu từ token; ECharts đọc màu chữ, trục, lưới từ token (bảng màu chuỗi giữ); màu lựa chọn `--opt-*` có bản tối; bóng đổ nhẹ hơn ở tối.
- **Không áp** cho trang đăng nhập và trang điền form công khai (`/f/…`): luôn Classic sáng.
- Không làm: tự nhập mã màu, tải ảnh nền lên, mặc định theo công ty.
- **Chia bước:** 12H-47A (hạ tầng chủ đề + trang Giao diện + ảnh + màu nhấn + nền, chế độ sáng) rồi 12H-47B (chế độ tối toàn app, lưới, biểu đồ, rà ảnh chụp các màn chính ở cả hai chế độ). Ước 47A 5–7M, 47B 10–15M token (chưa đo; khoảng 63 mã màu cứng trong 13 file và khoảng 107 lớp màu Tailwind cố định cần đổi).

### 12H-46 Tổng quan Onboarding theo mockup (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_onboarding_trang_tong_quan.html`. Trang Tổng quan của Leader/Manager (`follow.tsx`, `/onboarding/theo-doi` hoặc trang Onboarding mặc định của người có quyền tạo lộ trình). Chỉ đổi giao diện, số lấy từ `onboarding.overview` đã có.

- **Thanh trên:** breadcrumb "Onboarding › Tổng quan"; nút phụ "Lộ trình & mẫu" (mở trang `plans.tsx` như hiện tại, **không** làm ngăn kéo thư viện của mockup vì trang đó có cả sửa, nhân bản, xoá) và nút chính "Gắn lộ trình" mở **hộp thoại** gắn (nhân sự, lộ trình, ngày bắt đầu) dùng đúng lệnh gắn đã có.
- **Ba thẻ số một hàng:** Đang onboard (n nhân sự đang chạy), Có việc trễ (n; 0 thì chữ xanh "Không có cảnh báo"), Sắp xong trong 2 tuần (n · k đã hoàn thành).
- **Thanh lọc một thẻ:** nút phân đoạn Tất cả / Trễ (kèm số), ô tìm tên hoặc lộ trình, chọn team, chọn lộ trình, chọn trạng thái (Đang chạy / Đã hoàn thành (n) / Tất cả). Lọc giữ ở URL như hiện tại.
- **Danh sách** "Danh sách nhân sự Onboarding (n)": mỗi người một hàng: avatar chữ tắt, tên, chip team, chip trạng thái, dòng phụ "tên lộ trình · Bắt đầu dd/mm/yyyy" (thêm "Mentor: …" chỉ khi dữ liệu có sẵn); bên phải "Tuần x/N", "% (a/b)", thanh tiến độ, mũi tên; bấm mở trang nhân sự. Thay `MiniRoad` bằng thanh tiến độ như mockup.
- **Trống:** icon, "Chưa có nhân sự nào đang onboard", nút "Mở Lộ trình & mẫu" và "Xem nhân sự đã hoàn thành (n)"; bỏ câu giải thích.
- Bỏ dòng phụ "Nhấp vào từng dòng…".

### 12H-45 Trang lộ trình onboard theo mockup (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_onboarding.html` (thay `de_xuat/onboarding_hanh_trinh.html` cho trang này). Áp cho trang một lộ trình: `PlanView` (`/onboarding` của nhân sự và `/onboarding/nhan-su/$planId` của Leader/Manager), ba nút Hành trình / Hôm nay / Kết quả của tôi. **Không đổi** Theo dõi, danh sách lộ trình, trình sửa. Sidebar của mockup là kiểu cũ: giữ cột icon 12H-43.

- **Đầu trang:** tên lộ trình — tên nhân sự, chip trạng thái, "Bắt đầu dd/mm/yyyy"; nút phân đoạn Hành trình / Hôm nay / Kết quả bên phải cùng hàng.
- **Thẻ tuần hiện tại:** ô "TUẦN n", "Tuần n / N" + chip trạng thái tuần, tên tháng/giai đoạn, thanh tiến độ + "x% · a/b việc"; khung báo mốc (mốc tiếp theo cần gì, hoặc đã qua hết); nút chính "Việc hôm nay".
- **Hành trình N tuần:** con đường không có khung nền riêng cho từng giai đoạn: một đường dọc nét đứt mảnh, nhạt nằm giữa tuần cuối giai đoạn trước và tuần đầu giai đoạn sau (không có ở đầu và cuối), nhãn "GIAI ĐOẠN n" ở mép trái mỗi đoạn (Dương đổi 18/12/2026), nút tuần tròn có dấu tích, cờ checkpoint kèm số trên nút, tuần đang ở nổi bật; chú giải Đã qua / Trễ / Đang ở / Chưa tới / Checkpoint bên phải tiêu đề. Bấm tuần mở chi tiết tuần như hiện tại.
- **Dưới con đường hai cột:** trái là thẻ việc của tuần đang chọn (nhãn tuần + ngày, tên tuần, chip "a/b việc", việc theo ngày có chip loại việc màu) rồi thẻ **Lối tắt hạng mục** (lưới 2 cột, mỗi ô: icon, tên nhóm, "đã xong a/b việc", chip tổng "x/y hoàn tất"); phải là **Checkpoint tuần n** rồi **Các mốc đã qua** (chip "a/b Đạt", ô lọc nhanh, danh sách "Tn · tên" + chip Đạt, "Xem thêm").
- **Hôm nay:** theo kiểu thẻ của mockup; khi không còn việc hiện trạng thái trống như mockup.
- **Kết quả:** ba thẻ số (tỉ lệ hoàn thành việc, checkpoint đạt, điểm TB các bài test), rồi **Bảng điểm theo giai đoạn** (mỗi giai đoạn một dòng: tên + tuần, điểm, chip). Giữ các thao tác hiện có của Leader/Manager (xác nhận tay, đánh giá cuối).
- **Bỏ** các dòng mô tả phụ dưới tiêu đề thẻ ("Nhấp vào từng tuần…", "Truy cập nhanh…", "38 mốc kiểm tra…"), theo ý Dương không dùng dòng giải thích. Bỏ popover thông báo riêng của mockup (đã có chuông chung).
- Số liệu chỉ lấy từ `onboarding.progress.get` / `plan.get` đã có; web không tự tính checkpoint. Thiếu dữ liệu (ví dụ điểm theo giai đoạn) thì **dừng báo Opus**, không tự thêm server.

### 12H-44 Bài làm của tôi theo mockup (Dương 04/12/2026)

Mockup: `design/giao_dien_mau/soe_hub_bai_lam_cua_toi.html`. Trang `/form/bai-lam` trong Cài đặt (`MyQuizPage`, `apps/web/src/pages/form/grading.tsx`). Chỉ đổi giao diện, **không đổi server**: mọi số lấy từ `GET /quiz/mine` (`form.quiz.forms`) và `form.quiz.mine` đã có.

- **Giữ:** tiêu đề "Bài làm của tôi" (trùng menu và breadcrumb, không dùng "Bài làm & Kết quả đánh giá"); **bỏ** dòng mô tả dưới tiêu đề (Dương không dùng dòng giải thích).
- **Bốn thẻ số** như mockup, tính ở web từ danh sách: Tổng bài đã nộp (số form đã làm); Số bài đạt "x / y (z%)" (lần gần nhất có kết quả Đạt, y là số bài đã có kết quả); Điểm TB các bài đạt (điểm lần gần nhất quy về thang 100: score/max×100, một chữ số thập phân); Đang chờ chấm (lần gần nhất `pending`).
- **Chip lọc** Tất cả / Đạt / Không đạt / Chờ chấm kèm số, lọc ở web; chip có số 0 thì ẩn (trừ Tất cả).
- **Bảng** như mockup: Tên bài kiểm tra; Lượt làm "Lượt n / max" + "Nộp lúc …"; Điểm (số lớn, "/max" nhỏ); Trạng thái (chip Đạt / Không đạt / Chờ chấm, form đã đóng ghi thêm) và thao tác. **Không làm** cột/nhãn Nhóm, "Người chấm", "Thời gian làm bài" (server không có, thiết kế không có).
- **Bấm một dòng mở chi tiết ngay dưới dòng** như mockup: các lần làm và đáp án dùng lại nội dung của `MyAttempts` (như trang `?code=` hiện tại); nút "Làm lại lượt n+1" (link tới trang điền form) chỉ hiện khi form đang mở và còn lượt, kèm "Còn lại k lượt". Link `?code=` cũ vẫn mở được (từ thông báo, trang form đã đóng).
- Màu, chữ, khoảng cách theo mockup và bảng "Thông số mockup"; 375px hiện được (bảng thành danh sách thẻ).

### 12H-43 Sidebar dạng cột icon (Dương 03/12/2026)

Dương gửi ảnh mẫu: thanh menu hẹp, mỗi mục là icon ở trên, nhãn ở dưới, căn giữa. Thay cho sidebar 224px / thu gọn 64px.

- **Rộng cố định 84px**, bỏ nút Thu gọn/Mở rộng và khoá `soe.sidebar.collapsed` (cột icon đã gọn, không cần hai trạng thái). Đầu cột chỉ có logo thu nhỏ (`Brand compact`), bấm về Tổng quan.
- **Mỗi mục:** khối dọc căn giữa, icon 22px (nét lucide mặc định) nằm trong vùng tròn 44px, nhãn 12px/500 dưới icon, cách icon 4px; nhãn tối đa 2 dòng, ngắt theo từ, căn giữa (ví dụ "Dynamic Form", "Quản lý Deal", "Dữ liệu được cấp" xuống 2 dòng). Khoảng giữa các mục 8px. Màu thường: icon và chữ `#4B5068`.
- **Đang mở:** vùng tròn 44px nền `primary-soft`, icon và nhãn màu `primary`, nhãn 600. Bỏ vạch dọc 3px. **Rê chuột:** vùng tròn nền `primary-soft`, màu chữ giữ nguyên.
- **Đáy cột:** Cài đặt và Đăng xuất cùng kiểu mục (icon + nhãn), có vạch ngăn mảnh phía trên như hiện tại.
- Giữ `aria-label="Menu chính"`, `title` không cần nữa vì nhãn luôn hiện. Danh sách cuộn được khi màn thấp, không hiện thanh cuộn.
- **Điện thoại (dưới lg):** ngăn kéo giữ dạng danh sách ngang như cũ.
- **Sửa sau xem thật (Dương 04/12):** cột to và thưa quá. Thu lại: rộng **72px**, icon **20px** trong vùng tròn **36px**, nhãn **11px**, icon cách nhãn 2px, mỗi mục cao khoảng **52px**, khoảng giữa các mục **2px**, padding dọc của cột 8px. Nhãn ngắt dòng cân (`text-wrap: balance`) để ra "Quản lý / Deal" chứ không ra "Quản / lý Deal". Logo đầu cột 32px.
- **Sửa lần 2 (Dương 04/12):** bản 72px bị dồn sát: khoảng giữa hai mục (2px) bằng khoảng icon–nhãn (2px) nên nhãn trông như thuộc icon bên dưới; "Quản lý Deal" chạm hai mép. Sửa: rộng **80px**, padding ngang cột 6px; icon 20px trong vùng tròn 36px; icon cách nhãn **4px**; khoảng giữa các mục **10px** (lớn hơn rõ khoảng trong mục); nhãn 11px, tối đa 2 dòng, `text-wrap: balance`, cho phép "Quản lý / Deal" xuống 2 dòng. Màn thấp hơn khoảng 720px thì danh sách giữa cuộn, chấp nhận.
- **Sửa lần 3 (Dương 04/12):** nhỏ hơn một chút: rộng **72px** (padding ngang 6px), icon **18px** trong vùng tròn **32px**, icon cách nhãn 4px, khoảng giữa các mục **8px**, nhãn giữ 11px (thang chữ tối thiểu 11px).
- **Sửa lần 4 (Dương 04/12):** Cài đặt và Đăng xuất ở đáy cột chỉ có icon, không nhãn; giữ `aria-label` và thêm `title` (tooltip) cho hai nút. Vùng tròn 32px như các mục khác, khoảng giữa hai nút 4px.
- **Sửa lần 5 (Dương 04/12):** nhãn sát icon hơn: bỏ khoảng icon–nhãn (0px). Vùng tròn 32px quanh icon 18px đã chừa 7px mỗi phía, nên khoảng nhìn thấy từ nét icon tới chữ còn khoảng 7px, nhỏ hơn rõ khoảng giữa hai mục (khoảng 15px).
- **Sửa lần 6 (Dương 04/12):** khoảng giữa các mục **12px** (thay 8px). Hai nút đáy giữ 4px.
- **Sửa lần 7 (Dương 04/12, so với ảnh mẫu):** mẫu rộng khoảng 75px, icon to và đậm hơn, nhãn 12–13px dễ đọc hơn. Đổi: rộng **76px**, icon **20px** trong vùng tròn **36px**, nhãn **12px/500**, icon–nhãn 0px, khoảng giữa các mục 12px. Màn thấp khoảng 700px được phép cuộn danh sách giữa.
- **Sửa lần 8 (Dương 04/12, "trông thô"):** chữ 500 màu đậm #4B5068 cùng icon đậm làm cột nặng; "Quản lý Deal" chạy sát hai mép. Đổi: rộng **80px**, padding ngang 6px (nhãn không bao giờ chạm mép, rộng tối đa 68px); mục thường icon và nhãn màu **muted-foreground (#646A82)**, nhãn **12px/400**, icon nét **1.75**; rê chuột chữ và icon đậm lên màu chữ chính; mục đang mở giữ vùng tròn primary-soft, icon và nhãn primary, nhãn 600. Nhãn dài hơn 68px xuống 2 dòng ("Quản lý / Deal", "Dynamic / Form") ở mọi máy.
- **Sửa lần 9 (Dương 04/12):** icon và chữ nhỏ lại một chút: icon **18px** trong vùng tròn **32px** (cả hai nút đáy), nhãn **11px**/400 (đang mở 600). Giữ rộng 80px, màu, nét 1.75, khoảng giữa các mục 12px và chỗ ngắt `lines`.
- **Sửa lần 10 (Dương 04/12):** nét icon dày lên một chút: `strokeWidth` 1.75 → **2** (cả hai nút đáy). Chữ giữ 11px/400.
- Chỉ đổi giao diện `apps/web/src/pages/shell.tsx` (`SideNav`, `aside`), không đổi quyền, danh sách mục, route.

### 12H-39 Trạng thái lưu lên thanh trên cùng (Dương 29/11/2026)

Dương: tick ô "Đã kiểm" ở bảng Tiền về (Quản lý Deal) thì chữ "Đang lưu..." nháy rất nhanh ở dưới đáy bảng và bảng giật nhẹ. Nguyên nhân: dòng chân bảng ở `table-view.tsx` (khoảng dòng 537) chỉ hiện khi đang lưu, nên bảng đổi chiều cao mỗi lần ghi. Muốn: trạng thái đang lưu/đã lưu là một chip trên thanh trên cùng, cạnh breadcrumb, màu vàng khi đang lưu và xanh khi đã lưu.

1. **Thành phần chung `SaveStatus`** (`components/ui`): chip nhỏ cao 22px cạnh breadcrumb của top bar. Đang lưu: nền hổ phách nhạt, chữ hổ phách, icon xoay, "Đang lưu…". Đã lưu: nền xanh lá nhạt, chữ xanh, dấu tích, "Đã lưu lúc hh:mm". Lỗi: đỏ, "Chưa lưu được" (nội dung lỗi vẫn báo như hiện có). Chưa sửa gì trong phiên thì không hiện chip.
2. **Không nháy**: chip đã hiện thì giữ chỗ, chỉ đổi màu và chữ; trạng thái "Đang lưu" hiện tối thiểu khoảng 400ms để mắt kịp thấy rồi chuyển xanh; chip có chiều rộng ổn định (không đẩy breadcrumb/nút khác). Không hoạt ảnh nào khác.
3. **Áp ở**: trang bảng Datahub và Quản lý Deal (mọi bảng dùng `table-view.tsx`: ghi ô qua `session.saving` và lưu view tự động `view-autosave`, gộp chung một chip), trình soạn Dynamic Form (thay chỗ hiện trạng thái lưu hiện tại bằng cùng thành phần, giữ ý "Đã lưu nháp lúc"). Bỏ dòng "Đang lưu..."/"Đang lưu view…" ở chân bảng; chân bảng không còn đổi chiều cao vì trạng thái lưu.
4. Ngăn kéo dòng (`row-panel.tsx`) giữ chữ "Đang lưu..." của nó nhưng đổi sang cùng chip (cỡ nhỏ) trong đầu ngăn kéo.

### 12H-40 Tab bảng và tab dashboard trong datahub (Dương 29/11/2026)

1. **Tab bảng đang chọn**: chữ tên bảng màu primary (cùng màu vạch gạch chân), không chỉ vạch. Áp mọi dải tab bảng (Datahub, Quản lý Deal) — sửa ở `tabCls` (`pages/datahub/detail.tsx`), một nơi.
2. **Dải tab dashboard trong datahub** (chế độ Dashboard, hiện là viên thuốc "Dashboard 1 •••" + "+", `pages/datahub/dashboard/dashboard-area.tsx`) dùng đúng cơ chế của dải tab bảng: tab gạch chân, tên đang chọn màu primary, "•••" chỉ hiện ở tab đang chọn/khi rê như tab bảng, nút "+" tạo dashboard, danh sách "Dashboard ▾ (n)" giống "Bảng ▾ (n)" khi nhiều dashboard, cuộn ngang bằng `ScrollStrip`. Dùng lại thành phần của dải tab bảng, không chép code. Giữ testid cũ (grep e2e: stage3*, stage12c*, stage12d2).

### 12H-41 Hạn mức datahub vào tooltip (Dương 29/11/2026)

Dương thấy hàng lọc trang danh sách Datahub hơi rối; chốt: giữ nguyên bộ lọc dạng phân đoạn như hiện tại, chỉ bỏ ô "n / 100 datahub" khỏi hàng, đưa hạn mức vào tooltip của nút "Tạo datahub" ("Đang dùng n/100 datahub"). Hết hạn mức thì nút tắt, tooltip nói lý do. Dynamic Form không có hạn mức kiểu này thì không áp.


### 12H-42 Nút chọn view gộp một (Dương 29/11/2026)

Nút chọn view ở thanh công cụ bảng (`pages/datahub/view-tabs.tsx`): bỏ nền (nút trơn, chỉ hover có nền muted nhạt); gộp mũi tên và "•••" thành MỘT nút "⊞ <tên view> ▾". Menu: danh sách view (dấu tích ở view đang mở), vạch ngăn, "Thêm view", vạch ngăn, các tuỳ chọn của view đang mở (Đổi tên, Sao chép, Về mặc định, Chuyển trái/phải, Xoá; giữ nhãn và điều kiện cũ). Bỏ nút "•••" riêng ("Tuỳ chọn view …"); nút giữ aria "Chọn view, đang ở …".

### 12H-38 Danh sách Dynamic Form giống danh sách Datahub (Dương 29/11/2026)

Dương: trang danh sách Dynamic Form (`/form`) làm giống trang danh sách Datahub (12H-33, mockup split studio). Hiện là danh sách hàng dài, mỗi hàng ba nút. Không đổi quyền, cách tính.

1. **Khối "Truy cập nhanh form gần đây"** trên cùng (cùng kiểu khối "bảng gần đây" của Datahub: tiêu đề 13px/600 hoa có vạch màu, tối đa 4 thẻ ngang: icon, tên form, "n phản hồi · trạng thái"). Nguồn: mục loại `form` trong "Mở gần đây" (`home.recent.list`, lọc phía web, đã lọc theo quyền). Không có mục thì ẩn khối.
2. **Hàng điều khiển** giống Datahub: phân đoạn `Segmented` "Tất cả (n) / Đang nhận (n) / Nháp (n) / Đã đóng (n) / ★ Đã ghim" (Tạm dừng, Chưa mở tính vào Tất cả; trạng thái lấy đúng giá trị server trả, không tự suy), ô tìm "Tìm form hoặc tên bảng…" (lọc phía web theo tên form và tên bảng phản hồi), công tắc thẻ/danh sách (localStorage `soe.form.list-view`, mặc định thẻ).
3. **Thẻ form** (lưới 3 cột từ 1280, 2 cột từ 768, 1 cột dưới đó; cùng kích thước, bo, viền, đổ bóng như thẻ datahub): ô icon 40px màu nhạt theo loại form (Bài kiểm tra: icon clipboard-check, violet; Form công khai: globe, emerald; còn lại: file-text, indigo), tên form (1 dòng, ★ nhỏ nếu đã ghim), dòng phụ "bảng <tên bảng>" muted; vạch ngăn; chân thẻ: chip trạng thái (`STATUS_TONE` có sẵn), "n phản hồi", bên phải "Mới nhất <thời gian tương đối>" hoặc "Chưa có phản hồi". Bấm thẻ mở trình soạn. Menu "•••" góc phải: Mở bảng phản hồi, Nhân bản, Ghim/Bỏ ghim, Chuyển vào thùng rác (giữ nhãn và hành vi cũ, giữ testid cũ ở mục menu). Chip "Có thay đổi chưa xuất bản" hổ phách giữ, đặt ở chân thẻ.
4. **Chế độ danh sách**: bảng gọn như danh sách datahub (cột Tên, Trạng thái, Phản hồi, Bảng, Mới nhất, menu "•••").
5. **Ghim form**: khoá mới `form.pins` của `home.prefs` (tối đa 50; theo mẫu `datahub.pins`: mỗi id phải là form người đó mở được, kiểm bằng hàm quyền form có sẵn, không thì `pin_not_visible`). Web lọc id không còn trong danh sách.
6. Rỗng: giữ `EmptyState` "Chưa có form nào" + nút Tạo form. Lọc/tìm không ra: một dòng "Không có form khớp" + nút xoá lọc. Không thêm dòng giải thích đầu trang. Top bar giữ nguyên (thùng rác, Bài làm của tôi, Chấm bài, Tạo form).

### 12H-37 Màu và chữ của thẻ biểu đồ (Dương 29/11/2026)

Dương xem Tổng quan sau 12H-36 (dashboard Deals đã chỉnh trên máy dev): "chưa đẹp và màu sắc như mockup", "text trong thẻ biểu đồ không giống mockup", "biểu đồ thiếu sắc màu". Áp mọi dashboard. Chỉ web.

1. **Chữ trong thẻ (theo `de_xuat/tong_quan_v2.html`)**: tên thẻ biểu đồ 14px weight 600 màu ink; tên KPI 13px weight 400 muted; số KPI 24px weight 600 tracking-tight (chữ số "SoE Number"), cách tên 6px; nhãn trục 11px màu faint (#94A3B8); nhãn tháng ngắn "T8", tháng 1 hoặc điểm đầu ghi "T1/25" (chỉ cách hiển thị nhãn nhóm tháng trên trục, tooltip vẫn đủ "Tháng 8/2024"). Cột đơn chuỗi không in số trên đầu cột mặc định (mockup không có; số xem khi rê), trục tung tối đa 4–5 vạch, nhãn faint. Tuỳ chọn "Hiện nhãn" của biểu đồ (`o.labels`) bật thì vẫn in.
2. **Màu tươi hơn, vẫn yên**:
   - Cột (dọc và ngang): mọi cột tô gradient indigo (đầu cột #6366F1 → chân #A5B4FC, theo hướng thanh), bo 6px; kỳ gần nhất (chuỗi thời gian) đậm hơn (#4F46E5 → #6366F1). Bỏ kiểu "cột trước nhạt #C7D2FE" của 12H-35. Nhiều chuỗi: mỗi chuỗi một màu bảng màu, cùng kiểu gradient.
   - Đường: mỗi chuỗi một màu bảng màu (indigo, emerald, amber, sky, violet, rose), vùng tô gradient của chính màu đó 22% → 0; điểm cuối mỗi đường có chấm 6px viền trắng và nhãn giá trị cuối cùng màu của đường.
   - Tròn/donut: bảng màu tươi #4F46E5, #10B981, #F59E0B, #0EA5E9, #8B5CF6, #F43F5E, #14B8A6, #94A3B8; khe trắng 2px; chú giải chấm 8px.
   - Thẻ KPI: ô icon 32px bo 10px màu nhạt ở góc phải trên, thay chip loại số đã bỏ: Tiền = indigo (icon ví), Số lượng = sky (icon #), Tỷ lệ = violet (icon %), Ngày = amber (icon lịch). Nền ô màu `*-50`, icon màu `*-600`.
3. **Ô KPI gọn**: bỏ chiều cao tối thiểu 128px của ô KPI gọn (`grid.tsx`), ô cao theo nội dung (khoảng 100px), hàng KPI không để trống dưới số.

**Bổ sung (Dương góp ý, Opus quyết):** bỏ hàng đầu dashboard (tên + chip datahub); chip datahub thành `title` của tab ghim (`tên · datahub`). Bên phải hàng tab một nhóm: "Mở dashboard ↗" · "•••" · vạch 1px · "Ghim dashboard" (dưới 640px chỉ icon; "Được chia sẻ" cũng chỉ icon dưới 640px để tên tab ghim còn chỗ). Tab "Được chia sẻ" đang mở thì chỉ còn "Ghim dashboard". Bộ lọc nằm ngay dưới hàng tab. Testid cũ giữ nguyên.

### 12H-36 Tổng quan một cột (Dương chốt 29/11/2026)

Dương: chia hai cột (dashboard + cột phải 340px) "chưa wow". Mockup chốt: `design/giao_dien_mau/de_xuat/tong_quan_v2.html` (số liệu giả). Thay bố cục 12D-1/12H-35; phần thẻ KPI và biểu đồ của 12H-35 giữ.

Từ trên xuống, một cột rộng tối đa 1320px:
1. Lời chào 20px semibold, ngày cùng dòng chữ thường muted ("Chào buổi chiều, tên · Thứ Năm 27/11/2026"). h1 sr-only cũ giữ cho spec.
2. Dải "Onboarding của tôi" mỏng (thẻ một hàng: icon, tên + "Tuần x/y · còn n việc hôm nay · mốc kế tiếp …", thanh tiến độ 3px, "Mở hành trình →"); chỉ khi có lộ trình đang chạy của mình, như thẻ cũ.
3. Thẻ dashboard trải hết chiều ngang (hàng tab, đầu dashboard, bộ lọc, lưới biểu đồ như 12H-35).
4. Hàng ba thẻ bento ở cuối: "Mở gần đây" (6/12 cột, 4 mục xếp 2 cột, dòng phụ "loại · thời gian"), "Nhắc hẹn sắp tới" (3/12, 3 mục: giờ/ngày bên trái, giờ gần nhất màu primary), "Thông báo chung" (3/12, tin mới nhất: tiêu đề, người · ngày, hai dòng nội dung). Thẻ nào ẩn theo quyền thì "Mở gần đây" giãn ra lấp chỗ. Dưới 1024px xếp dọc.
Cột phải và bề rộng riêng 300/340px của 12H-35 bỏ.

### 12H-35 Tổng quan theo mockup đề xuất (Dương 29/11/2026)

Dương: biểu đồ Tổng quan "chưa wow, chưa trực quan, hơi thô"; làm giống `de_xuat/tong_quan.html`, được sáng tạo thêm (vẫn giữ tinh thần yên, ít chip, màu nhấn chỉ ở chỗ chính). Chỉ web, không đổi API, quyền, cách tính.

1. **Khu dashboard là một thẻ trắng** (bo 16px, viền `border-soft`, bóng nhẹ như `.card` của mockup), trong đó: hàng tab trên cùng ("Được chia sẻ", các tab ghim có icon kéo, "Ghim dashboard" bên phải), dưới là đầu dashboard (tên + chip datahub + "Mở dashboard ↗" + "•••"), bộ lọc gọn một hàng, rồi lưới biểu đồ. Đổi quyết định 12D-2 "bỏ thẻ trắng bọc ngoài": nay theo mockup. Bỏ nền chấm lưới ở đây (đã bỏ ở 12H-20).
2. **Thẻ KPI** (áp mọi dashboard): tên đầy đủ, xuống tối đa 2 dòng, không bị "..." vì chip góc; bỏ chip loại số "Tiền/Số lượng/Tỷ lệ/Ngày" (`KPI_KIND`, 12D-2) vì đơn vị đã nằm trong số và chip ăn chỗ tên. Số to 26–28px, weight 600. So với kỳ trước (đã có khi chỉ số có `compare`) thành chip nhỏ dưới số như mockup ("+12,4% so với kỳ trước", xanh lá tăng / đỏ giảm / xám không so được). Nội dung không để khoảng trống lớn bên dưới: chia đều theo chiều cao ô.
3. **Biểu đồ ECharts** (`lib/dashboard/echart-options.ts`, `echart-more.ts`; áp mọi dashboard):
   - Trục: không vẽ đường trục, đường lưới ngang nét đứt màu `#ECEEF5`, nhãn 11px màu faint, ít nhãn (không đè nhau).
   - Cột: bo đầu 6px, độ rộng tối đa khoảng 28px. Một chuỗi theo thời gian: cột cuối (kỳ gần nhất) màu primary đậm, các cột trước primary nhạt (#C7D2FE), rê chuột thì cột đó đậm (như mockup T1–T12).
   - Đường: nét 2.5px, cong nhẹ (smooth ~0.3), không chấm điểm trừ khi rê, vùng dưới gradient primary nhạt dần về 0.
   - Tròn/donut: vành dày (khoảng 58–78%), khe trắng 2px giữa các phần, chú giải bên phải dạng danh sách chấm màu + tên + % căn phải (như mockup), giữa donut ghi tổng.
   - Tooltip: thẻ trắng bo 10px, viền `border-soft`, bóng nhẹ, chữ 12px, số tabular.
   - Hoạt ảnh vào 500–600ms cubicOut, không thêm hiệu ứng khác.
   - Bảng (`DataTable`): đầu cột chữ nhỏ muted, hàng 44px, số căn phải tabular, viền hàng mảnh.
4. **Cột phải**: "Mở gần đây" mỗi mục một hàng: icon màu theo loại, tên + loại ở trái, thời gian bên phải (như mockup). Giữ thứ tự thẻ hiện có.
5. Không thêm dòng giải thích đầu trang. Dòng "Số liệu trên các dashboard này được tính theo quyền…" ở tab Được chia sẻ và "Muốn thấy dashboard của mình…" thu gọn: giữ ý, đưa vào tooltip hoặc trạng thái rỗng.


Dương dùng thử sau 12G: chữ to quá, nội dung "đấm vào mắt", khoảng trống không rõ, thành phần không phân biệt; dải kỳ Deal chiếm chỗ; thanh công cụ chán, dropdown to; thẻ lựa chọn không màu; chọn nhiều dòng không đoán được; ngăn kéo dòng thô, thiếu nền mờ; Onboarding dài lê thê, hành trình nhiều cờ chồng nhau, thanh cuộn to. Nguyên nhân gốc: agent chỉ xem ảnh mockup, không có thông số; 12G-2 còn tăng thang chữ ngược mockup. **Từ nay bám thông số dưới đây** (Opus rút từ HTML mockup 28/11), thay cho thang chữ 12G-2.

### Thông số mockup (bắt buộc)

| Thành phần | Thông số |
| --- | --- |
| Thang chữ | **số nguyên 11/12/13/14/15/18/24px**, không dùng cỡ lẻ .5 (mockup có, gom về thang: 11.5→12, 12.5→13, 13.5→14, 14.5→15). Tối thiểu 11px (số đếm, chip, chú thích), vì dấu tiếng Việt khó đọc dưới 11px |
| Chữ thân, ô bảng | 13px; chữ phụ, nhãn, nút thanh công cụ 12px; chú thích, chip 11px. Trang đọc (bài Knowledge, trang điền form) chữ nội dung 14–15px; ô nhập ở điện thoại 16px |
| Tiêu đề | tiêu đề trang/khối lớn 18px bold; tiêu đề thẻ 15px semibold; số KPI 24px bold; top bar 15px semibold |
| Độ đậm | 500 chữ thường của nút/menu, 600 nhãn và tiêu đề nhỏ, 700 tiêu đề; không dùng 400 cho nhãn nút |
| Sidebar | cột icon 84px theo 12H-43 (icon 22px trong vùng tròn 44px, nhãn 12px dưới icon); ngăn kéo điện thoại: mục cao 35px, chữ 13px/500, màu #4B5068, bo 9px, icon 16px |
| Top bar | cao 48px, padding ngang 16–20px, chỉ top bar có blur (`bg-white/85 backdrop-blur-md`) |
| Nút | cao 28px (thanh công cụ) hoặc 32px (thường), 36px ô nhập form; padding ngang 10px; chữ 12–12.5px; bo 7–9px |
| Bảng | hàng tiêu đề 36px chữ 11.5px/600 màu #646A82 nền #F8F9FB; hàng thân khoảng 42px chữ 13px; cột # 48px chữ 12px màu slate-400, đổi primary khi rê; vạch #EEF0F6 |
| Thẻ | padding 16px (p-4), thẻ lớn 20px; bo 14–16px; khoảng giữa thẻ 12–16px; vùng main padding 24px dọc, 16–32px ngang |
| Thang khoảng cách | **4/6/8/12/16/24/32px** (thêm 20 cho thẻ lớn, 2 cho py chip). Icon↔chữ trong nút/chip 6; giữa nút trong cụm 8; giữa phần trong thẻ 12; padding thẻ và giữa thẻ 16; giữa khu vực lớn 24; lề trang 24 dọc, 24–32 ngang. Khoảng trong một khối luôn nhỏ hơn khoảng giữa các khối. Dùng `gap`/`space-y` ở khung cha, không margin lẻ trên con. Padding ngang nút 10 (nút 28px) hoặc 12 (nút 32px) |
| Chip lựa chọn | chấm tròn 6px + nền nhạt + viền nhạt cùng màu + chữ đậm cùng màu, 11.5px/600, bo full; lựa chọn chưa gán màu thì **tự gán theo thứ tự** trong bảng màu, không để xám |
| Popover/menu | rộng 192–330px, bo 12–14px, viền slate-200, bóng xl, padding dọc 6–8px, chữ 12.5px; dòng menu cao 32px |
| Ngăn kéo chi tiết | thẻ nổi `top/bottom/right 12px`, rộng tối đa 490px, bo 18px, bóng 2xl; nền sau `slate-900/20` + `backdrop-blur 2px`; trượt vào 300ms ease-out (nền mờ 200ms); đầu ngăn kéo có chip # dòng + chip giá trị chính; nội dung chia ô bo 12px nền nhạt, chữ 13.5px; chân: Đóng + một nút chính |
| Modal | nền `slate-900/25` + blur 2px, hiện bằng fade-up |
| Hiệu ứng | `fadeUp` 240ms `cubic-bezier(0.16,1,0.3,1)` cho popover/thẻ mới; đổi màu nền 120–140ms; thu gọn sidebar 220ms cùng đường cong; tôn trọng `prefers-reduced-motion` |
| Thanh cuộn | 5–6px, rãnh trong suốt, con trượt `rgba(148,155,180,.35)` bo full, rê thì đậm hơn; dải tab/thanh công cụ ẩn thanh cuộn (`no-scrollbar`) |
| Bóng | thường `shadow-2xs`; popover `shadow-xl`; ngăn kéo `shadow-2xl` |

Agent làm giao diện **được đọc đoạn HTML mockup của đúng thành phần** (grep theo class/id), không chỉ xem ảnh.

### Quyết định

1. **Dải kỳ Deal thành một nút trên thanh công cụ** (giống cụm chọn kỳ `h-8` của mockup Deal), chỉ hiện ở bảng theo kỳ: "📅 Quý 4/2026 ▾". Bảng nhỏ khi bấm: chọn Tháng/Quý/Năm, lùi/tới, **"Toàn bộ thời gian"** (mới), ô "Theo kỳ chung", và một dòng nói rõ lọc gì: Deals "Deal liên quan đến kỳ (theo ngày bắt đầu và ngày đóng)" + cách hiểu kỳ; Index "Lọc theo cột Tháng". Mặc định vẫn Quý này. Đổi Module 4 mục 11a.
2. **Thanh công cụ gọn kiểu Lark:** nút 28px chữ 12–12.5px; công cụ đang bật tô primary nhạt và có số ("Lọc 2", "Cột 1"); không còn ô tick rời: "Theo kỳ chung" vào nút kỳ, "Cho phép leader sửa deal của tôi" vào "•••" (hoặc cạnh Chia sẻ). Dropdown của công cụ theo thông số popover.
3. **Chọn dòng kiểu Lark** (thay quy định "trái mở, phải chọn" 28/11): rê vào số thứ tự thì hiện ô tick; tick để chọn, tick nhiều dòng, Shift chọn dải, ô tick ở tiêu đề chọn hết; bấm số (hoặc icon mở rộng hiện khi rê) mở chi tiết dòng; chuột phải không còn chọn. Cảm ứng: chạm số mở, ô tick luôn hiện khi đang có dòng được chọn.
4. **Thẻ lựa chọn có màu** theo bảng thông số.
5. **Ngăn kéo chi tiết dòng** theo bảng thông số.
6. **Onboarding gọn trong khoảng một màn hình:**
   - Hành trình: mỗi tuần một mốc; checkpoint **không vẽ nhãn trên con đường** nữa, chỉ một huy hiệu nhỏ trên mốc ("⚑3", màu theo trạng thái xấu nhất: trễ cam, đạt xanh, chưa tới xám). Rê hiện tooltip danh sách checkpoint, bấm mở ngăn kéo tuần. Chiều cao khối hành trình cố định khoảng 160–200px, cuộn ngang nếu nhiều tuần.
   - Dải "Bạn đang ở" gọn một hàng; không lặp số liệu.
   - Phần tuần hiện tại: danh sách việc gọn (dòng 36–40px), checkpoint bên phải; nội dung dài thì thu lại có "Xem thêm", không kéo trang dài.
7. **Không lồng tab trong tab** (Dương 28/11): trong một khung đã có tab thì không đặt thêm hàng tab con. Lọc phụ dùng chip/nút phân đoạn nhỏ gắn vào tiêu đề danh sách, hoặc một dòng "Xem đã xong (n)" ở cuối danh sách. Ví dụ chuông → Nhắc hẹn: bỏ hàng "Sắp tới | Đã xong", danh sách là việc sắp tới, cuối có "Xem đã xong (n)".
8. **Thùng rác không phải tab** (Dương 28/11): thùng rác là nút icon (kèm số nếu có) trên top bar hoặc trong "•••", mở trang/ngăn kéo riêng, như Datahub đang làm. Không đặt chung hàng với bộ lọc dữ liệu.
9. **Chỉ có một nhóm thì không có tab/bộ lọc** (Dương 28/11): ví dụ Dynamic Form chỉ hiện "Form của tôi" thì bỏ hàng tab; thùng rác thành nút icon trên top bar. Rà toàn app: tab hay bộ lọc chỉ có một lựa chọn thật thì bỏ.

10. **Bảng chọn kỳ đọc từ trên xuống** (Dương 28/11, thay bản 12H-2): (1) "Hiện deal trong" — nút chọn nhanh [Quý này] [Tháng này] [Năm nay] [Toàn bộ], nút đang chọn tô primary; dưới là "‹ Quý 1/2021 ›" + khoảng ngày, chỉ hiện khi đang ở một kỳ (lùi/tới giữ đơn vị đang chọn). (2) "Tính deal vào kỳ khi" — radio 4 cách, mỗi cách một dòng giải thích (Liên quan đến kỳ: nhận, đóng hoặc còn chạy trong kỳ; Nhận trong kỳ: ngày bắt đầu trong kỳ; Đóng trong kỳ: ngày đóng trong kỳ; Dự kiến chốt: ngày dự kiến chốt trong kỳ); chỉ ở bảng Deals. (3) Cuối: công tắc "Áp dụng cho cả trang Deal" (thay "Theo kỳ chung") + mô tả bật/tắt. Không có tiêu đề "Kỳ chung". Nhãn nút trên thanh công cụ ghi đúng trạng thái: "Quý 1/2021", "Toàn bộ thời gian", "Quý 1/2021 · riêng bảng này".
