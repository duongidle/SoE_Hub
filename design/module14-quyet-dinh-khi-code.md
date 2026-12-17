# Module 14: quyết định khi code

## Opus, 17/12/2026 (Dương giao tự dò, tự quyết)

- Migration của Module 14 là `0074` (thiết kế ghi 0072 nhưng 0072, 0073 đã dùng cho R17).
- Mockup đúng là `design/SoE HUB_giao dien v1/mockups/soe-play-mockup-v4.html` (thiết kế ghi `mockups/gamification/index.html`, không có file đó).
- 8 bước ở thiết kế mục 13 gom thành 5 bước con 14A–14E (`progress.md`), mỗi bước một agent Sonnet, chạy nối tiếp.

## 14A: server lõi (Sonnet, 17/12/2026; Dương cho tự quyết, sáng mai xem lại)

**Số đo tải (bước 1 của mục 13, máy dev Mac, một tiến trình, pool 10)**: script `apps/api/test/load/game-signals.load.ts`. 100 luồng SSE thật tới `GET /game/rooms/:id/stream`:
- Trễ `pg_notify` tới máy khách (20 tín hiệu x 100 luồng = 2.000 mẫu): p50 3 ms, p95 5,1 ms, max 6,2 ms (ngưỡng dừng 300 ms).
- Qua lệnh thật `game.room.lock` (20 lần): từ lúc gọi tới khi máy khách cuối nhận, p50 6,6 ms, p95 11 ms, max 22,8 ms.
- 100 lần INSERT `game_answers` rải trong 2 giây, pool 10: p50 0,5 ms, p95 0,6 ms, max 0,9 ms.
- Chưa đo: VPS thật, và lượt ghi 2.000 dòng Datahub chạy song song (thuộc 14B, bước export).

**Quyết định (đổi dữ liệu lưu hoặc luồng dùng, chọn phương án an toàn; Dương xem lại)**
- Quyền `game:room:play` mới (mọi vai thành viên kể cả Admin, không Guest) cho vào phòng, xem trạng thái, nghe luồng. Lý do: Admin không có `form:form:create`, nhưng thiết kế cho mọi thành viên chơi. Soạn, mở phòng, dẫn phòng dùng `form:form:create` như thiết kế.
- `intro` sang `question` không có lệnh: hằng `INTRO_MS` = 4000 ms, câu mở khi tới `answers_open_at` theo đồng hồ máy chủ (`effective`). Cơ sở dữ liệu giữ `intro` cho tới lệnh kế của host. `game.room.state` trả `status` đã tính theo đồng hồ và `time_up` (qua `deadline` + 0,5 s).
- `reveal`: chỉ khi câu đang mở (đã qua intro), host bấm sớm được. `next`: reveal sang leaderboard, leaderboard sang intro câu sau hoặc `ended` sau câu cuối. `skip`: từ intro hoặc question sang leaderboard, ghi chỉ số câu vào cột mới `game_rooms.skipped` (14B: bỏ qua khi tính điểm và export).
- `seq` bắt buộc ở start, reveal, next, skip, end; tuỳ chọn ở lock và kick (idempotent). Tăng `seq` ở mọi lần đổi trạng thái và khoá phòng; vào phòng và mời ra không tăng `seq` (host không bị lỗi `stale_seq` vì có người vào).
- Phòng chưa kết thúc tối đa 10 phòng mỗi host (`LIVE_ROOMS_PER_HOST`): tránh giữ PIN mãi. 14B nên có job kết thúc phòng treo (không động tĩnh nhiều giờ) cùng job dọn 60 ngày.
- Chơi thử (`trial`): host vào được phòng của mình như người chơi (để thử); người khác nhập PIN nhận "không tìm thấy". Kết thúc hoặc huỷ thì xoá cứng phòng, người chơi, câu trả lời (theo thiết kế mục 8a); trạng thái cuối trả về trong kết quả của lệnh kết thúc, sau đó `game.room.state` báo không tìm thấy.
- Host của phòng thật không vào chơi phòng mình (`is_host`). Người vào lại (đã có trong phòng) giữ biệt danh cũ kể cả khi phòng khoá. Người bị mời ra: không vào lại, không đọc trạng thái, luồng đóng ngay.
- Game phát hành giữ `forms.status = 'draft'` và `published_version > 0`; `stateOf` coi game luôn là nháp. Như vậy các endpoint điền form công khai và nội bộ không bao giờ phục vụ game, kể cả khi biết mã link.
- `checkGame`: chỉ nhận khối câu hỏi, từ chối `group` và `page_break` (heading, text... không chặn, game bỏ qua); mỗi lựa chọn phải có `id` (trình soạn game gán); câu `points_mode > 0` bắt buộc có `answer`; câu bình chọn (không `answer`) tự thành 0 điểm trong bản chụp; câu gõ đáp án luôn cần 1-4 đáp án chấp nhận; `time_limit` 5-240 giây (gõ đáp án từ 20); `time_limit`, `points_mode`, `image` để tuỳ chọn trong `QuestionSchema` (không đặt `.default` để form thường không đổi). Ảnh: `checkGameFiles` kiểm khi phát hành (tệp của chủ, đã tải xong, JPEG/PNG/WebP/GIF, tối đa 5 MB).
- Bản chụp `kind` của câu: `gameKindOf` (`quiz`, `multi`, `true_false` khi đúng 2 lựa chọn "Đúng" và "Sai", `poll`, `type_answer`).
- `game.game.create` (thêm vì hệ thống cần): tạo form `kind = 'game'` chưa có bảng đích. Soạn bằng `form.form.save_draft` (14B bắt `version`), phát hành bằng `form.form.publish`.
- Tín hiệu: kênh `soe_game`, JSON `{room_id, seq, kind, audience, data}`, `kind` là `state` (cả phòng, `data` = `publicState`), `players` (chỉ host: số người, biệt danh vừa vào), `answered` (chỉ host, 14B phát), `kick` (cả phòng, `data.user_id`; luồng của người đó tự đóng), `reload` (tín hiệu quá 7.500 byte bị thay bằng `reload`; hoặc LISTEN vừa nối lại). Tín hiệu quá lớn: vòng bảng xếp hạng đã giới hạn top 5 và bục 10 tên.
- AI: mọi lệnh game 14A `aiAllowed: false` (chưa có menu `gamification`; 14B thêm).

**Bàn giao cho 14B**
- `apps/api/src/modules/game/scoring.ts` `scoreQuestion(ctx, room, index)`: điền chấm điểm (gọi trong `game.room.reveal` trước khi đổi trạng thái; ghi `game_answers.correct|points`, `game_players.score|streak|correct_count`). Chấm chọn theo `SnapQuestion.answer` (mã lựa chọn hoặc danh sách đáp án chấp nhận); dùng lại `normText` ở `form/quiz.ts` cho gõ đáp án (chưa export hàm chấm một câu: cần tách `autoPoints`).
- `game.answer.submit`: dùng `effective(room, now).status === 'question'` và `deadline + GRACE_MS`; kiểu `answer` lưu: chuỗi mã lựa chọn (một đáp án), mảng mã (nhiều đáp án), chuỗi (gõ đáp án) — `revealOf` đếm theo đúng kiểu này. Phát tín hiệu `answered` cho host bằng `notifyRoom` (`audience: "host"`); khi mọi người đã trả lời thì tự chuyển sang công bố.
- Việc chưa làm: `game.player.me`, `results`, `history`, `media`, `export`, dọn 60 ngày và phòng treo, đồng tổ chức (`roleIn` và `hostRoom` chỉ biết `host_id`; `game.room.open` chỉ nhận chủ game; `join` trial chỉ host), `version` bắt buộc khi lưu game, menu AI, sự kiện outbox phòng kết thúc.

## 14B: server còn lại (Sonnet, 18/12/2026; Dương cho tự quyết, sáng mai xem lại)

Migration **0075** `game_coedit`: `form_editors`, `dh_shares.source_form_id`, `game_rooms.exported_at`, `dh_jobs.kind` thêm `game_export`.

**Chấm và trả lời**
- Điểm: `gamePoints` = `round(điểm × (1 − (đã_trôi / thời_gian) / 2))`, trong 500 ms đầu đủ điểm, kẹp tỉ lệ tối đa 1 (nửa điểm). Đúng sai chỉ do `form/quiz.ts` `isRightAnswer` (tách từ `autoPoints`; `autoPoints` gọi lại nó nên bài kiểm tra của form không đổi). Câu nhiều đáp án: không điểm từng phần. Gõ đáp án: bản chụp phòng không có `match_accents` nên chấm không phân biệt hoa thường và dấu (như mặc định của form).
- Chuỗi đúng chỉ để hiện. Người không trả lời một câu có chấm thì chuỗi về 0; câu bình chọn không đổi gì (không đổi chuỗi, không điểm). Câu bỏ qua (`skipped`) không chấm. Chấm mỗi câu một lần: chỉ chấm các dòng `correct IS NULL`.
- Công bố tự động khi mọi người chơi (không kể người bị mời ra) đã trả lời: `revealRoom` chung với `game.room.reveal`; khoá dòng phòng và đọc lại trước khi công bố, nên host bấm cùng lúc thì chỉ một bên thắng. Trong phòng chơi thử, host cũng là người chơi nên cũng được tính.
- `game.answer.submit`: `audit: none`, `aiAllowed: false`; thêm chặn cả `via` api/mcp/automation với mã `game_no_ai` (như bài kiểm tra). Nhận tới `deadline` + 0,5 giây. Đáp án phải đúng hình: một mã, danh sách mã (nhiều đáp án), hoặc chữ 1-100 ký tự; sai hình trả `bad_answer`. Trả lại lần hai: `already_answered: true`, không báo lỗi. Host phòng thật không trả lời (không phải người chơi).
- `game.player.me`: `last` là câu vừa công bố (đang ở `reveal`/`leaderboard`/`ended` thì câu hiện tại, đang `intro`/`question` thì câu trước); `null` khi lobby, câu bỏ qua, hoặc câu chưa chấm mà người đó đã trả lời; bình chọn có `correct: null`. `current` cho điện thoại nối lại biết đã trả lời câu đang mở chưa (kèm đáp án đã chọn). `above`: người có điểm cao hơn gần nhất (cùng điểm thì xếp theo biệt danh A-Z); không có thì `null`.
- `game.room.results`: tối đa 500 người, mỗi người có họ tên thật; số liệu mỗi câu gồm số người chọn từng đáp án. `correct` của câu chỉ có sau khi câu đã công bố.
- `game.room.history`: không có phòng chơi thử; chủ game và đồng tổ chức thấy mọi phòng của game, người khác chỉ thấy phòng mình dẫn; tối đa 200 phòng.
- `game.room.media`: chỉ người dẫn phòng (host, hoặc ban tổ chức không chơi trong phòng); lấy ảnh của câu hiện tại hoặc câu kế tiếp, câu xa hơn bị từ chối (`not_yet`); không có ảnh hay ảnh đã xoá thì `url` rỗng; `audit: none`.

**Dọn phòng**: job `game-rooms-sweep` chạy mỗi giờ (phút 07): xoá phòng `ended`/`cancelled` quá 60 ngày kể từ `ended_at`; phòng chơi thử không động tĩnh quá 6 giờ bị xoá; phòng khác quá 6 giờ không động tĩnh thì thành `ended` (động tĩnh = mốc muộn nhất trong `created_at`, `answers_open_at`, `deadline`). Phòng bị job đóng không phát sự kiện `game.room.ended` (không có ngữ cảnh lệnh).

**Ghi Datahub (`game.room.export`)**
- Việc nền riêng kind `game_export` (cùng bảng `dh_jobs`, cùng worker, `datahub.job.get` hỏi tiến độ). Việc thuộc người bấm (người đó nhận thông báo xong hay lỗi, loại "Xuất dữ liệu xong"); phần ghi chạy dưới quyền chủ game bằng `datahub.row.batch` (upsert theo cột duy nhất "Khoá game" = `<phòng>:<người>[:<câu>]`, nên ghi lại thì cập nhật, không nhân đôi). Lô 500 dòng; huỷ việc dừng giữa các lô. 100 người × 20 câu: 100 + 2.000 dòng, xem test `game-export.test.ts`.
- **Cột "Người chơi" là chữ (họ tên), không dùng kiểu Người dùng** như bảng ở thiết kế mục 9: ô Người dùng chỉ nhận thành viên của bảng (phải chia sẻ bảng cho người đó), trong khi người chơi không được thành thành viên (sẽ đọc được kết quả của mọi người). Khoá game chứa mã người dùng nên vẫn truy được.
- Thêm cột "Khoá game" (chữ, duy nhất) vào cả hai bảng: thêm vì hệ thống cần. Bảng Chi tiết có "Tổng kết" (Liên kết dòng một dòng) tới bảng Tổng kết.
- "Số câu" = số câu có chấm đã chơi (không kể bình chọn và câu bỏ qua). Câu đã chơi = chưa bỏ qua và (đứng trước câu hiện tại của phòng, hoặc có người trả lời). Mỗi người × mỗi câu đã chơi một dòng Chi tiết (cả bình chọn, cột Đúng/Sai để trống; không trả lời = "Không trả lời").
- Chọn bảng: **chỉ chủ game** chọn (`datahub_id` để tạo hai bảng mới "Kết quả game: tên" và "Chi tiết game: tên", trùng tên thì thêm (2), hoặc đủ hai bảng có sẵn thuộc datahub của chủ, hệ thống thêm cột còn thiếu; cột trùng tên khác kiểu thì việc lỗi, nói rõ cột). Người dẫn phòng khác chỉ ghi vào hai bảng đã nhớ (`forms.table_id` và `forms.options.game_detail_table_id`); chưa có thì `no_target` "Chủ game chưa chọn bảng". Không chọn được bảng của Quản lý Deal, bảng template, bảng gộp, bảng đã xoá.
- Một phòng chỉ một việc ghi tại một thời điểm (`export_running`). Phòng chơi thử không ghi; phòng chưa `ended` không ghi (`not_ended`).
- Hệ quả của việc game có `forms.table_id`: xoá bảng đó bị chặn tới khi xoá game (như bảng đích của form).
- Sự kiện outbox: `game.room.ended` (khi `finish` kết thúc thật, không phát cho phòng huỷ hay chơi thử); `game.room.exported` (cuối việc ghi, mỗi lần ghi một sự kiện).

**Đồng tổ chức (đổi Module 7, ghi ở `module7-dynamic-form.md` mục 9, 12)**
- Bảng `form_editors`, lệnh `form.editor.list|add|remove|mine` (`form/editors.ts`). Chỉ chủ thêm; chỉ chia sẻ cho thành viên đang hoạt động, không Guest. Đồng tổ chức tự rút được. Dùng cho cả form thường và game.
- Đồng tổ chức làm được: `form.form.get`, `save_draft`, `discard_draft`, `publish` (các bước chạm bảng của chủ chạy dưới quyền chủ), `save_json` (chỉ form không có bảng đích), với game: chơi thử, mở phòng, dẫn phòng, xem kết quả, lịch sử, ghi Datahub vào bảng đã nhớ. Chưa cho: `form.form.update`, câu-liên-kết-bảng (`form.question.*`), trạng thái, link, xoá, nhắc, chấm bài, danh sách phản hồi: vẫn chỉ chủ (Module 7 chưa nêu; chọn hẹp cho an toàn, mở rộng sau nếu cần).
- Phòng: `roleIn` trả `host` cho người dẫn phòng hoặc người của ban tổ chức không chơi trong phòng; người của ban tổ chức đã vào chơi thì là người chơi (nên không bị lẫn hai vai). Phòng chơi thử: chủ và đồng tổ chức vào chơi được, người khác "không tìm thấy". `seq` vẫn chặn hai người cùng bấm.
- `version` bắt buộc khi lưu game (`version_required`); lệch thì lỗi `conflict` "Đã có người sửa, tải lại." (`details.reason = stale_version`, kèm `current_version`). Form thường giữ `version` tuỳ chọn như cũ. Test cũ của 14A thêm `version: 1` (`game-rooms.test.ts`).
- Share bảng kết quả: `dh_shares` theo bảng, `edit_data`, `source_form_id` = form; `ON CONFLICT DO NOTHING` nên share của chủ bảng tự cấp không bị đè, và khi bỏ đồng tổ chức chỉ gỡ dòng có dấu. Chia sẻ lại khi việc ghi tạo bảng mới. Chỉ chia sẻ bảng thuộc datahub của chủ form.
- Chuyển giao (`form/transfer.ts`): đổi chủ, danh sách đồng tổ chức giữ; người nhận thôi là đồng tổ chức (và bỏ share có dấu của họ).

**AI**: menu `gamification` (`AI_MENUS`, nhãn "Gamification", quy tắc `^game\.`). `aiAllowed`: `game.game.list`, `game.game.create`, `game.room.results`, `game.room.history`. Không bật: mở phòng, dẫn phòng, `game.answer.submit`, `game.room.export`, `form.editor.*`. Soạn nội dung câu hỏi bằng `form.form.get|save_draft|save_json|publish` thuộc menu `form` (lệnh form chưa tách menu theo loại game; kết nối chỉ có menu Gamification soạn được game rỗng và đọc kết quả, chưa soạn câu hỏi: ghi ở câu hỏi mở).

## 14C: web menu, trình soạn, đồng tổ chức (Sonnet, 18/12/2026; Dương cho tự quyết, sáng mai xem lại)

Mã: `apps/web/src/pages/game/` (`list.tsx`, `editor.tsx`, `model.ts`, khung `host.tsx` và `play.tsx` cho 14D và 14E), `apps/web/src/pages/form/co-editors.tsx`.

- **Trình soạn là màn riêng, không tách từ trình soạn Dynamic Form.** Game chỉ có danh sách câu phẳng, 5 loại câu, không bảng đích; trình soạn form có ba cột, nhóm, điều kiện, bước, cột bảng nên ẩn gần hết thì còn lại ít. Màn riêng gọi đúng API form (`GET /forms/:id`, `PUT /forms/:id/draft` kèm `version`, `POST /forms/:id/publish`), luật phát hành vẫn chỉ do server (`checkGame`); lỗi trả về hiện theo từng câu, đánh số câu thay cho mã câu.
- **Loại câu lưu thêm `game_kind` trong từng câu** (chỉ trình soạn đọc, server bỏ qua vì câu là `looseObject`). Lý do: câu Quiz chưa tick đáp án đúng mà chọn "Không tính" điểm sẽ bị đọc như Bình chọn (không đáp án, 0 điểm). Câu không có `game_kind` (tạo bằng AI hay JSON) thì đoán như `gameKindOf` của server.
- **Đáp án để trống không lưu** (server bắt lựa chọn dài ít nhất 1 ký tự): trình soạn không gửi bản nháp có đáp án trống, hiện "Chưa lưu. Câu N: có đáp án chưa có nội dung." và chặn Phát hành. Ô câu hỏi trống và đáp án chấp nhận trống thì vẫn lưu được; lỗi hiện lúc phát hành.
- Giới hạn 120/75/20 ký tự cắt ở ô nhập (`maxLength`) và ở `tidy` trước khi lưu; số trong `model.ts` chép từ `GAME_LIMITS` của server (web không import được từ api).
- **Ảnh:** tải bằng `uploadFile` (`file.upload.init` → PUT → `complete`), kiểm JPEG/PNG/WebP/GIF và 5 MB trước khi tải. Bỏ ảnh hay đổi ảnh chỉ gỡ tham chiếu khỏi câu, không xoá tệp (phòng đã mở và bản đã phát hành còn dùng). Xem trước lấy link từ `GET /files/:id/download-url`; đồng tổ chức không phải chủ tệp có thể bị từ chối thì ô xem trước hiện biểu tượng thay cho ảnh (ảnh vẫn nằm trong câu).
- **Đổi tên game** ở đầu danh sách câu, chỉ chủ (`PATCH /forms/:id`, `form.form.update` chỉ chủ); đồng tổ chức thấy tên dạng chữ.
- **Xung đột lưu:** lệnh lưu trả 409 `stale_version` thì dừng tự lưu, hiện "Đã có người sửa, tải lại." kèm nút Tải lại; tải lại bỏ phần chưa lưu của mình.
- **Menu Gamification** dùng quyền `game:room:play` (mọi thành viên, không Guest) cho thanh trái và route `/gamification`, `/play`; trang danh sách gặp 403 (không có `form:form:create`) thì hiện "Chưa có quyền tạo game" và vẫn có nút Vào phòng.
- **Danh sách game:** nút "Mở phòng" đổi thành "Vào phòng đang mở" khi `live_room_id` có; chơi thử và mở phòng chuyển tới `/gamification/rooms/:roomId/host` (khung của 14D chỉ hiện mã PIN). Lịch sử và kết quả phòng là hộp thoại ở trang danh sách (không thêm route); kết quả chỉ đọc (ghi Datahub là việc của màn host, 14D).
- **Vào phòng:** hộp nhập PIN 6 số chuyển tới `/play?pin=…`. `/play` hiện chỉ có ô PIN (14E làm biệt danh và các màn chơi).
- **Đồng tổ chức:** một thành phần `CoEditorsPanel` dùng ở hộp "Chia sẻ" của game (danh sách và trình soạn) và thẻ "Đồng tổ chức" ở tab Chia sẻ của Dynamic Form. Chọn người bằng `PeoplePicker` (không có chọn cả team, bỏ Guest). Chủ thêm và bỏ; đồng tổ chức tự rút. Trang danh sách form thêm mục "Được chia sẻ với tôi" (`form.editor.mine`, chỉ form). **Còn hở:** đồng tổ chức mở trình soạn form thấy cả các tab chỉ chủ dùng được (Thiết lập, Chia sẻ phần "Ai điền được", Phản hồi); bấm vào sẽ nhận lỗi không tìm thấy. Chưa ẩn theo vai trò vì Module 7 chưa nói rõ tab nào đồng tổ chức được dùng.
- Cạm bẫy đã gặp: bộ gom lưu "một lần một yêu cầu" viết bằng IIFE async bị kẹt khi lần gọi đầu (chạy trong StrictMode lúc gỡ gắn) chạy xong ngay; viết lại với `run().finally(...)`.
- **Môi trường thử:** DB dev `soe_hub` chưa có migration 0074, 0075 nên API dev (cổng 3000) trả "Lỗi hệ thống" ở `/game/*` cho tới khi chạy `pnpm db:migrate`. Ảnh chụp lấy trên bản sao DB `soe_hub_c14c` (đã migrate), API cổng 3140, web cổng 5340 (đã tắt).
