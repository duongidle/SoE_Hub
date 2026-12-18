# Module 7: quyết định khi code

## 7A1 (22/11/2026, Sonnet)

- **Cấu hình `soe-form/1`:** `title`, `description`, `appearance` (tự do), `blocks[]`. Khối: `heading`, `text`, `image`, `divider`, `page_break`, `group` (`blocks`, `show_if`), `question`. Câu hỏi: `id` (mã riêng của form), `input` (kiểu cột hoặc `scale`), `label`, `description`, `hint`, `required`, `default`, `column_id` (KHÓA cột, chỉ ở server), `param` (mã tham số link), `hidden` (trường ẩn), `show_if` (cú pháp lọc Module 0, `field` = id câu), `options[{id,label}]`, `reveal` (`{mã lựa chọn: [id khối]}` cho "Khi chọn thì hiện"), `scale`, `unique_message`. Đối tượng `looseObject`: thêm trường mới (đáp án, điểm của 7A2) không bị cắt.
- **Điều kiện** chỉ nhìn lại câu đứng trước (vị trí đọc, nhóm đứng trước con). Câu ẩn coi như trống với khối sau. Trường ẩn (`hidden: true`) bỏ qua điều kiện, luôn ghi. `reveal` khớp theo mã lựa chọn hoặc tên lựa chọn.
- **Mã lựa chọn:** khi tạo cột từ câu hỏi, cột tự cấp mã `o_xxxx`; mã trong câu hỏi và khoá `reveal` được viết lại theo mã của cột (khớp theo tên). Giá trị ô lựa chọn gửi lên là mã hoặc tên (cột Module 2 nhận cả hai).
- **Trạng thái người điền thấy (`stateOf`):** suy ra từ trạng thái chủ chọn + ngày mở/đóng + số phản hồi tối đa + bảng còn sống. Không lưu "tạm dừng do xoá bảng", nên khôi phục bảng thì form chạy lại. Đủ số phản hồi tối đa thì ghi `closed` luôn.
- **Phiên bản form:** cột Số tên `Phiên bản form`, tạo khi tạo form có bảng và khi xuất bản, tìm theo tên.
- **Câu bị tắt (cột đã xoá):** không vào bản gửi người điền, không chặn xuất bản, không bắt buộc. Chủ chưa nhận thông báo (dời).
- **Chống bấm hai lần:** `attempt_id` duy nhất theo form (`form_responses`), áp cho cả công khai (không có Idempotency-Key). Gửi lại cùng mã trả `replayed: true`. Form nội bộ vẫn nhận `Idempotency-Key` của executor.
- **Kênh ghi:** nộp bằng token/MCP ghi `via = api`/`mcp` (thiết kế 5.1), web và công khai ghi `form`.
- **Công khai:** REST ở `/api/v1/public/forms/:code` (`form.public.get`, `.submit`, `.upload_init`, `.upload_complete`). Trang `/f/<mã>` là việc của web (7B2). Token giờ mở ký HMAC bằng `AUTH_SECRET`: server không tin giờ do trình duyệt gửi. Hằng số spam ở `SPAM` (`fill.ts`), đếm IP trong bộ nhớ một tiến trình (đủ cho một API; nhiều tiến trình thì đếm riêng từng tiến trình).
- **Người điền không có quyền bảng:** `submitResponse` dựng quyền của CHỦ bảng để gọi `applyRowOps`, người tạo dòng là người điền (hoặc "Form công khai").
- **Giới hạn 150 cột:** áp khi bảng có form chưa xoá; `datahub.table.get` trả `max_columns` theo đó.
- **Dời trong 7A1:** thông báo chủ khi cột bị xoá, báo chủ một lần khi bị spam (chỉ ghi nhật ký), chuyển giao form khi đổi chủ datahub, link tiếp tục cho form công khai (đã dời ở mục 14), bảng đích bị xoá cứng thì form mồ côi (khoá ngoại chặn xoá bảng có form; job dọn thùng rác sẽ báo lỗi cho tới khi xoá form: kiểm ở 7A2).

## Opus rà 7A1 (22/11/2026)

- Đạt. Cấu hình công khai lọc `column_id`, đáp án, điểm, `quiz`; gửi bài chỉ ghi cột của câu đang hiện và đã nối.
- Giao 7A2: chuyển giao form theo datahub (mục 9, Module 1 mục 8); kiểm job xoá cứng thùng rác với bảng có form (khoá ngoại); thông báo chủ form khi cột nối câu bị xoá (mục 1.3, bắt buộc).
- Báo chủ form khi bị spam: chỉ ghi nhật ký, không thông báo (dời, `update_v1.2.md`).

## 7A2 (22/11/2026, Sonnet)

- **Cấu hình bài kiểm tra:** `quiz { enabled, scale: "100"|"raw", pass {type: points|percent, value}|null, max_attempts (mặc định 1), show: none|score|score_answers }` ở cấp form; câu hỏi có `answer`, `points`, `partial` (nhiều lựa chọn), `match_accents` (văn bản ngắn), `rubric[{id,label,min,max,weight,floor}]`. Đáp án: một lựa chọn = mã hoặc tên lựa chọn; nhiều lựa chọn = danh sách; số = số hoặc `{min,max}` (áp cho number, currency, percent, rating, scale); văn bản ngắn = danh sách chuỗi (mặc định bỏ dấu và hoa thường, `match_accents` thì phân biệt dấu). Câu tự luận (`long_text`, `attachment`) có `points` là câu chấm tay; một câu chọn/số/văn bản có điểm mà không có `answer` cũng là chấm tay.
- **Nhiều lựa chọn chấm từng phần:** `max(0, đúng − sai) / số đáp án đúng × điểm`; không bật thì đúng hết mới có điểm.
- **Phiếu chấm:** điểm câu = Σ(điểm tiêu chí / thang trên × trọng số) / Σ trọng số × điểm câu. Một tiêu chí dưới điểm sàn thì cả bài "Không đạt" dù tổng đủ (cờ `floor_failed`).
- **Thang 100:** điểm hiển thị = điểm / tổng tối đa × 100, tối đa hiển thị 100; ngưỡng "điểm" so với số hiển thị, ngưỡng "%" so với tỷ lệ thật. Không đặt ngưỡng thì Kết quả để trống (trừ `Chờ chấm`, và `Không đạt` khi dưới điểm sàn).
- **Câu ẩn bởi điều kiện hoặc bị tắt** không tính điểm và không vào điểm tối đa.
- **Số lần làm** đếm theo `form_responses.user_id`; bài kiểm tra bỏ qua "mỗi người một phản hồi". Chưa chặn hai lần nộp đồng thời của cùng một người (hiếm, chỉ có thể vượt số lần một lượt).
- **Cột "Người chấm" là cột Văn bản chứa tên người chấm** (cột Người dùng đòi người đó là thành viên bảng, mà người chấm chủ chỉ định thường không phải). Cột tìm theo tên + kiểu; đổi tên cột thì hệ thống ngừng ghi cột đó (điểm vẫn ở `form_scores`).
- **Cột kết quả tạo khi xuất bản** bài kiểm tra (`ensureQuizColumns`), giống cột Phiên bản form.
- **Người chấm** = chủ + `options.graders` (kiểm là tài khoản người đang hoạt động). Chấm một phần được (lưu từng câu), bài vẫn `Chờ chấm` tới khi chấm hết; chấm lại được. Người làm bài chỉ nhận thông báo "đã chấm xong" khi `show` khác `none`.
- **Người làm bài thấy gì** (`quizView`): `none` thì không có gì (chỉ biết số lần đã làm); `score` thì điểm, Đạt/Không đạt/Chờ chấm; `score_answers` thì thêm điểm từng câu, nhận xét, đáp án đúng của đúng phiên bản đã chấm, chỉ khi form đang `closed`.
- **Đáp án đúng cho người chấm** (`form.grade.get.expected`) có, vì chấm cần.
- **JSON:** câu hỏi mang `column_name` thay `column_id` (mã cột không ra khỏi server); xuất bởi chủ (`form_id`) có đáp án và điểm, xuất bởi người điền (`code`) là bản đã lọc. Nhập `datahub_id` = bảng mới, mỗi câu một cột; nhập `table_id` = ghép theo tên cột + kiểu hợp + chưa bị câu khác dùng + đủ lựa chọn, còn lại vào `unmatched` kèm lý do (`no_column`, `type_mismatch`, `column_taken`, `option_missing`). Lỗi JSON: `details.issues[{path,message}]`.
- **Nhân bản** chép nháp cả đáp án; bảng mới nằm trong datahub của bảng cũ; không chép link, phản hồi, trạng thái (luôn nháp).
- **Chuyển giao:** tất cả form (kể cả trong thùng rác) của người nguồn đổi chủ cùng lúc với datahub (`form/transfer.ts`).
- **Xoá cứng bảng khỏi thùng rác:** bỏ khoá ngoại `forms.table_id` (migration 0027) thay vì đặt NULL, để form tự tạm dừng "bảng bị xoá", giữ phản hồi.
- **Thông báo chủ form khi cột bị xoá:** sự kiện mới `datahub.column.deleted` (không gộp như `datahub.structure.changed`, mang tên và mã cột), chỉ phát từ lệnh `datahub.column.delete` (xoá do đồng bộ template không liên quan form). Bắt buộc, gửi cả cho chính chủ.
- **MCP:** `form_save` có `form_id` thì thay nháp (`form.form.save_json`, câu mới tự tạo cột), không có thì tạo mới (`form.form.import`); `publish: true` xuất bản ngay.
- **Dời:** thời gian làm bài, xáo trộn, chấm lại theo đáp án mới (đã ghi ở mục 14).

## Opus rà 7A2 (22/11/2026)

- Đạt: cột "Người chấm" kiểu Văn bản; sự kiện mới `datahub.column.deleted` chỉ từ lệnh xoá cột; bỏ khoá ngoại `forms.table_id` (form tự tạm dừng khi bảng bị xoá cứng); không đặt ngưỡng thì Kết quả để trống.
- Giao 7B1 sửa: hai lần nộp đồng thời của cùng người vượt số lần làm. Khoá theo (form, người) trong giao dịch gửi bài (`pg_advisory_xact_lock`) trước khi đếm lần làm / "mỗi người một phản hồi"; test hai lần nộp song song chỉ một lần qua khi giới hạn 1.

## 7B1 (22/11/2026, Sonnet)

- **Khoá gửi bài:** `pg_advisory_xact_lock(hashtext(form), hashtext(người))` trong `submitResponse` trước khi đếm lần làm / "mỗi người một phản hồi" (Opus rà 7A2).
- **Server thêm:** `form.form.target_tables` (bảng ghi vào được, loại bảng Deal/gộp/template/đã xoá) để hộp Tạo form "dùng bảng có sẵn" không phải đoán; thông báo "đã chấm xong" trỏ `/form/bai-lam?code=<mã>`.
- **Khoá trong cấu hình (web đặt):** heading/text dùng `text`; image `url`, `alt`; group `title`; `appearance` = `cover`, `logo` (URL), `accent` (khoá bảng màu `ACCENTS`), `width` (`narrow|medium|wide`), `thank_you {text, redirect_url, again}`.
- **Giá trị câu lựa chọn trong điều kiện, đáp án và câu trả lời là TÊN lựa chọn** (không phải mã), vì server chỉ viết lại mã ở `options` và `reveal`, không viết lại `show_if`/`answer`. Đổi tên lựa chọn thì điều kiện/đáp án đang dùng tên cũ phải sửa lại.
- **Kéo thả:** một `SortableContext` cho mọi khối; thả lên đầu nhóm = vào nhóm, thả cạnh con = vào nhóm đó, nhóm không vào nhóm. Thêm khối: bấm ở thanh trái (không kéo từ thanh trái). Nút Lên/Xuống chỉ đổi trong cùng danh sách.
- **Trình soạn lưu nháp:** gửi cả cấu hình sau 600 ms, không dùng `version` (một người soạn). Sau lệnh server đổi nháp (nối cột, tạo cột, nhập JSON, bỏ thay đổi) web xả nháp chờ rồi tải lại nháp từ server.
- **Dời trong 7B1:** đổi kiểu câu đã tạo (xoá và tạo lại), chọn từng Guest trong "Chọn người" (chỉ có mẫu Sale/Data), bảng lựa chọn, ảnh bìa/logo chỉ nhận URL (chưa tải ảnh lên), "Đặt tên cột theo câu hỏi", chấm lại.

## Opus rà 7B1 (22/11/2026)

- Đạt: khoá đồng thời gửi bài; lệnh `form.form.target_tables`; link "đã chấm xong" tới `/form/bai-lam?code=`; thêm khối bằng bấm, kéo thả chỉ đổi thứ tự; dnd-kit.
- **Sửa ở 7B2:** điều kiện (`show_if`), đáp án (`answer`) và giá trị câu lựa chọn phải lưu **mã lựa chọn**, không lưu tên. Lý do: mục 2.2 "đổi tên lựa chọn: cùng mã, câu trả lời cũ hiện tên mới" và mục 2.8 "không bao giờ để chuỗi chết lặng lẽ": lưu tên thì đổi tên lựa chọn làm điều kiện ngừng chạy và chấm sai mọi bài sau đó mà không ai biết. Server chấm và tính điều kiện theo mã; web hiện tên; xuất bản báo lỗi khi điều kiện/đáp án trỏ lựa chọn không còn.
- Môi trường: link hỏng trong `node_modules/.pnpm/node_modules` sửa bằng `rm -rf node_modules/.pnpm/node_modules && pnpm install --frozen-lockfile --prefer-offline --force` (không vá tay). Sau đó `pnpm typecheck` sạch: **mốc mới apps/api 0 lỗi, apps/web 0 lỗi** (15 + 31 lỗi cũ do môi trường).

## 7B2 (22/11/2026, Sonnet)

- **Mã lựa chọn (thay quyết định "TÊN lựa chọn" của 7B1):** `show_if`, `reveal`, `answer` và giá trị gửi bài của câu lựa chọn là **mã** (`o_…`). Server `visibleBlocks` đổi giá trị gửi lên (mã hoặc tên, không phân biệt hoa thường) và giá trị điều kiện của câu lựa chọn sang mã trước khi tính; hàm: `config.ts` `optionIdOf`, `canonValue`, `labelValue` (mã -> tên để hiển thị). Điền sẵn qua link nhận tên, trang điền đổi sang mã, server cũng chịu tên (API, form cũ). Cột đích lưu mã (cột chọn nhận cả mã lẫn tên).
- **Viết lại tham chiếu khi lựa chọn nhận mã của cột** (tạo cột, nối cột, nhập/nhân bản JSON): `config.ts` `remapOptionRefs` đổi khoá `reveal`, `answer`, giá trị điều kiện của mọi khối đọc câu đó; ghép theo mã cũ rồi theo tên. Thay `remapReveal` cũ.
- **Xuất bản báo lỗi có cấu trúc:** `condition_option` (điều kiện trỏ lựa chọn không còn), `reveal_option`, `quiz_answer_invalid` (đáp án không phải lựa chọn của câu), cộng `option_missing` có sẵn (lựa chọn đã bị xoá khỏi cột).
- **Hiển thị cho người:** `correct_answers` (người làm bài thấy khi form đóng) và `expected` của `form.grade.get` trả TÊN lựa chọn; `answers` của danh sách Phản hồi đã là tên (đọc bảng với `labels`).
- **Trang điền `/f/<mã>`** (`pages/form/fill.tsx`): đứng riêng ngoài khung Shell (`shell.tsx` trả `<Outlet/>` trần cho đường `/f/`). Đã đăng nhập thì thử cửa nội bộ `GET /fill/:code`, `not_found` thì thử cửa công khai; chưa đăng nhập thì cửa công khai, không thấy thì hiện "Không tìm thấy form" kèm link đăng nhập (form nội bộ cũng trả không tìm thấy cho người chưa đăng nhập). Nháp: công khai ở `localStorage` (khoá `soe-form-draft:<mã>`, bọc try/catch), nội bộ `PUT /fill/:code/draft` sau 600 ms mỗi lần đổi. Điền sẵn: `?<param>=<giá trị>`; trường ẩn luôn lấy từ link, đè lên nháp. Lỗi theo câu hiện dưới câu và có thêm dải báo; hết giờ/đóng (`reason: form_*`) chuyển sang trang đóng; `rate_limited` hiện câu báo và giữ câu trả lời. Gửi lại ("Gửi phản hồi khác") tải lại form để lấy mã lượt mới; không hiện nút này ở bài kiểm tra.
- **Tải file:** chỉ form công khai (`form.public.upload_*`); form nội bộ chưa có lệnh tải file nên ô Đính kèm hiện ghi chú (dời, `update_v1.2.md`).
- **Sửa test cũ theo mã:** `form-quiz.test.ts` kỳ vọng `answer` của JSON/nhân bản là mã (`o_…`) thay vì tên.


## Câu chỉ dành cho form nội bộ (27/11/2026, sửa lỗi bảo mật)

- Một hàm luật: ops.ts isInternalOnly/internalOnlyIssues (fill_self, input user, input relation). Gọi ở checkPublish khi access public, form.form.update khi đổi sang public (kiểm nháp và bản đã xuất bản; reason internal_only_public) và submitResponse (form công khai: bỏ giá trị trình duyệt gửi cho các câu này, không ghi vào dòng).

## Bài làm của tôi nằm trong Cài đặt (Opus quyết thay Dương, 29/11/2026, 12H-34)
- Admin và Guest có `form:response:submit` nhưng không có `form:form:create` nên không thấy menu Dynamic Form. Thêm "Bài làm của tôi" vào Cài đặt nhóm Cá nhân (`SETTINGS_LINKS` ở `shell.tsx`, cạnh "Góp ý của tôi", icon `ClipboardCheck`, `permission: null`: ai đăng nhập cũng thấy). Route `/form/bai-lam` vẫn cần `form:response:submit` (`ROUTE_PERMISSIONS`, đứng trước `/form`). Trang hiện trong khung Cài đặt hai cột, breadcrumb "Cài đặt / Bài làm của tôi". Nút "Bài làm của tôi" ở trang Dynamic Form giữ, trỏ cùng route.

## Danh sách phản hồi (05/12/2026)
- `form.response.list` đổi id người của câu kiểu `user` thành `users.full_name` (một truy vấn cho cả trang, `userIdsOf` đọc cả dạng có thuộc tính); MCP `form_responses` đi cùng lệnh nên cũng trả tên. Không đổi `toLabel` của kiểu cột user (phần dùng chung).
- Web `responses.tsx`: ngày/ngày giờ theo `input` của câu (`formatDate`/`formatDateTime`), "Tải thêm" theo `next_cursor` (`useInfiniteQuery`), cột "Kết quả" chỉ hiện khi form là bài kiểm tra (`is_quiz`) hoặc có dòng có điểm.

## Trang Kết quả phản hồi kiểu Google Forms, nửa server (05/12/2026)
- `form.response.summary` trả mọi câu có cột nối còn sống (bỏ giới hạn 40). Cả form là 4–5 truy vấn, không phải mỗi câu một: (1) tổng, hôm nay và `answered`/trung bình/nhỏ nhất/lớn nhất của mọi câu trong MỘT SELECT nhiều cột lọc `FILTER`; (2) số lượt mọi lựa chọn bằng một `UNION ALL`; (3) 3 câu văn bản mới nhất bằng một `UNION ALL`; (4) tỉ lệ đúng từ `form_scores.details`; (5) điểm bài kiểm tra như cũ. Giới hạn 100 đối số chỉ áp cho `jsonb_build_object`, không áp cho cột SELECT hay `UNION ALL`.
- **Quy tắc `section`:** tên nhóm (`group.title`) của câu nếu nhóm có tên; không thì tiêu đề (`heading.text`, hoặc `page_break.title` nếu có) gần nhất phía trước theo thứ tự đọc; trước tiêu đề đầu tiên là null. Ngắt trang không có tên không mở phần mới. `index` đếm trong các câu còn cột nối, từ 1.
- Lựa chọn theo thứ tự cấu hình, kể cả 0 lượt; giá trị lạ không có trong cấu hình nối cuối, nhiều lượt trước. Khớp giá trị lưu với lựa chọn theo id, rồi theo tên (không phân biệt hoa thường), rồi qua tên lựa chọn của cột.
- Bài kiểm tra: `correct` từng lựa chọn từ `q.answer`; `correct_rate` = % câu đúng trong các bài đã chấm (không tính bài chờ chấm), null với câu chấm tay hay không chấm điểm; `expected` = nhãn đáp án đúng. Chỉ có ở lệnh của chủ form (`form:form:create`, người khác nhận `not_found`); đường của người điền (`form.public.*`, `quizView`) không đổi.
- `form.response.question`: câu chọn có `respondents` (tối đa 50 người mỗi lựa chọn, mới nhất trước, `row_number() OVER (PARTITION BY v)`) và `respondent_total`; câu khác có `answers` mới nhất trước, cursor `<created_at::text>|<id>` (giữ độ chính xác micro giây), `limit` mặc định 50. Tên người điền = `users.full_name` của `created_by` (một truy vấn `userNames`), form công khai thì null.
- `form.response.get`: điểm đọc từ `form_scores` (không chấm lại), mọi câu kể cả bỏ trống. Chưa có "thời gian làm": hệ thống không lưu.
- Route: Fastify ưu tiên đường tĩnh, nên `/responses/summary` không bị coi là `:row_id` (có test inject).

## Trang Kết quả phản hồi kiểu Google Forms, nửa web (05/12/2026)
- Mockup `design/soe_hub_dynamic_form_ket_qua_phan_hoi_google_forms_style.html`, dựng bằng token và thành phần của app (không màu hex của mockup, không dòng chú thích). Thẻ đầu không lặp tên form: ba ô số (Phản hồi + hôm nay, Câu hỏi, bài kiểm tra: Điểm trung bình + tỉ lệ đạt/chờ chấm, không thì Phản hồi gần nhất), công tắc "Nhận phản hồi" (`form.status` open/paused; form nháp hoặc đã đóng thì tắt, khoá, kèm nhãn trạng thái) và nút "Mở bảng". Xuất Excel nằm ở bảng Datahub, không có nút riêng.
- Ba tab lưu ở URL (`?muc=`, câu đang xem `?cau=`). Tóm tắt: ≤10 câu mở hết, nhiều hơn mở 4 câu đầu, hiện 25 câu mỗi lần; vòng tròn bên phải = % đúng (bài kiểm tra: xanh ≥80, vàng ≥50, đỏ dưới) hoặc % của lựa chọn nhiều nhất. "Sai nhiều nhất" sắp `correct_rate` tăng dần, câu không có tỉ lệ xuống cuối.
- Câu hỏi: phím ←/→ đổi câu trừ khi đang ở ô nhập, danh sách chọn hay nút mở danh sách. Cá nhân: tên người trong danh sách lấy bằng `lookupPeople` theo `created_by` của `form.response.list` (danh sách chỉ có id); form công khai do tài khoản hệ thống điền nên hiện tên tài khoản đó, "Ẩn danh" chỉ khi `name` null.
- Nhãn Đúng/Sai/Chờ chấm chỉ hiện ở câu có điểm tối đa > 0 (câu không chấm điểm, như "Người điền", không có nhãn). Bỏ bảng "Danh sách phản hồi" cũ và ô tìm trong phản hồi: tab Cá nhân và "Mở bảng" thay thế.

### Nhãn dài, tên cột và NFC (14/12/2026)
- Tên lựa chọn của cột chọn nâng từ 100 lên 200 ký tự (`DH_OPTION_NAME_MAX` ở `packages/shared/src/datahub.ts`; dùng ở `normalizeOptions`, `option-rename.ts`, kiểm ở web `column-config.ts`) cho khớp nhãn lựa chọn của form (200). Tên cột vẫn tối đa 100.
- `columnNameFor` (`form/ops.ts`): câu dài cắt ở ranh giới từ và kết bằng "…"; trùng thì thêm hậu tố ` (n)` mà vẫn trong 100 ký tự (cắt lại từ câu gốc, không cắt chồng).
- NFC ở nơi ghi: nhãn lựa chọn và nhãn câu hỏi của form (`form/config.ts`), tên lựa chọn (`OptionSchema`, `OptionIn`), tên cột (`DhNameSchema`) đều `.normalize("NFC")`, nên chuỗi NFD từ file ngoài không còn gây `option_missing` khi publish. Test: `form.test.ts` khối "nhãn dài và chuỗi NFD".

- **Bỏ điểm trung bình gộp mọi form (Dương 14/12, V1-U8):** con số gộp điểm của nhiều bài kiểm tra khác nhau vô nghĩa. Bỏ thẻ "Điểm trung bình" ở đầu danh sách form (còn 3 thẻ: Đang nhận, Phản hồi 7 ngày, Chờ chấm) và bỏ trường `stats.avg_score` của `form.form.list` (`ListStats`; `listStats` ở `ops.ts` thành hàm đồng bộ, không còn truy vấn). Đã grep MCP, dashboard, Bruno: không nơi nào khác dùng. Giữ điểm trung bình theo từng form: thẻ danh sách (`avg_score`/`avg_score_max` của từng form), tóm tắt phản hồi, màn chấm bài.

## V1.2-F: trang chỉnh sửa form theo mockup (Dương chốt phạm vi 16/12/2026)
- Mockup đã duyệt (ngoài repo): thanh thuộc tính bước Thiết kế; các bước Thiết lập, Chia sẻ, Phản hồi (bản v5 kiểu Google Forms). Thay bố cục của mục "Trang Kết quả phản hồi kiểu Google Forms, nửa web (05/12)": Tóm tắt thành lưới 3 cột theo phần; công tắc "Nhận phản hồi" thành menu trạng thái trên top bar ở mọi bước (Đang nhận/Tạm dừng/Đã đóng; form chưa xuất bản hiện "Nháp", menu khoá). Mọi bước rộng 1120px.
- **Đổi so với Module 7 mục 7:** biểu đồ tóm tắt từng câu KHÔNG dùng engine chỉ số Module 3; tính tiếp trong `grade.ts` `questionStats` (đã có từ 05/12, vài truy vấn cho cả form). Lý do: đang chạy, có test, Module 3 phải dựng một chỉ số cho mỗi câu. Mất đi: số tóm tắt không đưa lên dashboard được.
- Giữ "Bỏ thay đổi" và "Có thay đổi chưa xuất bản" trên top bar (mục 2.2; mockup không vẽ), chỉ hiện khi có thay đổi chưa xuất bản.
- Thêm dòng mờ "Nhận thông báo khi có phản hồi mới" (Sắp có) ở Thiết lập > Nhận phản hồi (mục 14 yêu cầu; trước đó chưa có).
- QR: đã có từ V1-E (`qrcode-generator`) trong menu ⋯; đưa ra nút ở thẻ Link, theo đúng link đang hiện, thêm tải ảnh PNG (vẽ ở trình duyệt).
- Dời: thống kê câu Liên kết dòng (phải đọc tên bản ghi ở bảng khác). Cắt: "khoảng nhiều nhất" của câu ngày; ô Trạng thái trong Thiết lập > Chung (trùng menu top bar); chip giờ nhanh (dùng bộ chọn thời gian chung).
- Không có Sonnet trong phiên: mỗi bước F-A…F-E một agent code (Opus) trong worktree riêng, Opus điều phối rà diff và gộp; một agent rà riêng trước PR.
- Cỡ chữ (Dương 16/12): bố cục theo mockup nhưng cỡ chữ theo lớp theme của thang app; `apps/web/src/pages/form/` bỏ hết `text-[Npx]` (10–11→`text-xs`, 13→`text-sm`, 15→`text-base`, 22→`text-xl`, 28–40→`text-2xl`), trừ `fill.tsx` và `renderer.tsx` (trang đọc).
- **Khi code (16/12):**
  - Hộp tích, đếm "Không": câu ai cũng được hỏi thì `no = tổng phản hồi − yes` (ô trống là chưa tích, như Datahub); câu có thể bị điều kiện ẩn (`config.ts` `conditionalIds`) thì `no` = số ô đã lưu `false`, để người không thấy câu không bị tính "Không". `answered = yes + no` (rà soát bắt lỗi thẻ ghi "2 phản hồi" mà thanh hiện 1 Có / 3 Không). Giới hạn đã biết: phản hồi nộp trước khi câu được thêm, và dòng nhập thẳng ở Datahub, vẫn bị tính "Không" vì dữ liệu không phân biệt được; muốn đếm đúng phải lưu `false` cho ô hiện mà không tích, là đổi dữ liệu lưu.
  - `people.others` là số người ngoài top 5, không phải số lượt; % tính trên số người trả lời nên tổng có thể quá 100. `range` so theo chuỗi đã lưu (đúng với ngày; ngày giờ chỉ đúng khi cùng định dạng).
  - Giờ mở/đóng form ở Thiết lập vẫn là ô gõ `DateTimeInput`, KHÔNG dùng bộ chọn thời gian chung như kế hoạch: `TimeRangePicker` chỉ trả ngày (không giờ) và bắt buộc đủ hai đầu, còn `open_at`/`close_at` có giờ và mỗi đầu có thể trống. Đổi bộ chọn dùng chung hoặc quy giờ về 00:00/23:59 đều đổi dữ liệu nên không làm. Gõ sai thì báo dưới ô, không lưu, giữ giờ cũ.
  - Bước Thiết kế giữ bố cục trải hết chiều ngang (canvas theo `WIDTHS`), không vào khung 1120px; các bước khác 1120px.
  - Menu trạng thái: đổi không cần xác nhận (đổi lại được ngay); khi `state` khác `status` (chưa tới giờ mở, bảng bị xoá) menu hiện `state_reason`.
  - Nút Mã QR khoá chỉ khi link thật sự chết (Công khai và đang tắt); tên file PNG `qr-<tên form không dấu>.png`. Công tắc link khoá khi form nội bộ đang bật (luật cũ, server chỉ tắt đường công khai).
  - Thiết lập: mục đang chọn nhớ ở sessionStorage theo form (bước của editor không nằm trên URL). Form công khai khoá sẵn công tắc Bài kiểm tra, trừ khi đang bật thì vẫn cho tắt. Công tắc bước Thiết lập và Chia sẻ dùng chung `settings-rows` `Toggle`.
  - Phản hồi: donut chỉ cho câu một lựa chọn ≤5 lựa chọn (câu nhiều lựa chọn tổng % quá 100 nên luôn là thanh ngang, theo mockup). Câu Liên kết dòng không có thẻ ở Tóm tắt. Đầu thang sao/thang điểm lấy từ cấu hình `published ?? draft`, cùng nguồn server đếm. Ô tìm tab Cá nhân ghi "Tìm trong câu trả lời" (tham số `search` của `form.response.list`), danh sách người chưa có điểm (chưa có trường ở server, ghi ở `update_v1.2.md`).
  - Thanh phải Thiết kế: bật Trường ẩn mà chưa có mã link thì tự sinh từ nhãn (không dấu, `_`, thêm `_2` nếu trùng), theo 2.3b. "Luôn hiện" xoá `show_if`. Nhóm Bài kiểm tra vẫn hiện ở trường ẩn (mockup ẩn), để điểm/đáp án đã đặt còn gỡ được. Chưa làm "Đổi loại câu" (chưa có lệnh, đổi kiểu cột theo Module 2) và ô thả ảnh bìa (chưa có lệnh tải ảnh): cả hai đã nằm trong `update_v1.2.md` Module 7.
  - Dòng "+" chèn câu (16/12, sửa sau ảnh chụp điện thoại): màn cảm ứng hiện mọi dòng cùng lúc nên cuối nhóm có 2 nút "Chèn câu hỏi tại đây" liền nhau (cuối nhóm và sau nhóm). Dòng trong nhóm ghi "Chèn câu vào nhóm"; dòng cuối form ẩn trên màn cảm ứng vì nút "Thêm câu hỏi" ngay dưới làm đúng việc đó (`InsertBar` `className`, `editor.tsx` `list`). Có từ trước trên `main`.

## Chặn xoá bảng đích form (V1.2-O, Dương chốt 16/12/2026)
- Xoá bảng hoặc datahub bị chặn khi có form chưa vào thùng rác trỏ vào bảng đó, mọi trạng thái (`conflict` `table_used_by_form`, `details.forms`, lời báo nêu 5 form đầu rồi "và N form khác"). Form trong thùng rác không chặn. Mã ở Module 2 (`datahub/structure.ts` `assertNoFormTarget`), không đụng `form/`.
- Khôi phục form sau khi bảng đã xoá: giữ cách cũ của `stateOf` (tạm dừng, lý do `table_deleted`), `form.fill.get` trả `config: null`, nộp bị `form_paused`, xuất bản bị `table_deleted`. Có test ở `apps/api/test/datahub-delete-guards.test.ts`.
- Còn lại (thuộc phần form): `form.response.list` trên form mất bảng trả `not_found` "Không tìm thấy bảng." chứ không báo rõ bảng đã xoá; không 500.
## Thông báo có phản hồi mới (v1.2, 18/12/2026, Sonnet)
- Bảng `form_response_watches` (migration 0082; khoá `(form_id, user_id)`): hàng có mặt = công tắc bật. Cũng giữ trạng thái gom để bền qua khởi động lại worker: `window_until` (hết quãng 60 phút của thông báo gần nhất), `pending` (số phản hồi chờ), `seen_events` (50 id sự kiện outbox gần nhất đã đếm, để gửi lại sự kiện không đếm hai lần). Cột cũ `forms.notify_new_response` còn trong bảng nhưng không dùng nữa.
- Luồng: subscriber `form.response.watch` nghe `form.response.submitted`; với mỗi người bật: bỏ qua phản hồi của chính họ và người không còn xem được phản hồi (`canViewResponses`); rồi trong MỘT transaction đếm (`claimEvent`, khoá hàng) và gửi. Sau quãng yên lặng (hoặc lần đầu): báo ngay và mở quãng 60 phút mới; trong quãng: chỉ `pending + 1`. Gửi lỗi thì transaction lùi, sự kiện thử lại sẽ đếm và gửi lại. Phản hồi còn chờ mà quãng đã qua trước khi job chạy: phản hồi mới báo luôn cả số đã chờ.
- Job `form-response-watch-flush` mỗi phút (`runResponseWatchFlush`): hàng `pending > 0` và hết quãng thì `UPDATE ... FOR UPDATE SKIP LOCKED` đặt `pending = 0`, mở quãng mới và gửi trong cùng transaction, `sourceEventId` theo (form, người, `window_until`) nên hai worker không gửi trùng; worker tắt thì lần chạy sau gửi bù (trạng thái nằm trong DB).
- **Opus quyết 18/12 (Sonnet chọn, báo lại):** "xem được phản hồi" = chủ form và đồng tổ chức (họ được chia sẻ bảng kết quả mức Sửa dữ liệu, nên đọc được phản hồi dạng dòng), một hàm `canViewResponses` ở `form/watch.ts` dùng cả lúc bật lẫn lúc gửi. Tab Phản hồi và Thiết lập vẫn chỉ của chủ: chủ bật ở Thiết lập, nhận; đồng tổ chức bật ở thẻ "Thông báo" của bước Chia sẻ (bước duy nhất ngoài Thiết kế họ có). Vì tab Phản hồi chỉ của chủ nên không đặt thêm công tắc ở đó. Link thông báo theo người nhận (Opus sửa 18/12): chủ form `/form/:id?buoc=phan-hoi` (tab Phản hồi); đồng tổ chức `/datahub/bang/<tableId>` (bảng kết quả họ được chia sẻ, `render` ở `form/watch.ts`); bảng đã xoá thì dùng link của chủ.
- Form game, form đã xoá, phản hồi của chính mình, form công khai không có người bật: không báo. Phiếu nháp và phiếu bị chặn spam không phát `form.response.submitted` nên không tới đây.
- Test: `apps/api/test/form-watch.test.ts` (8 ca). E2e: `apps/web/e2e/form-watch.spec.ts`.

## Bỏ số thứ tự câu trong Dynamic Form (Dương 18/12/2026, Sonnet)
- Dương: số "Câu 1, Câu 2…" sai khi form có nhóm, câu ẩn, câu hiện theo điều kiện. Bỏ ở trình soạn, màn điền, chấm bài, phản hồi; không đụng Gamification (`pages/game`, chạy tuần tự nên số đúng).
- Câu gọi bằng tiêu đề, chưa có thì "(chưa có tiêu đề)". Ô chọn câu của Logic dùng `names.ts` `pickerNames`: tiêu đề trùng thì thêm "· Nhóm X", không có nhóm thì "· Trang n" (form nhiều trang), không có thì "· loại câu", vẫn trùng nhóm/trang thì thêm cả loại câu.
- "Bản đồ câu hỏi" của bài kiểm tra: danh sách tiêu đề (một dòng, Tip đủ chữ, cuộn trong khung cao 72), dấu tick = đã làm, vòng tròn = trống, viền accent = đang xem, chấm cam = xem lại, chữ ẩn cho trình đọc màn hình. Câu ẩn theo điều kiện không có trong danh sách. Nhãn "Câu n" và ô số tô màu trên thẻ câu bỏ; tín hiệu đã trả lời nằm ở bản đồ.
- Giữ: "n câu hỏi" ở trình soạn, "Đã trả lời x/y" (x và y đã chỉ đếm câu đang hiện và không ẩn: `qs` lọc `visible` trong `FormRenderer`, nên không cần sửa), số phản hồi, bước "‹ n / tổng ›" ở tab Câu hỏi của Phản hồi (vị trí trong danh sách, không phải số câu). Bỏ mã "Q01" ở tab Câu hỏi và Cá nhân, bỏ tìm theo số ("15", "Q15"), bỏ "Câu a–b" ở đầu phần của Tóm tắt.
- Không đổi dữ liệu, `soe-form/1`, API; `q.index` của API để nguyên. Test: `test/form-names.test.ts`; e2e `stage7.spec` (nhãn ô chọn Logic đổi từ "Câu 3. Bạn thích gì" thành "Bạn thích gì") và `stage12e2.spec` desktop pass.

## 7S-1 Hàng nhiều cột (19/12/2026, Sonnet)
- Cấu hình `row` kiểm ngay ở `FormConfigSchema`: 2–3 cột, mỗi cột ít nhất một khối, `ratio` chỉ cho hai cột, không lồng hàng, không nhóm hay ngắt trang trong cột, mã cột không trùng mã khối hay cột khác. Thay `z.union` bằng `z.discriminatedUnion("type")` cho danh sách khối: lỗi trong một khối giờ báo đúng trường (`blocks[0].input`), trước đây chỉ "Invalid input" ở `blocks[0]`; ca `form-quiz` kiểm đường dẫn lỗi JSON đổi theo.
- Hàng một cột và cột trống: server **từ chối** (trình soạn gấp trước khi lưu). Riêng bản gửi người điền (`publicConfig`) tự bỏ cột trống và gỡ hàng còn một cột (câu bị tắt vì cột bị xoá), nên xuất JSON bản người điền vẫn nhập lại được.
- `Flat.group` đổi thành `Flat.parent` (nhóm hoặc hàng chứa trực tiếp) và thêm `groupOf`. `conditionalIds` và `visibleBlocks` đi theo `parent`. Hàng không có điều kiện riêng.
- Nhân bản form giữ nguyên mã khối (mã chỉ cần duy nhất trong một form); nhân bản một khối ở trình soạn cấp mã mới cho hàng, cột và khối con.
- Kéo thả: một hàm `placeBlock` (web) quyết mọi lần thả, nên vạch chỉ thả chỉ hiện ở chỗ hợp lệ và có đổi. Thả sát mép trái/phải khối khác (24–56px) = thêm cột; hàng đủ ba cột thì rơi về vạch trên/dưới khối trong cột. Hàng không có tay nắm riêng (di chuyển hàng bằng cách kéo khối ra, hoặc "Tách khỏi hàng"). Ngắt trang chỉ ở cấp trên cùng; nhóm chỉ ở cấp trên cùng; hàng nằm được trong nhóm.
- "Sang cột trái/phải": khối vào cột bên cạnh đúng vị trí cũ (hoặc cuối cột nếu cột ngắn hơn). "Đưa vào cạnh khối trên": khối trên là hàng thì thêm cột (khi chưa đủ ba), là khối thường thì tạo hàng hai cột.
- Vạch tỉ lệ: ba nấc 1/3–2/3, đều, 2/3–1/3; kéo bắt nấc gần nhất hoặc phím mũi tên trái/phải (`role="separator"`). Dưới 768px trình soạn và trang điền xếp một cột; xem trước điện thoại dùng prop `stack` vì khung hẹp nhưng cửa sổ thì không.
- Trang điền: cột không có gì để hiện (khối bị điều kiện ẩn, trường ẩn, ảnh không địa chỉ) bị bỏ, cột còn lại giãn ra (hai cột còn hai thì giữ tỉ lệ, ba cột còn hai thì chia đều, một cột thì xếp thường). Thẻ câu trong hàng `p-4`, `min-w-0`, căn mép trên.
- Ba điểm thừa cũ: (1) "(chưa có nhãn)" thành "(chưa có tiêu đề)" (`NO_TITLE` ở `names.ts`) ở thẻ câu, tờ form và mục lục; (2) thẻ phản hồi theo người và ô tìm dùng `questionTitle` (thẻ tóm tắt và trang câu đã dùng); (3) thẻ câu của bài kiểm tra: "Xem lại" và "Bắt buộc/Tuỳ chọn" nằm cùng dòng tiêu đề, mép phải (cột hẹp thì xuống dòng dưới).
- Không có Hoàn tác (Ctrl+Z) ở trình soạn nên kéo thả không đi vào đó. Chưa làm: tay nắm cho cả hàng, kéo bằng bàn phím (đã có menu "•••").
