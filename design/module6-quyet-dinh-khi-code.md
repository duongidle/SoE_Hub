# Module 6: quyết định khi code

## 6A1 (22/11/2026)

- **Quyền mới `notification:manage`** (cài đặt thông báo, nhắc hẹn) cho mọi người đã đăng nhập; `notification:read` giữ cho xem. Lệnh `reminder.*` vào menu `notify` bằng luật tên (`ai-policy.ts` RULES).
- **Id chống trùng** là `stableId(ev.id, type)` (và thêm `key` khi một sự kiện sinh nhiều thông báo cùng loại cho một người), không dùng thẳng `ev.id`: một sự kiện có thể sinh nhiều loại cho cùng người (đổi vai trò và bị bỏ).
- **Thay đổi người tham gia deal và Probation KPI** nhận biết bằng `row_history` của đúng giao dịch, không thêm sự kiện mới vào `rows.ts` (phần dùng chung). So `old` và `new` của các cột vai trò `nguoi_tham_gia`; nhiều cột cùng vai trò gộp theo người. "Đổi vai trò hoặc tỉ lệ" nhận biết khi thuộc tính của người đó khác trước (không nói giá trị).
- **Probation KPI sửa sau commit:** người nhận là người trong `dh_tables.key_columns` của dòng; coi là "đã commit" khi trạng thái cũ (hoặc hiện tại nếu không đổi) có nghĩa `committed`; chỉ sửa cột `ly_do_sua` thì không báo.
- **Tiền về xác nhận:** thêm sự kiện `deal.payment.confirmed` từ `payment.confirm`, mang tên deal và người tham gia, không mang số tiền. Một thông báo mỗi deal.
- **Nhắc lặp:** `due_at` luôn là lần nhắc kế tiếp. Bấm Xong ở nhắc lặp không dừng chuỗi (muốn dừng thì xoá); hoãn một nhắc lặp tạo bản sao một lần. Nhắc đã nhắc xong (không lặp) có trạng thái `fired` đến khi bấm Xong; `fired` không tính vào giới hạn 200 (chỉ `pending`). Chạy trễ nhiều ngày: gửi một thông báo, lần kế tiếp tính sau bây giờ.
- **Gắn đối tượng:** nhắc hẹn lưu `object_type` (`deal` | `row`) và id dòng; link dựng lúc gửi từ dòng (route tự kiểm quyền khi mở), không kiểm quyền xem lúc tạo.
- **Kết nối AI sắp hết hạn:** job 08:00 hằng ngày báo kết nối `active` còn dưới 7 ngày, một lần cho mỗi kết nối.
- **Chưa làm (để 6A2/6B):** cờ `morning_digest` đã có, bản tin chưa đọc nó; giao diện chuông và trang Nhắc hẹn; kiểm quyền xem dòng khi dựng link nhắc hẹn; các loại "Kỳ bị khoá", "Template đổi", "Chính sách com mới", "Deal Won chưa chia đủ" (dời theo mục 14).

## Opus rà 6A1 (22/11/2026)

- Nhắc hẹn: nhắc không lặp sau khi gửi ở trạng thái `fired` tới khi bấm Xong, không tính vào giới hạn 200; nhắc lặp bấm Xong thì chuỗi vẫn chạy (dừng = xoá); snooze nhắc lặp tạo bản sao một lần: đồng ý.
- Nhắc gắn dòng không kiểm quyền lúc tạo, route mở link tự kiểm: chấp nhận (nhắc chỉ cho chính mình, nội dung do người đó viết).
- Subscriber thông báo chạy thêm truy vấn cho mỗi `datahub.row.created/updated`: 6A2 thêm lối thoát sớm theo `role_set` của bảng (chỉ bảng Deals, Probation KPI mới đọc tiếp; nhớ đệm theo bảng) và đo một lần import 5.000 dòng vào bảng thường (ghi số vào `progress.md`).
- Mốc typecheck: apps/api 15 lỗi có sẵn (`http/app.ts`, `auth/google.ts`), không phải 0.

## 6A2 (22/11/2026)

- **Subscriber thoát sớm:** `roleSetOfTable` (nhớ đệm 60 giây theo bảng): người tham gia chỉ đọc khi bảng `role_set = deals`, Probation KPI chỉ khi `kpi`. Bảng Đợt thanh toán (cũng có cột vai trò `nguoi_tham_gia`) không còn báo "được thêm vào deal" (đã có ở Deals).
- **Đọc bảng của cây:** bản tin và nhắc hạn đọc bảng gốc của template cây Manager (`roleTable`, quyền hệ thống) rồi lọc theo người nhận như khoá phân chia (Manager thấy hết; người khác thấy dòng có người mình hoặc người mình quản lý trong cột khoá). Không gọi lệnh bằng quyền từng người (một câu SQL cho cả cây).
- **Deal đang mở** = Status không thuộc lựa chọn có `meaning` khác `open` (như forecast); **đợt chưa về** = cột `ngay_tien_ve` trống.
- **Leading:** thuộc tính `vai_tro` = Leading (không phân biệt hoa thường) hoặc cột người tham gia tên "Leading". Deal không có Leading thì không ai nhận mốc `leading` (chưa có quy tắc dự phòng).
- **Người nhận mốc `leader`/`manager`:** Leader hiện tại của người Leading (org hiện tại); Manager của cây. `participants` = mọi người trong các cột người tham gia.
- **Cấu hình theo cây:** `system_settings` (không thêm bảng); quy tắc chưa lưu dùng mặc định. Mốc `on` luôn 0 ngày. Quy tắc nhắc hạn là loại `mandatory`.
- **Chạy bù:** dấu chạy theo ngày mỗi cây; lỡ thì lần sau chạy từ hôm qua. Nội dung ghi ngày hạn, không ghi "N ngày" cố định nên thông báo bù vẫn đúng. Bảng "đã gửi" là khoá duy nhất `notifications(source_event_id, user_id)` (không tạo bảng riêng); thông báo gom có `key = all`.
- **Bản tin:** dùng `morning_digest` (mặc định bật); người không thuộc cây chỉ có phần nhắc hẹn trong ngày. Link bản tin tới `/quan-ly-deal/<bảng Deals>?quick=priority` (6B nối đúng tham số mở view "Ưu tiên hôm nay").
- **Thông báo chung:** quyền mới `notification:announce` (Admin, Manager, Leader); người nhận = người đang hoạt động (kể cả Guest nằm trong cây), trừ người gửi; số người nhận chốt lúc gửi (`announcement_recipients`); thu hồi xoá thông báo khỏi hộp nhưng giữ bản ghi; "đã đọc" tính theo thông báo của người nhận còn `read_at` rỗng (thông báo đã bị dọn thì tính đã đọc). Chưa có giới hạn 10 thông báo/ngày (mục 7), đính kèm, hẹn giờ, sửa (dời).

## Opus rà 6A2 (22/11/2026)

- Chống gửi trùng bằng khoá duy nhất `notifications(source_event_id, user_id)`, không bảng "đã gửi" riêng: đồng ý.
- Chạy bù ghi ngày hạn thật trong nội dung: đồng ý.
- **Sửa ở 6B:** tìm Leading không được so tên cột "Leading". Vai trò người tham gia chỉ có một nơi tính: `apps/api/src/modules/deal/participants.ts` (`Participant.role`, cách `participantsOf` đọc cột theo vai trò `nguoi_tham_gia` và thuộc tính). `due.ts` dùng lại đúng logic đó (tách hàm thuần không ném lỗi thành viên nếu cần), không viết lại.
- **Sửa ở 6B:** thông báo chung gửi theo cây/team **không gồm Guest** (Guest là người ngoài, Module 1 mục 5.2); Guest chỉ nhận khi người gửi thêm lẻ và Guest đó nằm trong phạm vi được cấp của người gửi. Đơn giản nhất: loại Guest khỏi mọi phạm vi, kể cả người lẻ.
- Giới hạn 10/ngày, phân trang `announcement.list_*`, nút Xem trước của quy tắc: dời (`design/update_v1.2.md`).

## 6B (22/11/2026)
- Hai sửa server của Opus rà 6A2 đã làm. Leading của nhắc hạn đọc như lệnh tiền: cây có cột vai trò `vai_tro_cua_toi` thì đọc giá trị vai trò đã lưu của từng người, hàng loạt bằng một SQL (`storedRoles`/`personValues` ở `participants.ts`; `participantsOf` dùng lại `personValues` cho cột thường; `due.ts` `settleLeading`); cây cũ không có cột đó thì rơi về thuộc tính người (`entryRole`/`isLeadingRole`). Không so tên cột. Opus quyết 22/11: cây tắt khoá phân chia (`key_split`) mà vai trò là công thức theo người xem thì không có giá trị vai trò lưu cho người khác Manager; lệnh tiền và nhắc hạn cùng một nguồn nên cùng hành vi (không rơi về thuộc tính, không ép `key_split`). Test bố cục 4 cột: `apps/api/test/notify-due-layout.test.ts` (org riêng, tránh luật gom >50 dòng của các test khác). Thông báo chung loại Guest ở mọi phạm vi (gửi lẻ cho Guest bị từ chối `out_of_scope`).
- Chuông toast: SSE không mang nội dung, nên chuông tải lại danh sách khi có tín hiệu và toast các thông báo `important` chưa đọc mới thấy lần đầu.
- "Nhắc tôi" nằm ở `RowPanel` (ngăn chi tiết dòng), dùng cho cả deal (`object.type = deal` khi bảng `role_set = deals`) và dòng datahub (`row`).
- Trang Cài đặt thông báo ở `/tai-khoan/thong-bao`; tên loại thông báo hiện mã kỹ thuật (chưa có nhãn tiếng Việt từng loại: dời Stage 12).
- Chọn người nhận thông báo chung lấy 200 thành viên đầu của `/org/members` (đủ cho 15–20 người dùng thường xuyên).

## Dữ liệu hệ thống test, phần B (29/11/2026): thông báo

Code: `apps/api/src/scripts/test-system-b/activity.ts`. Bản tin buổi sáng (`runMorningDigest`) và nhắc hạn (`runDueRules`) do job thật chạy cho từng ngày làm việc của 14 ngày qua với tham số `now`; `runDueRules` bỏ qua ngày đã chạy theo khoá `deal.due_rules.last_run:<manager>` nên seed lùi khoá về hôm trước từng ngày rồi đặt lại hôm nay. Số liệu bản tin lấy theo trạng thái deal hiện tại (không dựng lại được trạng thái của ngày cũ). Thông báo tiền về dựng từ sự kiện `deal.payment.confirmed` của đợt seed Deal bằng đúng `render` của loại thông báo.

## v1.2: bản tin chọn giờ/ngày và bốn loại thông báo Deal (16/12/2026, nhánh `feat/notify-v12`)

Phạm vi Dương duyệt 16/12 ("code luôn cái thông báo đi, tớ duyệt luôn"), gồm thêm vai trò cột `doanh_thu_du_kien`.

- **Bản tin:** mỗi người chọn giờ (`morning_digest_at`, HH:MM bước 15 phút, mặc định 08:00) và ngày trong tuần (`morning_digest_days`, 0 = Chủ nhật … 6, ít nhất một ngày, mặc định cả tuần); CHECK ở DB (migration 0070). Job chạy 15 phút một lần; người nhận khi giờ đã chọn ≤ bây giờ ≤ giờ đã chọn + 3 giờ (`DIGEST_WINDOW_MIN`), giờ Việt Nam. Mỗi ngày một lần: đã có bản tin hôm nay (khoá chống trùng cũ) thì bỏ; người đã xét mà không có gì để gửi được ghi vào dấu `digest.morning.checked` (`system_settings`, theo ngày) để lần chạy sau không dựng lại cây. Dấu chỉ ghi người có `notification_settings.updated_at` còn đúng như lúc đọc (đổi cài đặt giữa lần chạy thì không bị đè); `notification.settings.set` đổi giờ/ngày thì xoá người đó khỏi dấu. Cửa sổ 3 giờ không vượt nửa đêm (chọn 23:00 thì chỉ bù tới 23:59): chấp nhận. Bản tin là `normal`, không thuộc `QUIET_BYPASS`, nên trong giờ yên lặng chỉ vào chuông.
- **"Deal bạn Leading bị người khác sửa"** (`deal.leading.edited`): nghe `datahub.row.updated` của bảng `role_set = deals`, đọc `row_history` của đúng giao dịch, chỉ ba cột theo VAI TRÒ `trang_thai`, `ngay_du_kien_chot`, `doanh_thu_du_kien` (không theo tên). Người nhận = người Leading (cùng nguồn `participants.ts`), trừ người sửa. Nội dung chỉ tên cột người nhận XEM ĐƯỢC (`seesColumn` tách từ `TableAccess.canSeeColumn`), không giá trị; không còn cột nào thì không gửi. Gộp: cùng người sửa và cùng kênh (`actor_id`, `via`) sửa lại trong 10 phút tính từ tin ĐẦU của nhóm thì viết lại tin chưa đọc đó (mergeKey); người khác sửa thì tin riêng. Chỉ đẩy (Web Push) tin đầu của nhóm: lần viết lại vẫn báo chuông (SSE) nhưng mang `merged: true`, `createPushSubscriber` bỏ qua; cùng cơ chế áp cho bản tin onboarding hằng ngày (thiết kế Module 9 không nói khác, theo Module 6 mục 5.3). Chạy lại sự kiện (retry) không gửi trùng và không làm tin đã đọc thành chưa đọc: `data.events` giữ id sự kiện đã gộp. Sửa qua Automation vẫn báo, nội dung ghi "(qua Automation)".
- **"Kỳ bị khoá / mở lại"** (`deal.period.changed`): sự kiện mới `deal.period.changed` {manager_id, month, op} phát ở `period.ts` khi chốt và mở lại kỳ. Người nhận = người tham gia deal đóng trong tháng hoặc có đợt tiền về trong tháng. Tháng của ô lấy đúng luật của khoá (10 ký tự đầu, như `inLock` ở `period-guard.ts` và `dateStr` ở `period.ts`) để báo đúng cái bị khoá; ô ngày giờ gần nửa đêm Việt Nam lệch tháng ở cả hai chỗ: nợ chung, sửa cùng lúc.
- **"Chính sách com mới"** (`commission.policy.version`): dòng mới hoặc sửa ở bảng chính sách com của cây có thêm một ngày hiệu lực chưa có. Chống trùng theo bảng + ngày (`sourceKey` mới của `notify.send`), nên tạo rồi sửa cùng ngày chỉ báo một lần. Không có tỉ lệ trong tin.
- **"Template Quản lý Deal thay đổi"** (`deal.template.changed`): sự kiện mới `datahub.template.changed` phát một lần ở mọi lệnh template (trừ đổi thứ tự). Leader/Admin sửa template của một cây thì Manager của cây nhận; Admin đổi bộ mặc định (`system.setting.changed`) thì mọi Manager nhận. Người sửa không nhận.
- **Vai trò cột `doanh_thu_du_kien`** (không bắt buộc, kiểu tiền/số): thêm vào bộ mặc định; cây có sẵn được gắn một lần bằng `ensureExpectedRevenueRoleForAllTrees` (trong `dealDefaultsBeat`): chỉ cột template (`layer IN ('basic','role')`), đúng tên "Doanh thu dự kiến" và kiểu tiền/số (ngoại lệ duy nhất tìm theo tên, chỉ để gắn vai trò), dấu `deal.doanh_thu_du_kien_role:<bảng>`, ghi audit bằng `SYSTEM_USER_ID`. `setTemplateColumnRole` (template-ops) dùng chung, chặn cột riêng/cột không có lớp.
- **Nhớ đệm** của loại Leading (vai trò cột, bảng, 60 giây) xoá theo bảng khi có `datahub.structure.changed` (`dealNotifyCacheSubscriber`), `resetDealNotifyCaches` cho test.
- **Dời:** "Deal Won chưa chia đủ tỉ lệ" (lý do ở `update_v1.2.md`).
- **Nợ biết trước:** tin gộp chưa có cách nói "X và N người khác" (hiện mỗi người sửa một tin); hai worker cùng viết lại một tin cùng lúc có thể mất một tên cột; người đọc tin đúng lúc giữa lần kiểm và lần viết lại thì tin thành chưa đọc lại.
- **Sửa giao diện điện thoại sau e2e (16/12, Dương duyệt):** ô giờ bản tin và giờ yên lặng đổi từ `<input type="time">` (hiện 12 giờ, cắt "AM/PM" khi trình duyệt tiếng Anh) sang `TimeSelect` 24 giờ, bước 15 phút; giá trị giờ yên lặng cũ lệch bước vẫn hiện và giữ (chọn giờ khác thì giá trị đó rời danh sách tới khi tải lại: chấp nhận). Hàng 7 ngày (`WeekdayChecks`) là lưới 7 cột ở điện thoại: ô cao 44px, rộng ~44px, sát nhau không khe 8px vì 375px không đủ chỗ cho cả hai luật (7×44 + 6×8 = 356 > 307); chọn bỏ khe. Từ `sm` các ô theo bề rộng chữ, cách 12px.
