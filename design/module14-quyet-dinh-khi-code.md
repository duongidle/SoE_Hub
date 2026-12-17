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

## 14D: web màn host (Sonnet, 18/12/2026; Dương cho tự quyết, sáng mai xem lại)

Mã: `apps/web/src/pages/game/host-model.ts` (thuần: reducer trạng thái, đồng hồ, hình ô đáp án, bục; test `apps/web/test/game-host-model.test.ts` 14 ca), `host-live.ts` (EventSource, tải `game.room.state`, lệnh host, `useNow`, `useCountUp`), `host-screens.tsx` (các màn), `host-export.tsx` (Ghi Datahub, Xem kết quả), `host.tsx` (chọn màn), `host.css`.

- **Màn toàn cửa sổ, khung 16:9 co theo cửa sổ.** Màn host là lớp phủ `fixed` che cả shell; bên trong là khung 16:9 (`container-type: inline-size`), mọi cỡ tính bằng `cqw` như mockup nên giống nhau trên laptop và máy chiếu. Thêm nút "Toàn màn hình" (thêm vì hệ thống cần).
- **Phụ thuộc mới `@fontsource/nunito` 5.3.1** (font game, Nunito 800/900 có tiếng Việt). Chỉ nạp trong `host.css` (đi theo chunk của màn host, 14E dùng lại cho điện thoại); phần còn lại của app vẫn Be Vietnam Pro.
- **Đồng hồ:** `clockSample` lấy giữa chuyến đi-về của `game.room.state`, giữ mẫu có chuyến ngắn nhất (`betterClock`). Hạn câu và 3-2-1 đều tính theo giờ máy chủ. 14E dùng lại `clockSample`, `serverTime`, `phaseOf`, `remainingMs`.
- **Hết giờ:** màn host gọi `game.room.reveal` sau `deadline` + 600 ms (`REVEAL_DELAY_MS` = `GRACE_MS` + 100): câu trả lời trong 0,5 giây bù mạng vẫn được nhận trước khi chốt. Một lần cho mỗi `seq`; host bấm trước hoặc phòng tự công bố khi đủ người thì lệnh thua và im lặng tải lại.
- **Quy tắc tín hiệu** (`hostReducer`): tín hiệu `state` nhận khi `seq` đúng bằng `seq` hiện tại + 1; lớn hơn thì tải lại `game.room.state`; bằng hoặc nhỏ hơn thì bỏ. Tín hiệu không đổi `seq` (`players`, `answered`, `kick`) mang `seq` hiện tại; lớn hơn nghĩa là lỡ một tín hiệu `state`. Nối lại luồng hoặc nhận `reload` thì tải lại. Mất luồng thì hiện dải "Mất kết nối, đang nối lại" và hỏi trạng thái mỗi 4 giây. Kết quả tải về cũ hơn một tín hiệu đã thấy không xoá cờ tải lại. Lệnh host lỗi `stale_seq`, `bad_status`, `room_closed` thì tải lại im lặng, không báo lỗi.
- **Lệnh host:** `start`, `reveal`, `next`, `skip`, `end` gửi `seq`; `lock` và `kick` không gửi `seq` (idempotent, và người vào phòng không đổi `seq`).
- **3-2-1:** một màn giới thiệu 4 giây (câu hỏi, loại câu và điểm, ảnh), số tròn 3-2-1 đếm ba giây cuối và thanh tiến độ; không dựng màn "Câu N" riêng như mockup vì máy chủ chỉ có một pha `intro` 4 giây.
- **Ảnh:** `GET /game/rooms/:id/media?question_index=` gọi khi vào intro, giữ 4 phút (link sống 5 phút); lỗi thì không hiện ảnh. Sửa phía server: `question_index` của `game.room.media` đổi sang `z.coerce.number()` (là query string, trước đó luôn bị 400); OpenAPI không đổi.
- **Xếp hạng:** top 5 máy chủ gửi, hiện "và N người khác"; hạng lấy nguyên từ server (bằng điểm chung hạng); dòng trượt từ vị trí ở bảng trước (`prevBoard` giữ trong model; mở lại trang giữa chừng thì không trượt) và điểm chạy lên; chuỗi từ 2 trở lên hiện huy hiệu.
- **Bục:** mỗi hạng có người là một bậc, người chung hạng đứng cạnh nhau trong bậc, hạng không ai có thì không có bậc (hai người hạng 1 thì chỉ có bậc 1 và bậc 3). Thứ tự vẽ 2-1-3. Pháo giấy sau khi bậc 1 mọc; tôn trọng `prefers-reduced-motion` (hiệu ứng tắt hết, số nhảy thẳng).
- **Ghi Datahub:** người không phải chủ game chỉ thấy một nút (server ghi vào bảng chủ đã chọn, lỗi `no_target` hiện nguyên văn). Chủ game: "Bảng của game này" gửi không tham số; nếu server báo `no_target` thì hiện ô chọn datahub (của tôi) để tạo hai bảng mới; "Bảng có sẵn" chọn hai bảng thường (không bảng gộp) trong datahub của tôi. Việc nền theo dõi bằng `datahub.job.get` mỗi giây; đóng hộp thoại vẫn theo dõi, báo "Đang ghi…" ở góc và thông báo khi xong. Đang có việc ghi của phòng (`export_running`) thì theo việc đó. Hộp thoại này và Xem kết quả không có ở phòng chơi thử.
- **Phòng chơi thử:** kết thúc xong phòng bị xoá; bục hiện từ kết quả lệnh kết thúc, tải lại trang thì báo "Phòng không còn".
- **Không làm (theo giao việc):** âm thanh, nút "Chơi lại" của mockup, nút bật tắt tiếng. Dòng chú thích "Tối đa 20 ký tự…" ở màn gõ đáp án và "Ghi lại lần hai…" ở hộp ghi Datahub bỏ (Dương không thích chú thích).
- **Lint:** quy tắc `react-hooks/set-state-in-effect` bắt cả `setState` trong hàm được gọi từ effect; việc tải được viết thẳng trong effect (`fetchState` bên trong), ref cập nhật trong effect.

## 14E: web màn điện thoại, trình soạn, e2e (Sonnet, 18/12/2026; Dương cho tự quyết, sáng mai xem lại)

Mã: `apps/web/src/pages/game/play.tsx`, `play-live.ts`, `play-model.ts`, `play-screens.tsx`, `play.css`; `apps/web/src/pages/form/role.ts`; e2e `apps/web/e2e/game.spec.ts` (desktop), `game-phone.spec.ts` (phone).

- **Dùng lại `hostReducer` cho điện thoại.** Cùng luật `seq` và đồng hồ; `players` và `answered` chỉ gửi cho host nên điện thoại không nhận. Tín hiệu `kick` có `user_id` của mình thì hiện màn "Đã được mời ra khỏi phòng" và đóng luồng (server cũng đóng).
- **Biệt danh nhớ theo PIN trong `sessionStorage`.** Tải lại trang tự `game.room.join` lại (server trả đúng người, giữ biệt danh cũ), nên câu đã trả lời còn nguyên (`game.player.me.current`). Đóng tab rồi mở lại thì phải nhập biệt danh lần nữa; server vẫn trả biệt danh cũ nếu đã là người chơi. Chọn sessionStorage (không phải localStorage) để máy dùng chung không nhớ biệt danh của người trước.
- **Router đọc `?pin=123456` thành số**: `PlayPage` luôn `String()` lại (lỗi thật gặp khi chạy e2e; PIN bắt đầu bằng 0 vẫn là chuỗi).
- **Câu hỏi trên điện thoại**: câu lựa chọn chỉ hiện ô đáp án (nhãn và hình, không in lại câu hỏi, theo mockup); câu gõ đáp án hiện câu hỏi và ô nhập tối đa 20 ký tự (server nhận tới 100). Chọn một đáp án thì bấm là gửi; nhiều đáp án chọn rồi bấm Gửi. Chờ `game.player.me` đầu tiên trước khi hiện ô trả lời để biết câu đã trả lời trước khi tải lại.
- **Không báo đúng sai trước khi công bố**: màn công bố chỉ hiện khi `game.player.me` có `seq` bằng hoặc hơn `seq` của trạng thái công bố (`resultOf` trả `loading` trước đó). Câu bình chọn: "Đã ghi nhận bình chọn" hoặc "Chưa bình chọn"; câu bỏ qua: "Câu bỏ qua".
- **Chữ**: bỏ cách xưng hô và chú thích của mockup ("Cậu đã vào phòng", "tối đa 20 ký tự", "Đáp án của cậu"); giữ "Kém <biệt danh> N điểm" theo thiết kế.
- **Xếp hạng giữa câu** chỉ gọi lại `game.player.me` khi số đang giữ chưa có câu vừa chơi (mỗi câu một lần cho mỗi người, không thêm tải).
- **Trình soạn game**: "Thời gian trả lời" đổi từ dải 8 lựa chọn sang `Select` (`question-time`, rộng 176 px) đặt cạnh "Mức điểm" (vẫn dải 3 lựa chọn).
- **Đồng tổ chức mở trình soạn Dynamic Form (Opus quyết, ghi lại)**: vai lấy từ `form.editor.list` (`apps/web/src/pages/form/editor.tsx` `RoleGate`; trong lúc chờ hiện như chủ). Đồng tổ chức thấy: Thiết kế (mọi thứ trong trình soạn, xuất bản, bỏ bản nháp, xem trước) và Chia sẻ chỉ có thẻ "Đồng tổ chức" (để tự rút). Ẩn: tab Thiết lập, tab Phản hồi, chip trạng thái, nút "Tạo cột mới" ở lỗi xuất bản, mục "Ghi vào cột" của câu hỏi (`LinkSection` hiện "Chỉ chủ form nối được cột."), thẻ "Ai điền được", Link, "Ai đã điền". Lý do: các lệnh đó chỉ chủ gọi được (`loadOwnForm`), bấm vào chỉ nhận lỗi không tìm thấy. Server không đổi.
- **E2e**: `game.spec.ts` 6 ca (ba người chơi vào bằng PIN, 3 câu, ca bằng điểm chung hạng 2, tải lại giữa câu, biệt danh trùng, phòng khoá, mời ra, chơi thử chặn người ngoài, trình soạn, đồng tổ chức); điểm không đoán số tuyệt đối (phụ thuộc tốc độ) mà kiểm khoảng của công thức, tổng điểm bằng tổng từng câu và bằng `game.player.me`. `game-phone.spec.ts` 5 ca ở 375px (tên project là `phone`, không phải `mobile`).

## 14F: mã QR ở sảnh host (Sonnet, 18/12/2026; Dương cho tự quyết, sáng mai xem lại)

Mã: `apps/web/src/pages/game/host-screens.tsx` `JoinQr`, `host.css` `.gh-qr`; kiểm ở `apps/web/e2e/game.spec.ts` ca (a).

- **Thư viện: `qrcode-generator`** (đã có trong web, `pages/form/share.tsx` dùng cho mã QR của form), vẽ SVG ở máy khách; không gọi dịch vụ ngoài nên PIN không ra ngoài. Không thêm thư viện mới.
- **Link: `<origin>/play?pin=<PIN>`** (PIN 6 số không có dấu cách; `/play` đã đọc `?pin=`). Đặt bên trái khối PIN, rộng 14cqw (khoảng 180px ở 1280px), nền trắng, bo góc, mức sửa lỗi M, viền trắng 2 ô. Không chú thích. Phòng chơi thử vẫn hiện (cùng màn sảnh).
- Kiểm: ảnh sảnh 1280px quét bằng `jsqr` (script tạm ngoài repo) ra đúng `http://localhost:5273/play?pin=<PIN>`; e2e kiểm thuộc tính `data-link` của `host-qr`.

## 14G: làm lại giao diện trình soạn và danh sách game (Sonnet, 18/12/2026; Dương cho tự quyết, sáng mai xem lại)

Lý do: Dương nhận xét màn setup chưa giống Kahoot hay Quizizz. Mã: `apps/web/src/pages/game/editor.tsx`, `editor.css`, `list.tsx`, `list.css`, `model.ts`; server `apps/api/src/modules/game/rooms.ts` `game.game.list`.

- **Trình soạn ba cột** (lg trở lên; dưới 1024px xếp dọc, dải thẻ câu cuộn ngang): trái thẻ thu nhỏ kéo thả, giữa khung xem trước như màn chiếu (nền tím SoE Play, Nunito, câu hỏi gõ tại chỗ, ảnh ở giữa bấm để thêm, ô đáp án màu có hình, tick đúng trên ô), phải cài đặt (loại câu, thời gian, mức điểm, Nhân bản, Xoá). Màu và hình đáp án dùng đúng `TILE_LOOKS` của màn chơi. Thanh trên của trang: tên game sửa tại chỗ (chủ), nhãn trạng thái, chữ lưu ("Đang lưu…", "Đã lưu", "Chưa lưu"), Chia sẻ, Chơi thử, Phát hành. Con chip lưu của thanh trên chung của app vẫn giữ.
- **Đổi so với 14C/14E (Opus xem lại):** bỏ nút Đưa lên/Đưa xuống (thay bằng kéo thả, có bàn phím: Space, mũi tên, Space trên tay nắm); "Thời gian trả lời" nằm ở thanh cài đặt bên phải, xếp dọc với Mức điểm (ca e2e (e) bỏ kiểm "cùng hàng", giữ kiểm "Select gọn dưới 320px"); chọn loại câu khi thêm bằng hộp thẻ có icon (thay menu thả xuống) và đổi loại câu vẫn ở Select bên phải; ảnh: nút Đổi ảnh và Xoá ảnh nằm trên ảnh, bỏ dòng gợi ý định dạng (chỉ còn `title`), mất dòng chú thích "Chọn đáp án đúng".
- **Nhân bản câu** (mới, theo yêu cầu 14G): `duplicateQuestion` tạo id mới cho câu và từng đáp án, đáp án đúng theo đáp án mới, chèn ngay sau câu gốc; ảnh dùng chung file với câu gốc (cùng id file). Tôn trọng giới hạn 100 câu.
- **Danh sách game**: dải PIN ở trên cùng (gõ 6 số rồi Vào phòng thì chuyển tới `/play?pin=`, bỏ hộp thoại Vào phòng), lọc Tất cả / Của tôi / Được chia sẻ có số đếm (lọc ở máy khách, danh sách một trang), lưới thẻ có ảnh bìa; nút chính trên thẻ: Mở phòng (hoặc Vào phòng đang mở), Chơi thử; game nháp chỉ có Sửa; menu "..." có Sửa, Lịch sử phòng, Chia sẻ. Vai hiện bằng nhãn Của tôi / Đồng tổ chức, "Chủ: <tên>" ở thẻ được chia sẻ.
- **Server `game.game.list` thêm 2 trường** (dữ liệu trả về, không đổi quyền hay dữ liệu lưu): `cover_image` (id file ảnh của câu đầu có ảnh trong **bản nháp**, để bìa khớp với trình soạn; có thể khác bản đã phát hành) và `last_played_at` (`game_rooms.created_at` lớn nhất của phòng không chơi thử, không huỷ). Test `game-rooms.test.ts`. Bìa tải link ảnh ở mỗi thẻ riêng (`staleTime` 4 phút), không thêm đường lấy hàng loạt; danh sách game của một người thường dưới vài chục thẻ.
- **Không làm:** ảnh nhỏ thật trong thẻ câu ở cột trái (chỉ có dấu có ảnh, để khỏi gọi link ảnh theo từng câu); phân trang danh sách game.
- **E2e:** `game.spec.ts` thêm ca (g) (thêm câu bằng hộp thẻ, gõ và tick trên ô, nhân bản, kéo đổi thứ tự bằng bàn phím, tải lại còn nguyên). Đã sửa ca (e).
