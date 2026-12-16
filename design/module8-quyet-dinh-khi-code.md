# Module 8: quyết định khi code

## 8A (22/11/2026, Sonnet)
- **Quyền:** Manager nhận `knowledge:article:review` và `aihub:skill:review` ngay trong vai trò (mục 1 "mọi Manager duyệt"). Thêm `aihub:skill:read` cho mọi người đăng nhập trừ Guest. Admin không có quyền đăng; Admin đọc Knowledge.
- **Trạng thái bài:** `posts.status` = draft | pending | returned | published; lưu trữ là `archived_at` (độc lập, khôi phục không đổi trạng thái). Bản của bài: draft | pending | returned | published | superseded | withdrawn. Một bài có tối đa một bản đang sửa (draft/pending/returned) cạnh bản đang xuất bản.
- **Sửa bài đang chờ duyệt:** quay về nháp (rút lại), không chặn.
- **Gỡ xuất bản:** bản đang xuất bản thành `withdrawn`; nếu chưa có bản đang sửa thì tạo bản nháp mới sao từ đó. Không gửi thông báo cho tác giả.
- **Gửi lỗi thì không lưu gì:** `knowledge.article.submit` kèm nội dung lưu nháp rồi gửi trong một giao dịch; kiểm tra lỗi thì cả hai bị huỷ. Muốn giữ nháp thì gọi `save` trước.
- **Menu AI theo loại bài:** lệnh `review.*` và `post.*` khai menu `knowledge`; lúc gọi `libraryMenu` (ai-gate) đổi sang `aihub` nếu bài là skill. Không nêu loại mà là kết nối AI thì hàng chờ chỉ trả bài Knowledge. `review.decide`, `post.unpublish` là mức `full`.
- **Tìm kiếm:** cấu hình text search `soe_simple` (migration 0028). Điểm = `ts_rank_cd` + 0,5 × `word_similarity` tiêu đề. Phân trang bằng con trỏ là số thứ tự (offset), đủ cho thư viện nhỏ. Đoạn trích trả HTML đã thoát, từ khoá trong `<b>`.
- **Nội dung gửi qua AI:** `body` nhận Markdown (đổi sang Tiptap bằng `fromMarkdown`: đề mục, đoạn, danh sách, trích dẫn, code, đậm/nghiêng/link) hoặc tài liệu Tiptap. Thẻ chuyển chữ thường, tối đa 10 thẻ, mỗi thẻ 30 ký tự.
- **Tải file đính kèm:** `post.file.url` (không dùng `file.download.url` vì file riêng của chủ).
- **Dời:** lệnh xoá bài; thông báo khi gỡ xuất bản; test riêng từng luật, sai chính tả, từng bộ lọc (Dương 22/11: test gọn).

## Opus rà 8A (22/11/2026)

- Đạt. Đồng ý các quyết định nhỏ: sửa bài đang chờ duyệt thì về nháp; `submit` lỗi không lưu gì; gỡ xuất bản không báo tác giả; chưa có xoá bài (chỉ lưu trữ). Test tối giản theo Dương.

## 8B (22/11/2026, Sonnet)
- **Lưu file của gói:** mọi file nằm trong `content` của bản (chữ `utf8`, ảnh `base64`), không dùng bảng `files` Module 0. Lý do: `PostKind.parse` chạy đồng bộ, không có storage; gói tối đa 5 MB; quyền đọc file đi theo quyền đọc bài, không cần luật riêng. `fileIds` của skill luôn rỗng. Nếu sau này gói lớn hơn thì chuyển sang storage.
- **Tải zip:** `skill.package.download` trả `content_base64` (JSON), không phải luồng nhị phân; web tạo Blob. Chỉ tải qua lệnh này mới tăng `download_count` (`skill_get` của AI không tăng). Không cho AI gọi (`aiAllowed: false`).
- **`name`/`description`:** đọc từ đầu YAML của SKILL.md ở `parse`, bộ đọc tự viết (khoá: giá trị, nháy, khối `>`/`|`), không thêm thư viện yaml. Đầu YAML sai thì `name` rỗng và `check` báo `frontmatter_invalid`.
- **Zip:** bỏ `__MACOSX/`, `.DS_Store`; nếu mọi file nằm trong một thư mục gốc duy nhất và không có `SKILL.md` ở gốc thì bỏ thư mục đó. JSZip tự gọt `..`, nên kiểm trên `unsafeOriginalName`.
- **Trùng tên:** `check` chỉ cảnh báo `similar_skill` (trùng tên hoặc tên/mô tả giống ≥ 0,6). Chặn thật ở lúc xuất bản (`beforePublish`): trùng `name` với skill khác đang xuất bản thì `conflict` `skill_name_taken` (người duyệt trả lại). `replaces` = "phiên bản mới của skill X": xuất bản thì skill X bị lưu trữ. `replaces` chỉ trỏ tới skill đang xuất bản của **chính tác giả bài đang gửi** (Dương chốt 04/12; không phải actor: người duyệt duyệt thì vẫn so với tác giả bài). Sai thì `replaces_invalid` "Chỉ chọn được skill do chính bạn là tác giả."; kiểm ở `check` và lại ở `beforePublish` (bản gửi trước đó, API, MCP không lách được). Web chỉ liệt kê skill của mình (`author_id`), không có skill nào thì ẩn trường.
- **Cờ bắt buộc:** nhóm (`group_required`) và phiên bản dạng `1.0.0` (mặc định `1.0.0`). `clients` có thể trống.
- **Tham chiếu trong SKILL.md:** liên kết markdown tương đối và `references|scripts|assets/...` trong dấu huyền; thiếu file thì `reference_missing`.
- **Dời:** cảnh báo "tên người cụ thể" (chỉ dò email); giao diện chọn skill để đặt `replaces`.

## Opus rà 8B (22/11/2026)

- Đạt. Đồng ý: file gói lưu trong nội dung bản (chữ utf8, ảnh base64; gói tối đa 5 MB, quyền đọc theo bài); tải zip trả base64 trong JSON; bộ đọc YAML tự viết; `group` bắt buộc; `replaces` lưu trữ skill cũ khi bản mới được duyệt (người duyệt quyết). Cảnh báo "tên người cụ thể" chỉ dò email: chấp nhận.

## 8C (web, 22/11/2026)

- **Tiptap 2.27 (ghim đúng phiên bản):** `@tiptap/react`, `starter-kit`, `pm`, `link`, `image`, `table` (+ row, cell, header). Đề mục chỉ H2, H3. Khối "ghi chú" = blockquote. Ảnh trong bài chèn bằng địa chỉ `https://`, chưa tải ảnh lên (dời).
- **Trang đọc và duyệt vẽ nội dung bằng Tiptap chỉ đọc** (không `dangerouslySetInnerHTML`); đoạn trích tìm kiếm tách ra thành `<b>` bằng React (`Snippet`), không chèn HTML.
- **Endpoint danh sách** (`list: true`) trả mảng qua `api()`; lệnh `{items}` thường (`knowledge.tag.suggest`, `post.versions`, `related`) trả đối tượng.
- **SKILL.md và file chữ của skill hiện dạng văn bản thô** (`<pre>`), không render Markdown: không có bộ lọc HTML an toàn, tránh XSS từ nội dung người đăng.
- **Xem file chữ của skill** gọi `skill.package.get?path=` mỗi lần bấm (mỗi lần tính một lượt xem; chấp nhận, dời nếu cần).
- **Tải lên skill:** zip đọc thành `zip_base64`; thư mục (chọn hoặc kéo thả, `webkitGetAsEntry`) đọc thành `files`, bỏ tên thư mục gốc, ảnh `base64`, còn lại `utf8`. "Phiên bản mới của skill" = danh sách tối đa 50 skill đã xuất bản mới nhất (chưa tìm theo tên).
- **`/duyet`:** quyền vào = duyệt Knowledge hoặc AI Hub (`a|b` trong `NAV`/`ROUTE_PERMISSIONS` của `shell.tsx` nghĩa là một trong). Nút Duyệt tắt khi bản còn lỗi chặn. Lý do trả lại nhập trong `ConfirmDialog`. Bản đang xuất bản xem riêng, không so khác biệt. `skill_name_taken` hiện câu hướng dẫn riêng.
- **Dời:** ảnh tải lên trong bài, mục lục cuộn theo đề mục khi bài rất dài (đã có bấm để cuộn), phân trang danh sách (đang lấy tối đa 50-100), tìm skill để chọn `replaces`, "Cho sale" cảnh báo hiển thị riêng cạnh trường.

## V1.2-K1 (14/12/2026): ảnh bìa bài Knowledge và trang chủ bố cục trang tin

Thiết kế: `module8-knowledge-aihub.md` mục 3.1 (Ảnh bìa) và 3.3 (trang chủ). Không migration, không lệnh mới (Bruno không đổi).

- **Lưu:** `cover` (id file, tuỳ chọn) nằm trong nội dung phiên bản như `display_name` của skill (`kind.ts` `ArticleContent.cover`, `ArticleFields.cover` nullable: `null` = gỡ). Khi xuất bản, `summarize` đặt vào `live_facets`: `cover_file` (id) và `cover_src` (địa chỉ ảnh http(s) đầu tiên trong nội dung, chỉ khi không có `cover_file`; `tiptap.ts` `firstImageSrc`). Danh sách không quét nội dung. Bài xuất bản trước đó: `apps/api/src/scripts/backfill-article-covers.sql` (idempotent, đã chạy trên DB dev; production chạy một lần sau khi triển khai).
- **Kiểm tra (`check`, lỗi chặn gửi):** `cover_invalid` (file không có, chưa tải xong, đã xoá hoặc không phải của tác giả), `cover_not_image` (không phải jpg/png/webp).
- **Trả về:** `cover_url` ở `knowledge.article.search`, `knowledge.article.related`, `knowledge.article.get` (get tính theo bản đang đọc, kể cả `source=working`) và tool MCP `knowledge_search`, `knowledge_get`. `knowledge/cover.ts` `withCovers` là một nơi tính: ảnh tác giả chọn thì link ký (inline), không thì `cover_src`, không có thì `null`; file bìa đã xoá hoặc chưa sẵn sàng cho `null` (web vẽ bìa theo danh mục). Phạm vi xem đi theo `liveFilter` của danh sách nên ai đọc được bài thì thấy bìa (Guest Sale chỉ bài Cho sale); bìa không đi qua `post.file.url` và không nằm trong `file_ids` (không hiện như file đính kèm). `knowledgeOperations` thành hàm `(cfg, storage)`.
- **Hạn link bìa = tối thiểu 1 giờ** (`max(DOWNLOAD_URL_TTL_SECONDS, 3600)`): trang danh sách tải ảnh lười, link 5 phút sẽ hỏng với thẻ cuộn tới sau. Link không nhận diện người xem; chỉ lộ cho người đã được trả về bài.
- **Chủ đề hot / Xem nhiều:** dùng lệnh có sẵn, không thêm lệnh: `knowledge.tag.suggest` (`limit=8`, thẻ gắn nhiều nhất trong bài người gọi đọc được) và `knowledge.article.search` (`sort=views&limit=5`). Mới trong tuần: `updated_within=7d`, như trước.
- **Web:** `pages/knowledge/cover.tsx` `ArticleCover` (ảnh lười, `object-cover` 16:9; lỗi tải hoặc không có thì bìa vẽ theo màu và icon danh mục, không lưu ảnh; `CAT_COLOR`, `CAT_ICON` dùng chung). `home.tsx`: khi không tìm, không lọc, sắp "Mới cập nhật": `Featured` (bài mới cập nhật nhất lớn trái, 4 bài kế bên phải, `data-testid` `kn-featured`, `kn-next`) + hàng bài (`ArticleItem`, `article-card`) + cột phải (`kn-hot`, `kn-week`, `kn-viewed`) chỉ từ 1280px, dưới đó xuống cuối trang. Tìm hoặc lọc (kể cả đổi sắp xếp): chỉ danh sách hàng. Không có khái niệm "ghim bài" nên bài nổi bật = bài mới cập nhật nhất; khi cần ghim thì thêm sau. Menu "Thẻ" ở dải lọc giữ. `editor.tsx`: ô "Ảnh bìa" (tải lên bằng `uploadFile`, xem trước 16:9, Đổi, Gỡ).
- **CSP `img-src` (Opus quyết 14/12):** thêm ĐÚNG origin kho file đang cấu hình, lấy từ env khi khởi động và chỉ khi `STORAGE_DRIVER=s3` (`http/csp.ts` `storageImgOrigins`: endpoint, thêm `<bucket>.<host>` khi không path-style; không endpoint thì AWS S3 của vùng). Không mở `https:`. Ảnh ngoài trong nội dung vẫn bị chặn nên bìa dự phòng từ ảnh ngoài rơi về bìa vẽ (chấp nhận). Test: `apps/api/test/csp.test.ts`.
- **Chưa xử lý:** file bìa là file của tác giả đang bị khoá "không tải về" ở Workhub (`assertFileDownload`) vẫn làm bìa được; chỉ ảnh jpg/png/webp của chính tác giả nên chấp nhận.

- **Trang chủ Knowledge, bố cục thanh trái (V1.2-U16, Dương 14/12):** bỏ dải lọc dưới top bar và các nút trang trên top bar. Thanh trái từ trên xuống: nút "Viết bài" (`new-article`, rộng hết) → ô tìm (`kn-search`) + nút thu gọn (`side-collapse`) → danh mục/loại → "Duyệt bài" (`open-review`, huy hiệu `review-count`, chỉ ai có quyền duyệt, số lấy từ `useReviewQueue`) và "Bài viết của tôi" (`kn-tree-mine`). Thẻ (`popular-tags`), Mọi thời gian, Sắp xếp là một dòng căn phải ngay trên danh sách bài trong cột nội dung (`kn-tools`; ở landing nằm dưới khối nổi bật). Thu gọn: thanh ẩn hẳn, nút `side-expand` đứng yên ở góc trên trái cột nội dung; trạng thái ở localStorage `soe.knowledge.sidenav.collapsed`. `ReviewLink` (nút) vẫn dùng ở AI Hub.
- **AI Hub: thanh trái như Knowledge (V1.2-U19, Dương 14/12):** bỏ dải lọc và các nút trang trên top bar. Dùng chung `LibrarySide` (`pages/library/lib-side.tsx`, cùng khung SidePanel của Datahub, thu gọn thành thanh icon 52px, khoá riêng `soe.aihub.sidenav.collapsed`; Knowledge cũng dùng). Từ trên xuống: "Tải lên skill" (`upload-skill`) → ô tìm (`ah-search`, lọc khi Enter hoặc dừng gõ 300ms) + thu gọn → "Nền tảng" (Tất cả, Claude Code, Claude Desktop, claude.ai, Khác; lọc `client`) → "Nhóm" (`group`, bấm lại để bỏ) → "Của tôi" (Skill của tôi → `/ai-hub/cua-toi`, Duyệt skill + huy hiệu). Thẻ, Mọi thời gian, Sắp xếp là một dòng trên lưới. Chưa có số đếm xám cho mục AI Hub vì chưa có lệnh `/aihub/counts` (cần việc server nếu Dương muốn). Thẻ skill (cả "Dùng nhiều", "Mới trong tuần" và lưới chính) dùng chung `LibCard` (`library/lib-card.tsx`): không hiện slug (giữ `data-slug`), mô tả 2 dòng ở lưới chính, đoạn trích tìm kiếm (`snippet`) không còn hiện trên thẻ.

## R16 (16/12/2026): thiết kế lại Knowledge và AI Hub theo mockup Dương duyệt

- **Không có AI trong hub** (Dương xác nhận 16/12): bỏ băng "AI soạn nháp sẵn" và nút "Nhờ Claude soạn lại" của mockup. Người viết tự điền (thường nhờ AI của họ ở ngoài). Nhãn từng phần chỉ từ luật kiểm tra; sau lần Kiểm tra đầu, web gọi lại `check_only` 1,2 giây sau lần sửa cuối.
- Khối mới của bài (`key_facts` tối đa 3, `facts_note`, `examples` tối đa 5 mỗi ví dụ tối đa 8 dòng, `faq` tối đa 10, `ai_prompt`) đều không bắt buộc; để trống thì trang đọc ẩn khối đó, không có cảnh báo. Luật: con số `key_facts` tối đa 12 ký tự, khoá/token trong khối là lỗi.
- Trường mới của skill (`icon`, `sample_prompts`, `example`, `knowledge_sources`, `stop_conditions`, `side_effects`) không bắt buộc, thiếu thì cảnh báo; riêng `side_effects = writes` mà không có điểm dừng là lỗi. `knowledge_sources` chỉ nhận bài đang xuất bản.
- Bốn quyết định, Dương chốt giữ cả 4 mặc định ngày 16/12: (1) "Người dùng" = số người tải không trùng (bảng `skill_downloads`, migration 0069), "Lượt tải" giữ như cũ; (2) bài nguồn xuất bản bản mới thì báo tác giả skill (`afterPublish`, thông báo `skillSourceUpdated`), skill không tự đổi; (3) vị trí bài trong lộ trình onboarding chỉ đọc ở trang soạn, nhưng code onboarding hiện không gắn bài Knowledge nên chưa có gì để hiện, phần này chưa làm; (4) `recent_users` (4 người tải gần nhất) hiện cho mọi người đọc được skill, kể cả qua MCP.
- Bỏ khỏi mockup: khối lộ trình học ở trang chủ Knowledge (chưa có dữ liệu), mục "Team chọn" của AI Hub (chưa có cờ chọn).
- Chi tiết skill thành trang đầy đủ, gửi skill thành trang đầy đủ; route cũ giữ nguyên địa chỉ.

