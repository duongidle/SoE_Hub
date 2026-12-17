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
