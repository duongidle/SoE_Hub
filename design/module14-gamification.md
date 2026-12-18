# Module 14 — Gamification (game thi trực tiếp kiểu Kahoot)

> Trạng thái: **Đã chốt phần lớn** (16/12/2026): Dương đã duyệt cơ chế, lịch sử 60 ngày, ghi Datahub ở đợt 1, bộ nhận diện riêng và 2 ngoại lệ ở mục 11. Ảnh câu hỏi làm ở đợt 1 và host xem lại từng câu trong Datahub (chốt 16/12). Không còn câu hỏi mở. Thêm 17/12: bằng điểm chung hạng, đồng tổ chức và chơi thử (mục 8a). Chưa có code. Mockup: `mockups/gamification/index.html`.
> Phụ thuộc: Module 0 (registry, executor, SSE), Module 1 (quyền), Module 7 (Dynamic Form: `config.ts`, `quiz.ts`), Module 2 (ghi kết quả ra bảng Datahub).
> Nguồn Kahoot đã đọc: support.kahoot.com, bài "Kahoot! question types" (cập nhật 27/11/2026) và "How points work" (cập nhật 29/11/2026).

## 1. Mục đích và phạm vi

Một người (host) chiếu câu hỏi lên màn lớn trong buổi đào tạo hay chia sẻ. Nhân viên mở điện thoại, nhập mã PIN, trả lời trong thời gian đếm ngược. Trả lời đúng và nhanh thì được nhiều điểm. Sau mỗi câu có bảng xếp hạng, cuối game có bục vinh danh.

Đã chốt với Dương (16/12):
- Người chơi chỉ là nhân viên (có tài khoản, không phải Guest). Khoảng 100 người một phòng.
- Điểm game không liên quan Onboarding.
- Soạn game trong menu riêng **Gamification**, không lẫn vào danh sách form.
- Loại câu hỏi và cách chơi theo Kahoot, không tự chế. Chỉ lấy cách chơi, không lấy nhận diện của Kahoot (không màu tím, không 4 hình tam giác/thoi/tròn/vuông, không nhạc). Giao diện theo `chuan-giao-dien.md`.
- Lịch sử phòng giữ 60 ngày (mục 5).
- Ghi kết quả ra Datahub làm ngay ở đợt 1 (mục 9).
- Giao diện và hiệu ứng giống Kahoot, nhưng logo, tên, bộ hình, màu và âm thanh là của riêng mình (mục 1a).
- Đồng ý 2 ngoại lệ: tín hiệu game trong lúc chơi không qua outbox, không ghi audit từng câu trả lời (mục 11).
- Ảnh minh hoạ câu hỏi làm ở đợt 1 (mục 4).
- Host xem lại từng câu ai trả lời gì trong Datahub: ghi 2 bảng Tổng kết và Chi tiết (mục 9).
- Bằng điểm thì chung hạng, không phân định thêm (chốt 17/12). Bục vinh danh cho nhiều người đứng chung một bậc (mục 6).

Không dùng nhận diện của Kahoot (logo, tên, bộ hình, màu đặc trưng, nhạc). Dương chốt 16/12: tự làm bộ nhận diện riêng, xem mục 1a. Cách chơi, nhịp màn hình và hiệu ứng làm giống Kahoot.

Không làm: chế độ tự chơi không host (Kahoot gọi là assigned/self-paced), đội chơi, nhạc, AI soạn câu hỏi trong đợt 1.

## 1a. Bộ nhận diện riêng của game (Dương chốt 16/12)

- **Tên và logo**: tạm gọi **SoE Play**, logo tạm là biểu tượng lucide `sparkles` màu tím trong ô bo góc trắng. Tên chính thức chờ Dương đặt.
- **Bộ ô đáp án**: 6 ô màu đậm, mỗi ô một hình trắng đặc cỡ lớn, không có ô vuông bọc hình. Không in chữ A–F lên ô (chỉ đọc cho trình đọc màn hình, ví dụ "Đáp án A, hình ngôi sao"); người mù màu phân biệt bằng hình. Mọi màu đều đạt tương phản từ 4,5:1 trở lên với chữ trắng (đã đo).

| Ô | Hình (lucide, tô đặc) | Màu | Tương phản với chữ trắng |
|---|---|---|---|
| A | `star` ngôi sao | đỏ hồng #e11d48 | 4,7 |
| B | `hexagon` lục giác | xanh dương #2563eb | 5,2 |
| C | `moon` trăng | cam #c2410c | 5,2 |
| D | `zap` tia sét | lục #15803d | 5,0 |
| E | `cloud` mây | vàng đất #a16207 | 4,9 |
| F | `flower` bông hoa | xanh ngọc #0e7490 | 5,4 |

- Đúng/Sai: Đúng là ô lục #15803d kèm `check`, Sai là ô đỏ hồng #e11d48 kèm `x`.
- Lưu ý (16/12): 4 màu đầu cùng họ đỏ, xanh, cam, lục như Kahoot vì đó là các màu bão hoà dễ đọc nhất với chữ trắng. Hình, sắc độ và cách bố trí là của mình. Nếu Dương muốn tách hẳn khỏi Kahoot thì đổi 4 màu đầu, còn lại giữ nguyên.
- **Kiểu dáng** (Dương duyệt làm lại style 16/12): màn chiếu và điện thoại dùng chung một nền tím chuyển sắc (#3b1a8c sang #6d28d9) có hoạ tiết hình học mờ (sao, lục giác, tròn, vuông, độ mờ 7%). Chữ trong game dùng font Nunito đậm (800–900), riêng phần còn lại của app vẫn là Be Vietnam Pro. Ô đáp án, khung câu hỏi, nút chính có bóng đáy cứng để trông như nút bấm. Nút chính trên nền tím là nút trắng chữ tím. Thanh trên cùng khi đang chơi chỉ còn số câu (1/5) và mã PIN; loại câu và mức điểm hiện ở màn đếm 3-2-1 và màn giới thiệu câu. Câu dài trên 60 ký tự hoặc đáp án dài trên 30 ký tự thì tự thu nhỏ chữ để không tràn.
- **Màn điện thoại**: cùng nền tím; đổi sang nền lục #15803d khi đúng và nền đỏ hồng #e11d48 khi sai hoặc hết giờ. Có thanh thời gian chạy lùi trên cùng. Sau khi gửi, máy hiện lại đáp án đã chọn. Bục vinh danh dùng huy chương vàng, bạc, đồng.
- **Hiệu ứng**: đếm 3-2-1 trước mỗi câu; vòng đồng hồ chạy lùi; số câu trả lời tăng dần; cột kết quả mọc lên, ô sai mờ đi; bảng xếp hạng trượt đổi chỗ và số điểm chạy lên; bục vinh danh mọc lần lượt hạng 3, 2, 1 rồi bắn pháo giấy. Tắt hết khi máy bật "giảm chuyển động".
- **Âm thanh** (cần tài sản âm thanh có bản quyền hoặc tự làm; host bật/tắt được, điện thoại mặc định tắt):
  1. Nhạc chờ ở sảnh (lặp).
  2. Nhạc nền khi đang trả lời (lặp, nhanh dần 5 giây cuối).
  3. Tiếng tích đếm 3-2-1 và 5 giây cuối.
  4. Hết giờ.
  5. Công bố đáp án.
  6. Đúng, sai (trên điện thoại nếu bật).
  7. Đổi chỗ bảng xếp hạng.
  8. Trống dồn và kèn ở bục vinh danh.
  Mockup dùng tiếng bíp tạo bằng trình duyệt chỉ để minh hoạ nhịp, không phải âm thanh thật.

## 2. Loại câu hỏi: Kahoot có gì, mình làm gì

| Loại Kahoot | Kahoot quy định | Mình làm | Đợt |
|---|---|---|---|
| Quiz | 2–6 đáp án, ít nhất 1 đúng, câu hỏi 120 ký tự, đáp án 75 ký tự | `single_select` (1 đúng) hoặc `multi_select` (nhiều đúng) | 1 |
| True/False | 2 đáp án cố định | `single_select` 2 lựa chọn Đúng/Sai cố định | 1 |
| Poll | Không tính điểm | `single_select`/`multi_select` không có `answer`, `points` = 0 | 1 |
| Type answer | 1–4 đáp án chấp nhận, mỗi cái 20 ký tự, không phân biệt hoa thường, thời gian 20 giây–4 phút | `text` với danh sách đáp án. **Chấm đã có sẵn** trong `quiz.ts` (`normText`: bỏ hoa thường, khoảng trắng thừa, bỏ dấu trừ khi bật `match_accents`) | 1 |
| Slider | Điểm = 20% tốc độ + 80% độ chính xác, có khoảng sai số | `number` + `answer {min,max}` đã có; cần công thức điểm mới | 2 |
| Puzzle | Xếp 3–4 mục đúng thứ tự | Kiểu nhập mới "xếp thứ tự" | 2 |
| Word cloud | Không tính điểm, 20 ký tự | `text`, gom từ ở màn host | 3 |
| Open-ended | Không tính điểm, 250 ký tự | `long_text` | 3 |
| Scale / NPS | Không tính điểm | `scale` đã có | 3 |
| Pin answer, Drop pin | Chạm lên ảnh | **Cắt**: cần vùng chạm trên ảnh, ít dùng trong đào tạo nội bộ | — |
| Brainstorm | AI gom nhóm rồi bình chọn | **Cắt**: hệ thống không dùng AI cho việc này | — |
| Slides | Trang chiếu không hỏi | **Dời**: dùng tạm khối `heading`/`text` sau | — |

Khác với danh sách bàn trước (cần Dương biết):
- Quiz cho tới **6** đáp án, không phải 4.
- Kahoot **không còn cộng điểm chuỗi trả lời đúng** (answer streak). Chuỗi chỉ hiện cho vui. Mình làm giống: hiện chuỗi, không cộng điểm.
- Câu nhiều đáp án đúng: Kahoot **không cho điểm từng phần**, sai một cái là 0. Mình tắt `partial` cho game.
- Type answer không cần viết chấm mới, đã có trong `quiz.ts`.

## 3. Cách tính điểm (theo Kahoot)

- Mỗi câu chọn mức điểm: số nguyên từ 0 đến 2000, gợi ý 0, 500, 1000 (chuẩn, mặc định), 2000 (gấp đôi); 0 là không tính điểm (Dương đổi 18/12, trước đó chỉ có 0, 1000, 2000). Công thức bên dưới nhân theo mức. Thời gian trả lời gõ số giây bất kỳ từ 5 đến 240.
- Thời gian mỗi câu: 5 giây đến 4 phút (Type answer tối thiểu 20 giây).
- Điểm câu đúng = `round(điểm_câu × (1 − (thời_gian_trả_lời / thời_gian_câu) / 2))`.
- Trả lời trong 0,5 giây đầu: đủ điểm. Trả lời đúng lúc hết giờ: nửa điểm. Sai hoặc không trả lời: 0.
- Ví dụ: câu 1000 điểm, 20 giây, trả lời đúng ở giây thứ 6 → 1000 × (1 − 0,3/2) = 850 điểm.
- Thời gian trả lời tính bằng **đồng hồ máy chủ**, không tin giờ điện thoại (xem mục 6).

## 4. Soạn game (tận dụng Dynamic Form)

Một game là một form có cờ `kind = 'game'`. Không viết trình soạn mới, dùng lại trình soạn form, ẩn những phần game không dùng.

- Bảng `forms` thêm cột `kind text not null default 'form'` (migration 0072, số tiếp theo sau 0071). `form.form.list` thêm lọc `kind = 'form'` để game không lẫn vào danh sách form.
- Game không cần bảng đích (`table_id` đã cho phép rỗng).
- Mỗi câu hỏi thêm 2 trường trong `QuestionSchema` (chỉ dùng khi `kind='game'`):
  - `time_limit`: số giây, 5–240 (Type answer ≥ 20). Mặc định 20.
  - `points_mode`: số nguyên 0 đến 2000 (đổi 18/12). Mặc định 1000.
- Kiểm tra game nằm **một chỗ** trong `config.ts` (hàm `checkGame`), chạy khi phát hành:
  - Chỉ khối phẳng: không `show_if`, `reveal`, `page_break`, `group`.
  - Chỉ các kiểu đợt 1: `single_select`, `multi_select`, `text`.
  - Câu hỏi ≤ 120 ký tự, đáp án ≤ 75 ký tự, 2–6 đáp án; Type answer 1–4 đáp án chấp nhận, mỗi cái ≤ 20 ký tự.
  - Câu có điểm phải có `answer`. Poll thì không có `answer` và `points_mode = 0`.
  - Tối đa 100 câu một game.
- **Ảnh minh hoạ câu hỏi** (làm ở đợt 1, Dương chốt 16/12). Dùng lại kho tệp S3 và API tệp đã có (`modules/system/files.ts`), chỉ thêm trường `image` (id tệp) trên câu hỏi:
  - Tải ảnh lên bằng `file.upload.init` → PUT lên S3 → `file.upload.complete` (quyền `file:write`, đã có). Tệp thuộc người soạn.
  - Giới hạn riêng cho game, kiểm ở lệnh phát hành: JPEG, PNG, WebP hoặc GIF, tối đa 5 MB (thấp hơn giới hạn chung `FILE_MAX_BYTES` 25 MB, vì ảnh phải tải nhanh trên máy chiếu).
  - Ảnh hiện ở trình soạn và màn chiếu của host, không hiện trên điện thoại (giống Kahoot; điện thoại chỉ có nút đáp án).
  - Tín hiệu `soe_game` **không mang ảnh hay link ảnh**. Link tải của S3 là link có hạn (mặc định 5 phút, `DOWNLOAD_URL_TTL_SECONDS`), nên màn host tự lấy link cho câu sắp hỏi qua `game.room.media` lúc vào phần giới thiệu câu. Có 3–5 giây giới thiệu để ảnh kịp tải.
  - `game.room.media` gọi `assertFileDownload` như mọi chỗ cấp link tệp, và chỉ host gọi được. Không ghi audit mỗi lần (ảnh là nội dung game, không phải tải tài liệu), khác `file.download.url` đang ghi audit `always`.
  - Bản chụp câu hỏi trong phòng giữ id tệp. Người soạn xoá ảnh sau khi mở phòng thì màn chiếu hiện ô trống, game vẫn chạy.

Menu **Gamification** (mới): nút **Vào phòng** cho người chơi (nhập PIN), danh sách game của tôi, nút Tạo game, mở trình soạn, nút **Mở phòng** trên game đã phát hành, lịch sử phòng đã chơi. Danh sách có đủ 4 trạng thái (đang tải, trống, lỗi, không có quyền).

## 5. Bảng dữ liệu (migration 0072, Cần API mới)

| Bảng | Cột chính | Ghi chú |
|---|---|---|
| `game_rooms` | `id`, `form_id`, `form_version`, `host_id`, `pin` (6 số), `status`, `current_index`, `answers_open_at`, `deadline`, `questions jsonb` (bản chụp câu hỏi kèm đáp án), `lock_join`, `seq`, `created_at`, `ended_at` | `pin` duy nhất khi phòng chưa kết thúc (unique index có điều kiện). Bản chụp giúp sửa form giữa chừng không ảnh hưởng phòng đang chơi |
| `game_players` | `room_id`, `user_id` (khoá chính kép), `nickname`, `score`, `streak`, `correct_count`, `joined_at`, `last_seen_at`, `kicked` | Biệt danh 1–20 ký tự, không trùng trong phòng (không phân biệt hoa thường) |
| `game_answers` | `room_id`, `question_index`, `user_id` (khoá chính bộ ba), `answer jsonb`, `received_at`, `elapsed_ms`, `correct`, `points` | Khoá chính chặn trả lời 2 lần |

Trạng thái phòng: `lobby → intro → question → reveal → leaderboard → (intro câu sau | ended)`; `cancelled` khi host huỷ. `intro` là 3–5 giây hiện câu hỏi trước khi mở nút trả lời (Kahoot cũng làm vậy).

Dung lượng: 100 người × 20 câu = 2.000 dòng `game_answers` một buổi. Rất nhỏ. Job dọn xoá phòng đã kết thúc quá **60 ngày** (Dương chốt 16/12), xoá kèm người chơi và câu trả lời. Kết quả đã ghi ra Datahub thì vẫn còn trong bảng Datahub.

## 6. Cơ chế chạy và khả năng đáp ứng

Hệ thống hiện tại (đọc code): 1 VPS, 1 tiến trình api + 1 worker, pool DB 10 kết nối, outbox quét mỗi 1 giây, SSE đi đường outbox → worker → `pg_notify('soe_sse')` → SseHub, mỗi tín hiệu kiểm tra quyền `canSee` cho từng kết nối.

Vì sao game không đi đường outbox chung:
- Outbox thêm tới ~1 giây trễ, đếm ngược sẽ lệch giữa các máy.
- 100 kết nối × `canSee` cho mỗi tín hiệu là tốn vô ích, vì quyền xem phòng chỉ cần kiểm 1 lần.

Cách làm đề xuất:
1. **Lệnh game** (bắt đầu, câu tiếp, công bố đáp án) đổi trạng thái trong DB và gọi `pg_notify('soe_game', …)` ngay trong giao dịch. Postgres chỉ gửi khi giao dịch commit, nên không bao giờ gửi trạng thái chưa lưu.
2. Nội dung tín hiệu là **trạng thái công khai**: `room_id`, `seq`, `status`, câu số mấy / tổng, nội dung câu, loại câu, mã + nhãn đáp án, `time_limit`, `answers_open_at`, `deadline`, `server_now`. Khi công bố thêm đáp án đúng và số người chọn từng đáp án (Gõ đáp án: các đáp án chấp nhận và số người đúng / sai / không trả lời; Bình chọn: không có đáp án đúng). Bảng xếp hạng gửi top 5. Không bao giờ chứa đáp án khi câu còn mở. Giới hạn 120/75 ký tự giữ tín hiệu dưới 8 KB (giới hạn của `pg_notify`).
3. **Luồng riêng mỗi phòng**: `GET /api/v1/game/rooms/:id/stream` (Cần API mới). Kiểm quyền 1 lần lúc kết nối (là host, hoặc là người chơi chưa bị mời ra). Tín hiệu "đã có X người trả lời" chỉ gửi cho host.
4. **Đồng hồ**: điện thoại tính độ lệch từ `server_now`. Máy chủ nhận câu trả lời nếu tới trước `deadline` + 0,5 giây (bù mạng). `elapsed_ms = received_at − answers_open_at`, kẹp trong khoảng 0 đến thời gian câu.
5. **Gửi câu trả lời**: `INSERT … ON CONFLICT DO NOTHING` vào `game_answers`, chấm ngay bằng `quiz.ts`, trả về "đã nhận" (không nói đúng sai trước khi công bố). Khi tất cả người chơi còn trong phòng đã trả lời thì tự chuyển sang công bố.
6. **Hết giờ không cần hẹn giờ ở máy chủ**: màn host gọi lệnh công bố khi đồng hồ về 0. Nếu màn host mất mạng, lần đọc trạng thái kế tiếp tự coi câu đã hết giờ khi qua `deadline` + 0,5 giây.
7. **Công bố**: một câu `UPDATE` cộng điểm, chuỗi, số câu đúng cho cả phòng. Điện thoại nhận tín hiệu rồi tự lấy kết quả của mình qua `game.player.me` (rải ngẫu nhiên 0–300 ms để 100 máy không gọi cùng lúc). Hạng = số người có điểm cao hơn + 1. Bằng điểm thì chung hạng (Dương chốt 17/12), không phân định theo thời gian hay thứ tự vào phòng. Ví dụ 2 người cùng hạng 1 thì người kế tiếp là hạng 3. Bục vinh danh lấy mọi người có hạng 1, 2, 3; nhiều người chung một bậc thì đứng cạnh nhau trên bậc đó. Bảng xếp hạng giữa các câu xếp người bằng điểm theo biệt danh A–Z chỉ để hiển thị ổn định, không đổi hạng.
8. **Rớt mạng / tải lại trang**: điện thoại mở lại luồng, gọi `game.room.state` lấy trạng thái hiện tại, tiếp tục chơi. Câu đã trả lời vẫn giữ. Deploy giữa buổi làm rớt luồng khoảng 3 giây rồi tự nối lại.

Ước tải mỗi câu: 100 lần gửi câu trả lời + 100 lần lấy kết quả trong khoảng 20 giây, tức vài chục yêu cầu một giây lúc cao điểm, mỗi yêu cầu 1–2 câu SQL nhỏ. Pool 10 kết nối nhiều khả năng đủ, nhưng **chưa đo**. Trước khi code màn đếm ngược phải chạy thử 100 kết nối giả với đường `soe_game` và ghi số đo vào tài liệu (nguyên tắc 8 "đo trước khi khẳng định").

Giới hạn tốc độ chung theo người dùng (`RATE_LIMIT_MAX`) không ảnh hưởng người chơi (mỗi người vài yêu cầu một câu). Màn host gọi nhiều hơn nhưng vẫn thấp.

## 7. Lệnh và truy vấn (tất cả Cần API mới)

| Tên | Loại | Ai gọi | Việc |
|---|---|---|---|
| `game.game.list` | query | người soạn | Danh sách game (form `kind='game'`) của tôi |
| `game.room.open` | command | host | Tạo phòng từ game đã phát hành, sinh PIN, chụp câu hỏi |
| `game.room.join` | command | người chơi | Vào phòng bằng PIN + biệt danh |
| `game.room.state` | query | host, người chơi | Trạng thái công khai hiện tại (dùng khi nối lại) |
| `game.room.stream` | HTTP SSE | host, người chơi | Luồng tín hiệu của phòng |
| `game.room.start` | command | host | Từ sảnh sang câu 1 |
| `game.room.reveal` | command | host | Đóng câu, chấm, công bố |
| `game.room.next` | command | host | Bảng xếp hạng → câu tiếp, hoặc kết thúc |
| `game.room.skip` | command | host | Bỏ câu đang hỏi, không tính điểm |
| `game.room.lock` | command | host | Khoá / mở cửa vào phòng |
| `game.room.kick` | command | host | Mời một người ra |
| `game.room.end` | command | host | Kết thúc sớm (còn lại không tính) hoặc huỷ |
| `game.answer.submit` | command | người chơi | Gửi câu trả lời |
| `game.player.me` | query | người chơi | Điểm, hạng, đúng/sai câu vừa rồi của tôi, điểm cộng câu này, chuỗi, biệt danh người ngay trên mình và khoảng cách điểm (giống Kahoot: "Kém Hà Vy 120 điểm") |
| `game.room.results` | query | host | Kết quả cả phòng, xuất bảng |
| `game.room.media` | query | host | Link tải có hạn của ảnh câu sắp hỏi |
| `game.room.history` | query | host | Các phòng đã chơi của một game |
| `game.room.export` | command | host | Ghi kết quả phòng ra bảng Datahub (mục 9) |

Các lệnh host đều kiểm `seq` (phiên bản trạng thái) để 2 lần bấm liên tiếp không nhảy 2 câu.

## 8. Quyền và AI

- Soạn game và mở phòng: dùng quyền có sẵn `form:form:create` (mọi vai thành viên đều có). Không thêm quyền mới.
- Chơi: mọi thành viên (không phải Guest), chỉ cần biết PIN.
- Kết quả phòng: người dẫn phòng đó và chủ game xem.

### 8a. Đồng tổ chức và chơi thử (Dương chốt 17/12)

- **Share game**: chủ game share cho người khác cùng sửa. Ai được share là **đồng tổ chức**. Hiện code form chỉ chủ form sửa được (`loadOwnForm` trong `form/shared.ts`), chưa có chia sẻ quyền sửa (Cần API mới). Học theo danh sách người được sửa của tài liệu Workspace (`ws_doc_perms`, `workspace/doc-rights.ts`).
- **Áp dụng cho cả Dynamic Form**: Dương chốt share Dynamic Form cũng phải có quyền sửa, không riêng game. Đây là thay đổi của Module 7, lúc code phải cập nhật thiết kế Module 7 trong repo.
- **Chia quyền**: đồng tổ chức được sửa game, chơi thử, mở phòng thật và dẫn game. Chỉ chủ game được share thêm người và xoá game.
- **Share kèm bảng Datahub**: share form hoặc game thì mặc định share luôn bảng kết quả của nó (game là 2 bảng Tổng kết và Chi tiết) qua `dh_shares` theo từng bảng (`datahub.share.set`, `collab.ts`). Mức quyền mặc định là **sửa dữ liệu** (`edit_data`), Dương chốt 17/12. Lưu ý: đồng tổ chức sửa được kết quả game trong bảng; chủ game hạ xuống xem được trong Datahub. Bỏ share game chỉ gỡ những dòng share do game tạo (cần cột đánh dấu nguồn), không gỡ share chủ bảng tự cấp.
- **Ghi Datahub**: ai dẫn phòng cũng bấm được, kết quả luôn ghi vào bảng của chủ game, chạy dưới quyền chủ (`ownerCtx` trong `form/shared.ts`).
- **Chơi thử**: nút **Chơi thử** cạnh Mở phòng. Phòng gắn cờ `trial`. Chủ game và đồng tổ chức mở được; **ai có PIN cũng vào chơi được, trừ Guest, như phòng thật** (Dương đổi 18/12/2026; trước đó chỉ chủ game và đồng tổ chức vào được, người khác thử nhiều người chơi bị báo không có phòng). Người mở phòng vẫn tự vào chơi được. Chạy y hệt game thật. Không có nút ghi Datahub, không vào lịch sử phòng; xoá sau khi kết thúc ít nhất 10 phút (để người chơi xem được hạng cuối), không vào thêm được. Thêm cột `game_rooms.trial boolean`.
- **Sửa cùng lúc**: lưu game bắt buộc gửi `version` (API lưu form hiện để tuỳ chọn); ai lưu sau nhận lỗi "đã có người sửa, tải lại".
- **Chủ game nghỉ việc**: chuyển dữ liệu (`form/transfer.ts`) đổi chủ game; danh sách đồng tổ chức giữ nguyên.
- AI: menu mới `gamification` trong `AI_MENUS`. AI được soạn game (giống soạn form). AI **không được** gửi câu trả lời thay người chơi (giống quy định nộp bài kiểm tra).

## 9. Kết quả sau game (ghi Datahub làm ở đợt 1, Dương chốt 16/12)

- Luôn lưu trong các bảng game, xem ở Lịch sử phòng (giữ 60 ngày).
- Ở bục vinh danh và màn kết quả có nút **Ghi ra bảng Datahub** (`game.room.export`). Chỉ bấm được sau khi phòng kết thúc, nên việc ghi không chạy trong lúc đang chơi.
- **Host xem lại từng câu ai trả lời gì ngay trong Datahub** (Dương chốt 16/12). Mỗi lần ghi tạo hoặc ghi tiếp vào **2 bảng** của game:

| Bảng | Mỗi dòng là | Cột |
|---|---|---|
| Tổng kết: "Kết quả game: <tên game>" | 1 người chơi trong 1 phòng | Người chơi (user), Biệt danh, Điểm, Hạng, Số câu đúng, Số câu, Phòng (PIN + ngày), Ngày chơi |
| Chi tiết: "Chi tiết game: <tên game>" | 1 người chơi × 1 câu | Tổng kết (liên kết tới dòng bảng Tổng kết), Người chơi, Phòng, Câu số, Câu hỏi, Loại câu, Đáp án đã chọn (chữ, ví dụ "B. Hỏi số lượng và khu vực"), Đúng/Sai/Không trả lời, Điểm, Thời gian trả lời (giây) |

  Không làm mỗi câu một cột, vì mỗi game có số câu khác nhau. Dạng dòng thì lọc, nhóm theo câu hay theo người được bằng công cụ Datahub có sẵn.
- Host chọn **bảng của game này** (lần đầu tạo mới 2 bảng, game nhớ bảng qua `forms.table_id` cho bảng Tổng kết và một khoá trong `forms.options` cho bảng Chi tiết) hoặc **bảng có sẵn** (hệ thống thêm cột còn thiếu). Bình chọn vẫn ghi vào Chi tiết, cột Đúng/Sai để trống.
- Dung lượng: 100 người × 20 câu = 100 dòng Tổng kết + 2.000 dòng Chi tiết mỗi phòng.
- Cách ghi: hàm ghi dòng chung của Datahub `applyRowOps` (như `form/fill.ts`), tối đa 500 dòng một lần gọi (`DH_BATCH_MAX`). 2.000 dòng nên **chạy nền trong worker** bằng hệ thống việc nền của Datahub (`registerJobRunner`, như việc nhập file), chia 5 lô: ghi Tổng kết trước để có id dòng, rồi ghi Chi tiết kèm liên kết. Màn host hiện "Đang ghi…" rồi báo xong qua thông báo việc nền có sẵn.
- Ảnh hưởng tới phòng khác đang chơi: sự kiện dòng mới của Datahub đi outbox làn `bulk`, còn tín hiệu game đi kênh `soe_game` riêng, nên không chặn nhau. Phần chung duy nhất là DB (pool 10). Bài đo tải ở bước 1 phải chạy thêm một lần ghi 2.000 dòng trong lúc 100 người đang chơi phòng khác.
- Ghi lại lần hai cùng một phòng: cập nhật dòng cũ theo (Phòng, Người chơi) và (Phòng, Người chơi, Câu số), không nhân đôi.
- Khi code cần kiểm: host thiếu quyền tạo bảng Datahub thì chỉ cho chọn bảng có sẵn; dùng việc nền của Datahub từ module khác có cần mở hàm dùng chung không.

## 10. Thêm vì hệ thống cần

- Cột `forms.kind` và lọc trong `form.form.list`.
- Kênh `soe_game` và luồng SSE riêng mỗi phòng (không qua outbox).
- Job dọn phòng cũ.
- Bài đo tải 100 người trước khi code đếm ngược.

## 11. Thay đổi so với quy định đã chốt (Dương đã duyệt 16/12)

1. **Tín hiệu game trong lúc chơi không đi qua outbox** (Module 0 quy định mọi sự kiện qua outbox). Dương đồng ý 16/12. Lý do: outbox trễ ~1 giây và kiểm quyền từng tín hiệu không hợp với đếm ngược. Tín hiệu trong lúc chơi chỉ có giá trị vài giây, mất thì điện thoại tải lại trạng thái.
   - Điều kiện: chỉ tín hiệu trong lúc chơi (vào phòng, sang câu, hết giờ, công bố, bảng xếp hạng) đi kênh `soe_game`. Sự kiện nghiệp vụ **phòng kết thúc** và **đã ghi kết quả ra Datahub** vẫn đi outbox như mọi sự kiện khác, để sau này gắn automation hay thông báo được.
   - Bắt buộc khi code: `pg_notify` không gửi lại tín hiệu đã lỡ. Điện thoại và màn host phải so `seq`; thấy `seq` nhảy cóc, hoặc luồng vừa nối lại, thì gọi `game.room.state` tải lại ngay. Kết nối LISTEN của api rớt thì phải tự nối lại.
2. **`game.answer.submit` không ghi audit từng lần** (`audit: "none"`). Dương đồng ý 16/12. Lý do chính: audit bị ngập ~2.000 dòng mỗi buổi, khó tìm thay đổi quan trọng; `game_answers` đã giữ ai, trả lời gì, lúc nào.
   - Điều kiện: các lệnh host vẫn ghi audit: mở phòng, bắt đầu, khoá phòng, mời người ra, bỏ câu, kết thúc sớm, ghi ra Datahub.
   - Lưu ý: `game_answers` bị xoá sau 60 ngày. Phòng đã ghi ra Datahub thì bảng Chi tiết giữ lại từng câu ai trả lời gì, lúc nào, lâu dài. Phòng không ghi ra Datahub thì sau 60 ngày mất dấu vết. Hiện điểm chỉ để vui nên chấp nhận. Nếu sau này điểm dùng để đánh giá nhân viên thì nên bắt buộc ghi Datahub khi kết thúc và xem lại mục này.
3. Câu nhiều đáp án đúng trong game không cho điểm từng phần (khác form kiểm tra), theo đúng Kahoot.

## 12. Câu hỏi còn mở

Không còn. Hai câu cuối Dương chốt 16/12: ảnh câu hỏi làm ở đợt 1 (mục 4), host xem lại từng câu trong Datahub (mục 9).

## 13. Rà phạm vi (theo `kinh-nghiem-quyet-dinh.md`)

| Hạng mục | Quyết định | Lý do |
|---|---|---|
| Quiz, True/False, Poll, Type answer | Giữ, đợt 1 | Đủ cho buổi đào tạo; chấm đã có |
| Đếm ngược, điểm theo tốc độ, bảng xếp hạng, bục vinh danh | Giữ, đợt 1 | Lõi của Kahoot |
| Khoá phòng, mời ra, bỏ câu, kết thúc sớm | Giữ, đợt 1 | Host cần khi điều phối 100 người |
| Bộ nhận diện riêng, hiệu ứng | Giữ, đợt 1 (Dương chốt) | Âm thanh thật cần tài sản riêng; chưa có thì chạy không tiếng |
| Chuỗi đúng (chỉ hiện) | Gộp vào công bố | Một cột, không thêm logic điểm |
| Ghi ra Datahub | Giữ, đợt 1 (Dương chốt) | Lưu kết quả lâu hơn 60 ngày và lọc, báo cáo được |
| Ảnh câu hỏi | Giữ, đợt 1 (Dương chốt) | Dùng lại API tệp và S3 có sẵn, chỉ thêm trường và 1 truy vấn |
| Bảng Chi tiết từng câu trong Datahub | Giữ, đợt 1 (Dương chốt) | Host cần xem lại từng câu; chạy nền vì 2.000 dòng |
| Slider, Puzzle | Dời, đợt 2 | Công thức điểm và kiểu nhập mới |
| Word cloud, Open-ended, Scale | Dời, đợt 3 | Không tính điểm, cần màn host riêng |
| Pin answer, Drop pin, Brainstorm | Cắt | Lý do ở mục 2 |
| Đội chơi, tự chơi, nhạc | Cắt | Không cần cho nội bộ |

Các bước con đợt 1 (mỗi bước ≤ 5 việc):
1. Đo tải: script 100 kết nối giả nghe `soe_game`, đo trễ. Ghi số đo.
2. Migration 0072 (`forms.kind`, 3 bảng game), `checkGame`, lọc `form.form.list`.
3. Lệnh phòng: open, join, start, reveal, next, skip, lock, kick, end, state + luồng SSE.
4. Gửi câu trả lời, chấm, `player.me`, `results`, `history`, job dọn 60 ngày.
5. Ghi ra Datahub (`game.room.export`): 2 bảng Tổng kết và Chi tiết, chạy nền trong worker. Ảnh câu hỏi (`image`, `game.room.media`, giới hạn 5 MB).
6. Web: menu Gamification + trình soạn (ẩn phần thừa, thêm thời gian và mức điểm).
7. Web: màn host (sảnh, câu hỏi, công bố, xếp hạng, bục).
8. Web: màn điện thoại (vào phòng, chờ, trả lời, kết quả) + kiểm tra tối thiểu.

Ước token đợt 1 (ước, chưa đo): khoảng 2–3 triệu token cho 8 bước (thêm Datahub 2 bảng chạy nền, ảnh câu hỏi và phần hiệu ứng) nếu mỗi bước đọc lại đúng phần code liên quan. Bước 1 rẻ nhất, bước 3 và 6 tốn nhất.

Chưa đọc hết khi viết bản này: `ban-do-code.md` (chỉ tra theo từ khoá), các file `*-quyet-dinh-khi-code.md` lớn (chỉ đọc mục liên quan Module 0, 7). Trước khi code phải đọc phần Module 7 trong `ban-do-code.md`.

## Dương chốt 18/12/2026: nhạc nền và theme (bước 14H)

- **Nhạc nền do host gắn, không đưa nhạc vào repo.** Mỗi game có 3 ô: Sảnh chờ, Lúc trả lời câu hỏi, Bục vinh danh. Mỗi ô nhận một trong ba nguồn:
  - Tệp tải lên (MP3, M4A, OGG, tối đa 10 MB), dùng kho tệp S3 như ảnh câu hỏi. Link tải có hạn, lấy lại khi vào phòng (như `game.room.media`).
  - Link file nhạc trực tiếp.
  - **Link YouTube** (Dương cần). Phát bằng YouTube IFrame Player API, khung ẩn. Biết trước các giới hạn: có thể có quảng cáo, video chặn nhúng thì không phát. Phải phát hiện lỗi (`onError`) và báo ngay ở nút nghe thử khi soạn. Lúc chơi thì im lặng, không chặn game.
  - Ô trống thì phần đó im lặng.
- Nhạc chỉ phát ở màn host, tự lặp, nhỏ dần khi chuyển màn, có nút tắt/bật tiếng. Trình duyệt chặn tự phát thì hiện nút "Bật tiếng". Điện thoại không phát nhạc.
- Tiếng hiệu ứng ngắn (có người vào, tích tắc 5 giây cuối, chốt câu, đúng/sai, bục) tạo bằng Web Audio, không cần tệp.
- **Theme dựng sẵn** chọn theo game: 4–6 theme (tím SoE Play mặc định, xanh biển, xanh lá, cam, nền tối, Tết). Áp cho màn host và màn điện thoại. Không cho tải ảnh nền riêng (chữ khó đọc trên máy chiếu).
- Nhạc và theme lưu trong cài đặt của game, bản chụp lúc mở phòng giữ nguyên.

## 14. Game nội bộ và công khai (Dương duyệt 18/12/2026, bước 14J)

**Đổi quy định:** (1) "Người chơi chỉ là nhân viên, không phải Guest" (mục 1): nay tài khoản Guest đã đăng nhập chơi được; Guest vẫn không soạn, không dẫn. (2) Danh sách endpoint không cần đăng nhập (Module 0 mục 16) thêm: vào phòng và chơi của game công khai.

### 14.1 Cài đặt của game
- **Ai được chơi:** Nội bộ (mặc định) / Công khai. Chủ game và đồng tổ chức đổi được. Phòng chụp cài đặt lúc mở; đổi sau không ảnh hưởng phòng đang chạy. Áp cả phòng chơi thử. Game đang có là Nội bộ.
- **Thông tin người chơi** (chỉ game công khai): Biệt danh luôn có, luôn bắt buộc. Bật thêm Họ tên, Email, Số điện thoại, Công ty và tối đa 3 ô chữ tự đặt tên; mỗi ô chọn bắt buộc hay không; kéo đổi thứ tự. Mặc định tắt hết.

### 14.2 Vào phòng
- Nhập PIN (hoặc quét QR) → server cho biết phòng nội bộ hay công khai và các ô cần điền. Phòng nội bộ mà chưa đăng nhập: chuyển đăng nhập rồi quay lại đúng PIN.
- Phòng công khai: mọi ô trên một màn, bấm Vào phòng. Người đã đăng nhập cũng chơi được, họ tên và email điền sẵn, gắn với tài khoản. Email chỉ kiểm dạng, không gửi mã.
- Khi có bật ô thông tin, có một dòng "Người dẫn phòng xem được thông tin này." (người ngoài cần biết ai đọc).

### 14.3 Người chơi không có tài khoản
- `game_players` có mã người chơi riêng; `user_id` được trống. `game_answers` gắn với mã người chơi. Người ẩn danh nhận một mã bí mật ngẫu nhiên trong cookie httpOnly, DB chỉ lưu bản băm, chỉ dùng được cho đúng phòng đó. Tải lại, rớt mạng cùng trình duyệt: chơi tiếp.
- Mã này chỉ gọi được: trạng thái phòng, luồng tín hiệu, gửi câu trả lời, kết quả của mình, ảnh và nhạc của phòng. Không chạm gì khác của SoE Hub.
- Trạng thái công khai và tín hiệu không bao giờ chứa thông tin đã điền, mã tài khoản hay email; chỉ biệt danh. Người dẫn phòng, chủ game, đồng tổ chức đọc thông tin qua lệnh riêng.
- Bị mời ra: mã đó không vào lại được. Lách bằng trình duyệt khác thì dùng khoá phòng.

### 14.4 Chống lạm dụng
- Giới hạn chỉ đếm lần nhập SAI PIN (PIN không có phòng nào), không đếm người vào đúng và không đếm "cần đăng nhập" của phòng nội bộ: chưa đăng nhập 150 lần trong 10 phút mỗi IP (300 người chung Wi-Fi gõ nhầm vài lần vẫn vào được); đã đăng nhập 30 lần trong 10 phút mỗi tài khoản, không tính vào IP: cả trăm người chung một Wi-Fi vẫn vào được. Người chơi đã vào giới hạn theo mã người chơi.
- Tối đa 300 người một phòng. Biệt danh 1–20 ký tự, không trùng trong phòng.
- Ảnh và nhạc của game chỉ tải được khi đã vào phòng đó, link có hạn.

### 14.5 Kết quả và lưu
- Danh sách người chơi ở màn kết quả có thêm các ô đã điền (chỉ host, chủ, đồng tổ chức). Ghi Datahub: mỗi ô một cột ở bảng Tổng kết; cột Người chơi trống với người ẩn danh; ghi lại lần hai vẫn cập nhật đúng dòng theo mã người chơi.
- Thông tin xoá cùng phòng sau 60 ngày. Không ghi thông tin người chơi vào nhật ký hệ thống, không đưa cho AI.

### 14.6 Bước con
- **14J-A (server):** migration, cài đặt, lệnh, quyền, chống dò, xuất Datahub, đo lại tải 100 và 300 người (ngưỡng p95 300 ms). **14J-B (web):** cài đặt trong trình soạn, màn vào phòng, kết quả, e2e, 375px (trang công khai).
