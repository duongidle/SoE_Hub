# Module 3 — Quyết định khi code

> Ghi các quyết định nhỏ và mọi chỗ lệch so với `module3-metric-dashboard.md` trong lúc code. Mỗi mục theo bước con.

## Stage 3A-1: engine metric lõi (server)

### Cấu trúc

- `packages/db/src/schema/metrics.ts`, migration `0010_metrics.sql`: `mt_sources` (nguồn dữ liệu), `mt_metrics` (chỉ số), `mt_dashboards`, `mt_charts` (tạo sẵn cho 3C, chưa có API). Mọi bảng thuộc một datahub (`datahub_id`, xoá cascade theo datahub), có cột chuẩn (xoá mềm, `version`), tên không trùng trong datahub khi còn sống (`name_norm`). JSON người dùng viết nằm ở `config`; `table_ids` (uuid[]) liệt kê các bảng định nghĩa đọc, để người chỉ được chia sẻ một bảng chỉ thấy định nghĩa dùng bảng đó.
- `packages/metrics` (thuần, không tự chạy SQL): `schema.ts` (JSON + Zod chặt), `columns.ts` (kiểu giá trị và biểu thức SQL), `time.ts` (nhóm thời gian, khoảng tương đối), `build.ts` (JSON → một câu SQL, chẩn đoán ghép). `apps/api/src/modules/metrics/`: `context.ts` (tìm bảng, quyền, đổi cột Datahub thành cột metric), `engine.ts` (chạy), `ops.ts` (registry).
- Đăng ký `registerOwnedTable` cho bốn bảng `mt_*`; mọi truy vấn có dấu `/*scope*/` sau khi kiểm quyền datahub.

### Phạm vi dữ liệu và quyền

- Câu SQL của chỉ số đọc `dh_rows` qua `TableAccess.scope(alias)` của bảng chính và của từng bảng ghép (không viết luật quyền mới). Người gọi phải có ít nhất quyền Xem trên mọi bảng chỉ số đọc; thiếu thì `not_found` (không lộ sự tồn tại). Leader, Manager, Admin, Guest không được chia sẻ thì không có gì.
- Chỉ chủ datahub tạo/sửa/xoá chỉ số và nguồn (`loadDatahubAccess(..., "owner")`). Người được chia sẻ (Xem hay Sửa dữ liệu) đọc định nghĩa và gọi `metrics.query` trong phạm vi của mình. Luật chia sẻ dashboard "tính bằng quyền chủ" là 3C-2, chưa làm.
- Quyền dùng chuỗi `datahub:datahub:use` (không thêm quyền mới); `aiAllowed: true`.
- Chỉ ghép bảng trong cùng datahub (`cross_datahub` nếu khác). Không tham chiếu datahub khác.

### Chỉ số JSON

- `source` là chuỗi (mã/tên nguồn đã lưu, hoặc mã/tên bảng) hoặc nguồn viết tại chỗ `{table, joins}`. Gọi bằng tên thì cần `datahub_id`.
- `measure`: `count` (không cần cột; có cột thì đếm ô có giá trị; checkbox đếm ô tích; text bỏ ô rỗng), `count_distinct` (text chuẩn hoá: bỏ dấu, không phân biệt hoa thường, bỏ khoảng trắng), `sum`, `avg`, `min`, `max`, `median`, `percentile` (`p` 0–100, viết tắt `p25`, `p75`, `p90`, `p37.5`...), `trimmed_mean` (`trim` mỗi đầu, mặc định 0,1; bỏ `floor(trim × n)` giá trị mỗi đầu), `stddev` (mẫu), `stddev_pop`.
- Phân vị và trung vị là phân vị **nội suy** (`percentile_cont`, giống `PERCENTILE.INC` của Excel). Ép sang `float8` nên số lớn hơn 2^53 mất chính xác ở các chữ số cuối; `sum`, `avg`, `min`, `max` tính bằng `numeric`.
- Cột công thức/lookup/rollup tính như kiểu kết quả của nó (cột công thức số = số). Cột văn bản **không** cộng, không trung bình được: lỗi `bad_measure` kèm các kiểu cột dùng được. Cột nhiều giá trị (nhiều lựa chọn, liên kết, đính kèm) chỉ đếm và lọc, không nhóm, không đếm không trùng.
- Trường chuẩn của dòng dùng được ở bảng chính: `_row_no`, `_created_at`, `_updated_at` (và cột kiểu Ngày tạo/Ngày sửa của bảng).
- Giá trị trả về: số thành số JS (cộng số lớn hơn 2^53 mất chính xác), ngày thành `YYYY-MM-DD`, ngày giờ thành ISO UTC. Máy chủ không làm tròn.
- JSON sai trả `validation_error` với `details.reason` (`invalid_json` kèm `issues`, `unknown_column` kèm `available`, `bad_measure`, `bad_group`, `bad_time`, `bad_join`, `bad_collapse`, `unsupported_column`, `unknown_option`, `join_table_not_found`, `cross_datahub`, `datahub_required`, `name_required`, `metric_required`, `source_required`). Không thêm mã lỗi mới trong `ERROR_CODES`.

### Lọc

- Dùng nguyên cú pháp lọc của Module 0 và bộ dịch `compileFilter` của `@soe/db`: cột gọi bằng tên hoặc mã, lựa chọn gọi bằng tên (không phân biệt hoa thường), `eq null` thành `is_empty`. Cột ở bảng ghép gọi `Bí danh.Tên cột`. Lọc của chỉ số và lọc của lời gọi được AND với nhau.

### Thời gian

- Nhóm: `day`, `week` (bắt đầu thứ Hai), `month`, `quarter`, `year`, theo **giờ Việt Nam** (ngày giờ đổi sang `Asia/Ho_Chi_Minh` trước khi cắt kỳ). Cột Ngày dùng ngày của nó. Mỗi nhóm trả `value` (ngày đầu kỳ `YYYY-MM-DD`) và `label` (`2026-11`, `Q4/2026`, `2026`).
- Quý và năm theo **cài đặt hệ thống có sẵn** `datahub.fiscal_start_month` (mặc định 1), dùng chung với ô Thời gian của Datahub, không thêm cài đặt mới. Năm tài chính mang số năm của tháng bắt đầu (cùng quy ước Module 2).
- Khoảng thời gian (`time.range`): cùng định dạng ô Thời gian của Datahub (`preset`, `period`, `between`; viết tắt bằng chuỗi như `"this_month"`) và thêm `{kind:"last_n_months", n}` (n tháng tính cả tháng này, đến hết tháng này). Khoảng tính một lần theo ngày hôm nay giờ Việt Nam lúc gọi; kết quả trả `diagnostics.range` (ngày thật).
- Phần "nhận ngày giờ thành bộ lọc" tách thành `dateRangeNode` trong `packages/shared/src/time-filter.ts`; ô Thời gian của Datahub (`apps/api/.../datahub/time-filter.ts`) dùng lại hàm đó (đã chạy lại test Datahub).

### Ghép bảng

- Theo cột Liên kết (`link`, ưu tiên) hoặc cặp cột khoá (`on`, tối đa 3 cặp, so khớp sau khi chuẩn hoá: bỏ dấu, không phân biệt hoa thường, bỏ khoảng trắng thừa; khoá rỗng không khớp). Ghép kiểu **left** (Opus đổi 19/11 khi rà 3A-1, làm ở 3A-2): dòng bảng chính không có đối tác vẫn vào số liệu (cột của bảng ghép là rỗng); ghép thêm bảng không bao giờ làm đổi số đo trên cột của bảng chính. Dòng không khớp vẫn được báo ở chẩn đoán (`matched`, `unmatched`) và 0 khớp vẫn là lỗi `join_no_match`. Lọc hay đo trên cột của bảng ghép tự loại các dòng rỗng đó như mọi ô rỗng.
- **Gom trước luôn luôn, không chờ phát hiện trùng.** Mỗi cột của bảng ghép được dùng trong chỉ số/lọc/nhóm được gom về **một** giá trị cho mỗi dòng bảng chính trước khi ghép (mặc định: số cộng, checkbox "có", còn lại nhỏ nhất; đổi bằng `collapse` theo cột: sum, avg, min, max, count, first, last). Lý do: kết quả không phụ thuộc dữ liệu hiện có trùng hay không, nên không bao giờ nhân đôi số, và chỉ có một đường mã. Lệch nhỏ so với thiết kế: thiết kế viết "khoá trùng thì gom trước"; đây gom luôn (khi không trùng, mỗi nhóm một dòng nên kết quả giống ghép thẳng). Cột được gom đổi kiểu theo phép (sum/avg/count ra số).
- Cột kiểu nhiều giá trị và trường chuẩn của dòng không dùng được ở bảng ghép (`unsupported_column`).
- **Chẩn đoán trả về mọi lần** (`diagnostics.joins[]`): `base_total`, `matched`, `unmatched`, `empty_key`, `duplicate_groups`, `duplicate_rows`, `duplicate_sample`, `folded`. Tính trên toàn bảng chính trong phạm vi người gọi, không tính bộ lọc của chỉ số. Ghép liên kết: `duplicate_*` là số dòng bảng chính có hơn một liên kết. `matched = 0` khi bảng chính có dòng → lỗi `join_no_match` kèm chẩn đoán và gợi ý. Danh sách dòng không khớp: `metrics.source.unmatched` (mã dòng + số dòng, phân trang `limit`/`offset`, tối đa 500). Chi phí: thêm một truy vấn chẩn đoán cho mỗi phép ghép (3A-2 sẽ cache).
- Tối đa 5 phép ghép mỗi nguồn; bí danh không trùng nhau.

### API

- Query dùng GET (quy ước registry), tham số JSON gửi dạng chuỗi JSON: `GET /api/v1/metric-query`. Đường dẫn tĩnh `metric-query`, `metric-source-diagnosis`, `metric-source-unmatched` để không đụng đường dẫn có tham số. Danh sách chỉ số/nguồn trả đủ (không phân trang) vì ít.
- Sửa dùng `version` (lệch thì `conflict`). Xoá là xoá mềm; chưa có thao tác khôi phục (làm cùng thùng rác ở 3C).
- Không giới hạn số chỉ số mỗi datahub ở bước này.
- `limit` nhóm mặc định 1000, tối đa 5000; nhiều hơn thì `truncated: true`.

### Để sẵn chỗ cho các bước sau (chưa làm)

- 3A-2: `MetricDefSchema` là `strictObject` để thêm `formula`, so sánh kỳ, luỹ kế, cohort, mục tiêu, outlier bằng `.extend` / thêm khoá; `buildMetricQuery` trả `Built` (SQL + mô tả nhóm), chỗ cắm cache là `runMetric` (khoá = chỉ số + tham số + phạm vi dữ liệu); `statement_timeout`, giới hạn đồng thời và gộp yêu cầu trùng bọc quanh `ctx.db.execute(built.sql)`.
- Stage 4: tham số snapshot (nguồn đọc bảng snapshot thay `dh_rows`) cắm vào `PlanInput`/`MTable.scope`; "team tại thời điểm" thành nguồn cột như `PhysicalSource`.
- Bảng gộp (3B): chỉ là một bảng mới nên dùng được làm nguồn mà không đổi engine.

### Số đo (máy dev, 100.000 dòng, `metrics-perf.test.ts`)

- Tổng doanh thu theo tháng × một cột chọn (198 nhóm): 124 ms (SQL 120 ms), mục tiêu < 1 s.
- Từng phép tổng hợp không nhóm / nhóm theo tháng: count 15/83 ms; count_distinct 235/264 ms; avg 21/97 ms; median 45/108 ms; p90 42/103 ms; trimmed_mean 157/178 ms; stddev 28/102 ms.
- Ghép theo khoá 100.000 × 100.000 dòng, tổng theo năm: 1.655 ms (SQL 930 ms + chẩn đoán). Vượt 1 s; để 3A-2 (cache) và 3D (load test) xử lý, hoặc dùng cột Liên kết / bảng gộp.

### Sửa lại 3A-1: đọc cột qua nguồn cột (Điều chỉnh mục 1, 19/11)

- `ColumnSource` có thêm `cellExpr(col, data, as)` (`as` = `"text"` cho `->>`, `"json"` cho `->`; `data` là biểu thức SQL của object dữ liệu của dòng: `b.data`, `j1.data`). `JsonbSource` sinh đúng `<data>->>'key'` như cũ; `PhysicalSource`/`PersonalSource` vẫn ném lỗi "Stage 4". `readExpr` giữ nguyên (list/get, `fields=` không đổi, không có chỗ gọi nào phải sửa).
- `MColumn.read?` (`packages/metrics/src/columns.ts`): API điền từ `sourceOf(col).cellExpr` trong `toMColumn`; `valueExpr` dùng nó. Không có `read` (test thuần của package) thì đọc JSONB dưới `key` như trước. Package `metrics` không biết dữ liệu nằm ở đâu.
- Cột công thức: vẫn đọc giá trị lưu (`->>`), không dùng chỗ chuyển lỗi ô như `readExpr` (metric bỏ ô lỗi như ô rỗng, như 3A-1).
- Test: `packages/metrics/test/build.test.ts` (`MColumn.read` giả, SQL dùng biểu thức đó); test 3A-1 pass nguyên.

## Stage 3A-2: engine metric nâng cao (server), mục 1–3 (phiên 19/11)

Phần còn lại của 3A-2 (mục 4–9) chưa làm.

### Chỉ số phái sinh (Module 3 mục 5.2)

- `{ name, formula: "=[A] / [B]" }`, không có `source`/`measure`/`cohort`/`cumulative`/`outliers`, không có `time.field` (schema từ chối). `[Tên chỉ số]` là chỉ số đã lưu cùng datahub (tên không phân biệt hoa thường); chỉ một thành phần (`[Bảng].[Cột]` bị từ chối `bad_formula`). Công thức chạy bằng `evaluate` của `@soe/formula` (đủ hàm kiểu Excel); `packages/metrics/src/post.ts`: `parseDerived` đổi `[Tên]` thành khoá `m0, m1...`, `combineDerived` tính theo từng nhóm.
- Chạy: mỗi chỉ số được tham chiếu chạy đầy đủ (mọi tuỳ chọn của nó) với `time.range`, `time.bucket`, `group_by`, `filter` của chỉ số phái sinh / của lời gọi đè lên (mỗi chỉ số giữ `time.field` của mình); rồi gộp theo khoá nhóm. Nhóm mà một chỉ số không có dòng thì chỉ số đó coi là rỗng (0 trong phép tính, như bảng tính). Lỗi công thức (`#DIV/0!`, `#VALUE!`...) nằm ở `rows[].error`, `value = null`; không làm hỏng cả câu trả lời. `count` của dòng = lớn nhất trong các chỉ số.
- Lồng tối đa 5 tầng (`formula_too_deep`), vòng tròn báo `formula_cycle` kèm chuỗi tên (kiểm lúc lưu và lúc chạy), chỉ số không có hoặc người gọi không đọc được các bảng của nó báo `unknown_metric` kèm danh sách chỉ số có thật (`available`). `table_ids` của chỉ số phái sinh = hợp các bảng các chỉ số nó đọc, nên người chỉ được chia sẻ một bảng không thấy và không tính được chỉ số phái sinh đọc bảng khác.
- Chỉ số phái sinh cần `datahub_id` khi gọi tại chỗ (`datahub_required`). So kỳ, mục tiêu dùng được; cộng dồn không (tỉ số cộng dồn vô nghĩa, `bad_cumulative`). Lệch nhỏ so với thiết kế: thiết kế không nói tới cột ngày của chỉ số phái sinh; chốt như trên để một bộ `time` của lời gọi áp được cho các chỉ số dùng cột ngày khác nhau.

### Thời gian (mục 5.3)

- **So sánh** `compare: "previous_period" | "year_ago"` (đặt trong chỉ số hoặc tham số `compare`, `none` tắt cái đã lưu). Cần `time.range` (`bad_compare`). `year_ago`: cùng các ngày lùi 12 tháng. `previous_period`: khoảng gồm cả tháng thì lùi đúng số tháng đó (tháng này → tháng trước, quý → quý trước); khoảng khác lùi bằng độ dài của nó theo ngày (`shiftRange`, `packages/metrics/src/time.ts`). Kỳ trước chạy cùng câu SQL với khoảng ngày dịch; **ngày của dòng được dịch tới kỳ hiện tại trước khi cắt kỳ** (`+ interval`) nên khoá nhóm hai bên khớp nhau (không phải so theo vị trí). Mỗi dòng có `previous`, `change`, `change_pct` (tỉ số 0,25 = +25%; `null` khi kỳ trước bằng 0 hoặc trống); nhóm chỉ có ở kỳ trước vẫn hiện (value null). `diagnostics.compare` ghi ngày thật của kỳ trước. 29/2 lùi một năm rơi vào 28/2.
- **Luỹ kế** `cumulative`: chỉ `count` và `sum`, cần `time.field` + `time.bucket` (`bad_cumulative`); cộng dồn riêng cho từng tổ hợp nhóm còn lại, theo thứ tự thời gian; ép `order = group`, `limit = 5000`, nhiều nhóm hơn thì lỗi `too_many_groups` (cộng dồn trên nhóm bị cắt sẽ sai). Kỳ không có dòng nào không được điền (chưa vẽ đường liên tục: việc của biểu đồ ở 3C). Kết hợp được với `compare` (cộng dồn từng chuỗi rồi mới ghép).
- **Cohort** `cohort: { start, event, bucket (mặc định month), mature_after?, max_offset? }`: nhóm theo kỳ của `start` và số kỳ từ `start` tới `event` (cột `Kỳ sau <start>`, 0 = cùng kỳ), rồi `group_by` nếu có; dùng được mọi phép đo. Dòng không có `event` không nằm trong ma trận; dòng có `event` trước `start` (kỳ âm) bị bỏ. `mature_after: n` chỉ giữ cohort có kỳ bắt đầu cách kỳ hôm nay ít nhất n kỳ. `time.range` (trên `time.field`) vẫn lọc dòng. Trả thêm `cohort_sizes` (số dòng mỗi cohort, kể cả dòng chưa có `event`, cùng điều kiện lọc/trưởng thành) để biến số đếm thành tỉ lệ. Không dùng với compare/cumulative/target. Chỉ số kỳ (`periodIndex`): ngày, tuần từ thứ Hai, tháng, quý/năm theo năm tài chính.

### Mục tiêu và giá trị ngoại lai (mục 5.4)

- **Mục tiêu** `target`: `{ value }` (hằng số) hoặc `{ table, value_field, period_field?, by? }` (bảng cùng datahub, gọi bằng tên hoặc mã; người gọi phải đọc được bảng đó: `not_found`). Bảng mục tiêu đọc bằng chính engine (tổng `value_field` theo kỳ của `period_field` khi chỉ số có `time.bucket`, và theo các cột `by`), rồi ghép theo khoá: kỳ theo ngày đầu kỳ, các cột nhóm theo **nhãn không phân biệt hoa thường và dấu** (hai dòng "POD" và "Pod" cộng chung một mục tiêu). Mỗi nhóm của chỉ số phải có cột tương ứng trong `by` (`bad_target`), có `time.bucket` thì phải có `period_field`. Chỉ số không nhóm theo kỳ mà có `time.range` thì mục tiêu là tổng các kỳ trong khoảng đó. Mỗi dòng có `target`, `achieved` (tỉ số 0,85 = 85%, null khi mục tiêu trống hoặc 0), `gap` (mục tiêu − giá trị, âm khi vượt); nhóm không có dòng mục tiêu thì `null`. Kiểm lúc lưu chỉ số. Mục tiêu thêm bảng mục tiêu vào `table_ids` của chỉ số.
- **Outlier** `outliers: { mode: include | exclude | separate, k (1,5) }`: cần phép đo có `field` là cột số (`bad_outliers`). Q1, Q3 tính trên **toàn bộ dòng sau lọc và khoảng thời gian** (không theo nhóm, không theo kỳ), bằng `percentile_cont` (cùng cách phân vị của 5.1); khoảng `[Q1 − k·IQR, Q3 + k·IQR]`, biên trong khoảng được giữ. `include`: số liệu như thường, báo `diagnostics.outliers` (`q1, q3, iqr, k, lower, upper, n`); `exclude`: bỏ dòng ngoài khoảng; `separate`: số liệu của dòng trong khoảng, thêm `outlier_rows` cho dòng ngoài khoảng. Dưới 4 giá trị thì không có khoảng (`diagnostics.outliers = null`, không loại gì). Ô trống không bị coi là ngoại lai. Thêm một câu SQL (quartile) khi dùng outlier.

### Chỗ cắm và API

- `runDefinition` (engine.ts) là điểm vào đầy đủ (phái sinh, luỹ kế, so kỳ, mục tiêu); `runMetric` vẫn là một chỉ số trên một nguồn (kèm outlier, cohort, `shift`). Bước 4 (cache, gộp yêu cầu trùng, giới hạn đồng thời, `statement_timeout`) bọc quanh `ctx.db.execute` của các câu SQL lá trong `runMetric`/`rowsOf` và quanh `runDefinition`.
- `metrics.query` thêm tham số `compare`, `cumulative`, `target`, `outliers`; trả thêm `metric.formula`. OpenAPI mô tả tự sinh từ registry; request Bruno làm ở mục 7.
- `QueryOverridesSchema` đã có sẵn các khoá này từ commit WIP.

### Test

- `packages/metrics/test/post.test.ts` (unit thuần: `shiftRange`, `parseDerived`, `combineDerived`, `cumulate`, `compareTables`, `attachTarget`, `iqrBounds`, SQL của shift/cohort/outlier). `apps/api/test/metrics-advanced.test.ts` (27 test so với tính tay bằng JavaScript trên cùng dữ liệu; gồm phân quyền: người ngoài, người chỉ được chia sẻ một bảng, bảng mục tiêu không đọc được).

## Stage 3A-2: chịu tải và xoá cache (mục 4–5, phiên Sonnet B, 19/11)

### Một cửa chạy câu SQL: `apps/api/src/modules/metrics/runner.ts`

- Mọi câu SQL lấy dữ liệu của engine (câu gom nhóm, chẩn đoán ghép, tứ phân vị outlier, cỡ cohort, bảng mục tiêu, danh sách dòng không khớp) đi qua **`runSql(ctx, sql, tables)`**; `ctx.db.execute` chỉ còn dùng cho việc tra định nghĩa (`mt_*`, tên bảng). Thứ tự trong `runSql`: cache → gộp yêu cầu trùng đang chạy → xếp hàng 6 câu/người → `statement_timeout`.
- **Khoá cache = câu SQL đúng như gửi cho database (text + tham số) + `scopeKey` của mọi bảng nó đọc** (băm SHA-256). Lệch nhỏ so với dòng đề bài ("khoá của câu trả lời đầy đủ"): cache **theo từng câu SQL lá**, không theo câu trả lời cuối. Lý do: câu SQL đã chứa mọi thứ quyết định kết quả (định nghĩa chỉ số, các chỉ số phái sinh được tham chiếu mỗi cái một câu, `compare`/`cumulative`/`target`/`outliers`/bộ lọc, các ngày mà khoảng tương đối đã đổi ra tức là cả "ngày hôm nay", tháng bắt đầu năm tài chính, biểu thức đọc cột); nên không thể quên một thành phần của khoá. Phần ghép các câu lá (phái sinh, so kỳ, luỹ kế, mục tiêu) chỉ làm trên bảng nhỏ, không đáng cache. Phạm vi của bảng ghép và bảng mục tiêu có trong khoá vì mỗi câu lá khai báo đủ bảng nó đọc.
- **`scopeKey(access)` ở `apps/api/src/modules/datahub/access.ts`** là nơi duy nhất nói "ai thấy dòng nào": hôm nay `<tableId>:<level>`. `MTable.scopeKey` (do `loadMTable` điền) mang nó vào engine; bảng không có `scopeKey` thì không bao giờ vào cache. Stage 4.1 chỉ cần sửa hàm này (thêm người đọc và cột khoá của khoá phân chia).
- Quyền được kiểm trước cache (`resolveSource`/`loadTableAccess` chạy ở mỗi lời gọi): người bị gỡ chia sẻ nhận `not_found` dù cache còn câu trả lời cũ; hai người cùng mức quyền trên cùng bảng dùng chung câu trả lời; khác mức thì tính riêng.
- Câu trả lời đang tính khi bảng đổi (sự kiện xoá cache tới giữa chừng) **không được lưu** (bộ đếm thế hệ theo bảng); lời gọi tới sau sự kiện không nối vào câu đang chạy từ trước. Cache giữ tối đa 2.000 câu (dùng gần nhất giữ lại), TTL 5 phút làm lưới an toàn, `ms` = 0 khi lấy từ cache hoặc nối vào câu đang chạy. Cache nằm trong bộ nhớ từng tiến trình api (không dùng Redis).
- **Giới hạn đồng thời:** 6 câu/người (theo `actor.userId`), phần còn lại xếp hàng FIFO; slot trả lại cả khi lỗi. Pool kết nối vẫn là 10 như cũ; chưa đặt trần toàn hệ thống riêng (3D xem có cần).
- **Giới hạn thời gian:** mỗi câu chạy trong một transaction ngắn với `set_config('statement_timeout', 10000, true)` (chỉ áp cho câu đó, không rò sang kết nối trong pool). Quá thời gian → `validation_error`, `details.reason = "query_too_heavy"` kèm `hint`, thông báo "Truy vấn quá nặng…". Không thêm mã lỗi mới (đã chốt ở 3A-1). Giá trị chỉnh được trong `metricLimits` (chưa đưa lên cài đặt hệ thống).
- Số đo `metricCacheStats()` (hits, joined, executed, entries) có để test và để 3D đo.

### Xoá cache bằng outbox + SSE (mục 5)

- Subscriber `metrics.cache` (worker; `modules/metrics/invalidate.ts`, đăng ký trong `core/subscribers.ts`) nghe: `datahub.row.*`, `datahub.formula.recalculated` (trừ `state = pending`, chưa đổi gì), `datahub.structure.changed`, `datahub.share.changed`, `org.member.changed`. Chỉ số/nguồn đổi không cần sự kiện: định nghĩa nằm trong câu SQL nên khoá đổi theo.
- Cách báo cho api: worker `pg_notify` kênh `soe_metric_cache` (`{tables:[...]}` hoặc `{all:true}`, chia 100 mã bảng mỗi gói vì giới hạn 8.000 byte); `SseHub` nghe thêm kênh này (`subscribeCache`), `buildApp` nối vào `invalidateMetricCache`. Mất kết nối rồi nối lại thì xoá hết cache (thông báo gửi lúc đứt bị mất).
- Chia sẻ đổi → xoá mọi bảng của datahub đó; cây tổ chức đổi (`org.member.changed`) → xoá hết; cấu trúc đổi → bảng đó (hoặc cả datahub khi không có `table_id`); công thức tính lại → bảng của cột.
- Sau khi xoá cache, worker phát tín hiệu SSE **`metrics.data.changed`** (đã đăng ký trong danh mục sự kiện, chỉ mang mã: `datahub_id`, `table_ids`, `reason`) cho chủ + người được chia sẻ của datahub; sự kiện cây tổ chức không có datahub nên gửi cho mọi người giữ quyền `datahub:datahub:use`. Dashboard 3C nghe chủ đề `metrics` để tải lại. Mỗi sự kiện dòng sinh một tín hiệu (ghi hàng loạt = nhiều tín hiệu): client nên gộp (debounce) khi tải lại.
- **Độ trễ:** cache chỉ bị xoá sau khi worker xử lý sự kiện (cùng độ trễ với SSE hiện có); trong khoảng đó một lời gọi có thể nhận số cũ. Chấp nhận: dashboard tải lại ngay khi có tín hiệu.
- **Chỗ cắm Stage 4 (chưa làm):** snapshot thật (câu SQL đọc bảng snapshot, `scopeKey` kèm mã snapshot) và "team tại thời điểm" (nguồn cột). Cả hai đổi câu SQL/`scopeKey` nên cache theo chúng mà không sửa `runner.ts`.
- Test: `apps/api/test/metrics-load.test.ts` (22 test).

### Hiệu năng ghép theo khoá (mục 6)

- **Số đo (máy dev, 100.000 × 100.000 dòng, tổng theo năm, lần gọi đầu không cache; `metrics-perf.test.ts`): trước 1.655 ms (SQL 930 ms), sau ~705 ms (SQL ~425 ms), 3 lần chạy liền 703–707 ms.** Đạt mục tiêu < 1 s, test nay đòi `< 1000` (trước là `< 5000`).
- Nguyên nhân tìm bằng `EXPLAIN ANALYZE` (lặp lại trên bảng thử ngoài test): (1) Postgres **sắp xếp 100.000 khoá text theo collation của locale** (~300 ms mỗi lần) khi chọn merge join / GroupAggregate; (2) khoá của dòng bảng chính viết trong `ON` bị tính lại ở mỗi lần thăm bảng băm và mỗi lần so bằng (~2 lần chi phí). Việc chuẩn hoá khoá (bỏ dấu, chữ thường) chỉ tốn ~60 ms/100.000 dòng, không phải nút thắt.
- Hai sửa, đều ở `packages/metrics/src/build.ts`: **(a)** khoá ghép là biểu thức `... COLLATE "C"` (`keyOf`): khoá chỉ so bằng nhau, không xếp thứ tự cho người đọc; collation tất định so bằng đúng từng byte nên kết quả ghép không đổi, còn sắp xếp thành `memcmp`. Câu chẩn đoán đi từ 713 ms xuống ~300 ms. **(b)** Với phép ghép theo khoá, bảng chính được bọc trong truy vấn con có hàng rào `OFFSET 0` tính khoá **một lần mỗi dòng** (cột `jkN`), phép ghép so `j.k = b.jkN`. Điều kiện phạm vi bảng chính nằm cả trong hàng rào.
- Giá phải trả: với phép ghép theo khoá, bộ lọc và khoảng thời gian áp **sau** hàng rào, nên không đẩy xuống bước quét bảng chính (không dùng được index tự động trên cột lọc) và khoá được tính cho mọi dòng bảng chính (~60 ms/100.000 dòng). Với bảng chính 100.000 dòng đây vẫn rẻ hơn lợi ích; phép ghép theo cột Liên kết (`link`) và truy vấn không ghép không bị đổi. 3D có thể xét lại nếu bảng chính lớn hơn nhiều.
- Không đổi `work_mem` (thử `64MB`: chỉ giảm ~100 ms, bỏ). Không cần index mới.
- Test: `packages/metrics/test/build.test.ts` ("key join statement": hàng rào, `COLLATE "C"`, phạm vi trong hàng rào; truy vấn không ghép giữ nguyên), `apps/api/test/metrics-join.test.ts` pass nguyên (số liệu ghép đúng).

### API và tài liệu (mục 7)

- Mọi tham số mới của `metrics.query` (`compare`, `cumulative`, `target`, `outliers`, chỉ số phái sinh bằng `formula`) đã có trong OpenAPI từ 3A-2 mục 1–3; mục này **viết lại mô tả** của `metrics.query` cho đủ chúng, cache và lỗi `query_too_heavy`; chạy lại `pnpm docs:openapi` (`docs/api/openapi.json`).
- Bruno: thêm `docs/api/bruno/metrics/query-derived.bru`, `query-compare.bru`, `query-cumulative.bru`, `query-target.bru`, `query-outliers.bru` (cùng đường dẫn `GET /api/v1/metric-query`, mỗi file một ví dụ tham số kèm giải thích). Không có endpoint mới ở 3A-2 (kênh cache là nội bộ, không phải REST). Tín hiệu SSE `metrics.data.changed` nằm trong danh mục sự kiện.

### Test (mục 8–9)

- Thêm: `apps/api/test/metrics-load.test.ts` (22 test: scopeKey, cache, phạm vi, mất quyền, tham số và ngày hôm nay trong khoá, câu đang chạy khi bảng đổi, LRU/TTL, gộp yêu cầu, giới hạn 6 câu, timeout, xoá cache theo dòng/công thức tính lại/chia sẻ/cấu trúc/cây tổ chức/nối lại kết nối, tín hiệu SSE); `packages/metrics/test/build.test.ts` (ghép theo khoá). Test phân quyền: `metrics-access.test.ts` pass nguyên; thêm phần phạm vi/mất quyền ở `metrics-load`.
- **Snapshot và "team tại thời điểm": chỉ để chỗ cắm** (Stage 4), chưa làm: xem mục "Chỗ cắm Stage 4" ở phần cache. Khi cắm, `scopeKey` kèm mã snapshot và câu SQL đọc bảng snapshot; không phải sửa `runner.ts`.

### Câu hỏi còn mở của 3A-2 (không chặn)

- Dashboard mở lâu có thể nhận nhiều tín hiệu `metrics.data.changed` khi có ghi hàng loạt (mỗi sự kiện dòng một tín hiệu): 3C nên debounce khi tải lại. Nếu muốn gộp ở server thì đổi subscriber thành gộp theo (datahub, 500 ms): chưa làm.
- Cache nằm trong bộ nhớ từng tiến trình api; chạy nhiều api thì mỗi cái tự tính lần đầu (3D đo). Chưa có trần toàn hệ thống số câu chạy cùng lúc (chỉ 6/người + pool 10 kết nối).
- `statement_timeout` (10 s), 6 câu/người, TTL 5 phút, 2.000 câu cache đang là hằng số trong `metricLimits`; chưa đưa lên cài đặt hệ thống.

## Stage 3B: bảng gộp (Sonnet, 19/11)

### Cấu trúc

- Migration `0011_datahub_merged_tables.sql`: `dh_tables.kind` (`normal` | `merged`); `dh_merges` (một dòng mỗi bảng gộp: `config`, `source_ids` có index GIN, `status` pending/ok/error, `error`, `diagnostics`, `request_seq` / `synced_seq`, `synced_at`, `version`); `dh_merge_rows` (`ident` -> dòng gộp, kèm bảng và dòng nguồn; để mở dòng gốc và để giữ mã dòng gộp qua các lần đồng bộ). Bảng gộp là bảng của datahub, đếm vào giới hạn số bảng, dòng ở `dh_rows` như mọi bảng (không bảng riêng).
- Mã: `datahub/merge-plan.ts` (thuần: cấu hình Zod, kiểu cột ghép được, chuẩn hoá khoá, `planMerge`), `merge-sync.ts` (đọc nguồn, ghi, vòng worker, `requestRescope`, subscriber), `merge-ops.ts` (lệnh). Worker: `startMergeLoop` (cùng nhịp với vòng công thức); test: `drainOutbox` của `dh-helpers` gọi thêm `processPendingMerges`.

### Đọc nguồn qua phạm vi của chủ (Điều chỉnh mục 3)

- Nguồn được nạp bằng `loadTableAccess` với **chủ bảng gộp làm actor**, yêu cầu mức `owner` (bảng do người khác chia sẻ, kể cả khi chủ đọc được, bị từ chối: `source_not_owned` lúc tạo, `no_access` lúc đồng bộ). Dòng đọc qua **`readableRows(access, alias)`** mới thêm ở `datahub/access.ts` ngay cạnh `scopeKey`: `access.scope()` + chưa vào thùng rác. Stage 4.1 (khoá phân chia) chỉ sửa `scope()`, `scopeKey` và `readableRows` ở file đó; bảng gộp không chép dòng chủ không thấy.
- Đường đồng bộ lại khi phạm vi đổi: **`requestRescope(db, event)`** (`merge-sync.ts`) là một cửa duy nhất đổi "cái gì vừa đổi" thành "bảng gộp nào phải đồng bộ lại": dòng hoặc giá trị công thức của nguồn (`datahub.row.*`, `datahub.formula.recalculated` không phải `pending`), cấu trúc (cột, thùng rác, đổi chủ), `datahub.share.changed` (mọi bảng gộp trong datahub đó hoặc có nguồn ở đó), `org.member.changed` (mọi bảng gộp). Hôm nay "đồng bộ lại" là đọc lại cả nguồn qua `readableRows` (phạm vi = cả bảng) rồi so sánh, nên không ghi gì nếu không có gì đổi. 4.1 thêm trigger (đổi cột khoá, đổi cây) ngay trong hàm này.
- Tất cả đi qua một subscriber (`datahub.merge`), nên khi nguồn là bảng template của Deals sau này không phải đổi chỗ nào khác.

### Đồng bộ

- Một transaction mỗi bảng gộp, khoá `pg_try_advisory_xact_lock` (hai worker không chạy cùng một bảng). `request_seq` tăng mỗi yêu cầu; đồng bộ đọc `request_seq` lúc bắt đầu và ghi `synced_seq` lúc xong, nên yêu cầu đến giữa lúc chạy không mất. Vòng worker lấy bảng có `request_seq > synced_seq`.
- So sánh với dòng đang có theo `ident`: thêm, sửa (chỉ khi các ô do gộp quản lý đổi), xoá mềm, khôi phục (dòng nguồn quay lại thì **cùng dòng gộp**, không sinh dòng thứ hai). Mã dòng gộp ổn định: `ident` = khoá chuẩn hoá khi chống trùng (nên người thắng đổi thì dòng gộp vẫn là dòng đó), hoặc `nguồn:dòng` khi không có khoá hay khoá rỗng.
- **Không lịch sử dòng, không nhật ký, không đổi `version` và "Ngày sửa"** (cùng luật với công thức). Phát `datahub.row.created/updated/deleted/restored` (cho SSE, cache metrics, `recordChanges` cho công thức/lookup/rollup đọc bảng gộp) và `datahub.merge.synced` (UI làm mới trạng thái). Công thức cùng dòng tính ngay trong transaction (`RowFormulas`), công thức đọc cả cột do worker tính như bảng thường. Bảng gộp là nguồn của metrics không cần đổi engine: cache bị xoá bằng chính subscriber `metrics.cache` nghe các sự kiện dòng đó.
- Số đo (máy dev, `datahub-merge-perf.test.ts`): 100.000 + 50.000 dòng nguồn, 30.000 khoá trùng, bảng gộp 120.000 dòng: đồng bộ lần đầu ~13 s; sau khi sửa một dòng nguồn đồng bộ ~1,2 s và chỉ ghi 1 dòng. Đọc toàn bộ dòng nguồn vào bộ nhớ theo trang 5.000 (đủ cho cỡ này; nguồn lớn hơn nhiều thì cần đồng bộ từng phần: để 3D/Stage sau).

### Nguồn mất

- Nguồn bị xoá/vào thùng rác, mất quyền chủ (đổi chủ datahub), hoặc là bảng gộp: `status = error`, `error` liệt kê từng nguồn kèm lý do (`deleted`, `no_access`, `merged`). **Cả bảng ngừng cập nhật** (không đồng bộ nửa vời làm mất dòng của nguồn bị mất), giữ dữ liệu lần đồng bộ cuối; nguồn trở lại (khôi phục) thì tự đồng bộ lại. Người được chia sẻ thấy lỗi nhưng không thấy tên nguồn (họ có thể không được chia sẻ nguồn). Lỗi bất ngờ khi đồng bộ: `error` với `sync_failed`, đặt `synced_seq` để không lặp mỗi nhịp.
- Cột nguồn bị xoá hoặc đổi sang nhóm kiểu không khớp: **không phải lỗi**, là cảnh báo (`missing_column`, `type_mismatch`) và ô để trống.

### Ghép cột, kiểu, chống trùng

- Tự ghép theo tên (`normName`: bỏ khoảng trắng đầu cuối, không phân biệt hoa thường); **tên cột lấy từ nguồn ưu tiên cao nhất có cột đó** (nên đổi thứ tự có thể đổi chữ hoa thường của tên; khoá chống trùng so tên không phân biệt hoa thường nên không vỡ). Ghép tay bằng `columns: [{name, from: {bảng: cột}}]`. Cột mới giữ **mã cột cũ khi cùng tên và cùng kiểu** (view, công thức, chỉ số đọc cột đó không đổi) khi cập nhật cấu hình.
- Kiểu ghép được (nhóm): văn bản (text, long_text, email, phone, url), số (number, currency, percent, rating), ngày, ngày giờ, checkbox, người dùng, lựa chọn. Cùng kiểu giữ nguyên; cùng nhóm thành kiểu thường (text, number); **một/nhiều lựa chọn thành văn bản (tên lựa chọn, nhiều thì nối ", ")** vì mã lựa chọn riêng từng bảng. Khác nhóm: `incompatible_types` kèm danh sách kiểu. Đính kèm, liên kết, tự tăng, cột hệ thống không ghép (tự ghép thì bỏ qua, ghép tay thì lỗi). Cột công thức/lookup/rollup ở nguồn ghép theo kiểu kết quả, chép giá trị đã tính (thành cột thường ở bảng gộp, theo dõi tính lại của nguồn).
- Khoá chống trùng 1–5 cột; chuẩn hoá bỏ dấu (đ -> d), chữ thường, gộp khoảng trắng. **Dòng có mọi cột khoá rỗng giữ nguyên, không so trùng** (kèm số `empty_key_rows`). Ba cách: `priority` (nguồn cao hơn, cùng nguồn thì dòng nhỏ số hơn), `latest` (`updated_at` lớn nhất, hoà thì theo ưu tiên), `cell_merge` (dòng ưu tiên cao nhất, ô rỗng lấy giá trị không rỗng đầu tiên theo ưu tiên). Cột `Nguồn` = "Tên datahub – Tên bảng" (tên bảng riêng lẻ lặp lại giữa các datahub, ví dụ "Bảng 1"), `Mã dòng gốc` = mã dòng của dòng thắng. Không chọn khoá: cảnh báo `no_key`.
- Chẩn đoán trả mỗi lần (`datahub.merge.get`, `datahub.merge.preview`): câu đọc được ("Gộp 3 bảng: 1.240 dòng, loại 87 dòng trùng khoá (40 nhóm trùng)."), số dòng đọc/giữ/loại từng nguồn, cảnh báo, 20 nhóm trùng mẫu; `datahub.merge.duplicates` phân trang đủ nhóm (tính lại qua phạm vi của chủ); `datahub.merge.preview` chạy cả kế hoạch không ghi (nặng ngang một lần đồng bộ, giao diện gọi sau 450 ms không gõ).

### Chỉ đọc và quyền

- `assertWritable` ở `applyRowOps` và `restoreRows` (một cửa của mọi ghi dòng: API, import, dán, tìm dòng trùng) từ chối cả **chủ**; người được chia sẻ quyền Sửa bị hạ xuống Xem ở `loadTableAccess` (nên mọi chỗ kiểm `edit_data` đều chặn). Cột: bảng gộp chỉ thêm được cột **công thức/lookup/rollup**; cột dữ liệu chỉ đổi tên, mô tả, định dạng, vị trí; không xoá, không khôi phục, không đổi kiểu (qua `datahub.merge.update`).
- Chỉ chủ datahub tạo, cấu hình (`merge.update`), đồng bộ tay, xem nhóm trùng và dòng gốc. Người được chia sẻ xem `merge.get` ở dạng rút gọn (trạng thái, tổng số dòng; không có cấu hình, tên nguồn, nhóm trùng). Một bảng gộp không làm nguồn của bảng gộp khác (tránh vòng).
- Giao diện: nút "Tạo bảng gộp" ở thanh bảng (tên khác "Thêm bảng" để không đụng bộ chọn của các e2e cũ) (chỉ chủ), thanh trạng thái trên grid, trình cấu hình, danh sách nhóm trùng, liên kết "Mở bảng nguồn" ở khung chi tiết dòng (chỉ chủ; mở bảng nguồn, không nhảy tới dòng vì chưa có địa chỉ tới một dòng). "Nhập dữ liệu" của datahub không liệt kê bảng gộp.

### Test

- `apps/api/test/datahub-merge-plan.test.ts` (11, thuần), `datahub-merge.test.ts` (20: tạo, ghép cột tay và tự ghép, ba cách chống trùng, khoá rỗng, theo nguồn, công thức, chỉ đọc, không vết, quyền, giới hạn bảng, cập nhật cấu hình, nguồn mất/đổi chủ/cột mất, `requestRescope`, metrics), `datahub-merge-perf.test.ts` (100.000 + 50.000 dòng). e2e `apps/web/e2e/stage3b.spec.ts` (7 luồng desktop).
- Lỗi giao diện tìm thấy khi viết e2e, đã sửa: bản xem trước gửi với biểu mẫu cũ (rỗng) vì điều kiện `enabled` đọc state thay vì thân đã debounce; khoá chống trùng lưu theo tên đã chuẩn hoá để không vỡ khi đổi thứ tự nguồn làm đổi chữ hoa thường của tên cột tự ghép.

### Câu hỏi còn mở của 3B (không chặn)

- Nguồn rất lớn (hàng triệu dòng): đồng bộ hiện đọc cả nguồn vào bộ nhớ; chưa có đồng bộ từng phần theo `row_ids` của sự kiện.
- Chủ đổi tên một cột nguồn: cột gộp vẫn trỏ đúng (theo mã cột) nhưng tên cột gộp không đổi theo; chủ đổi tên bằng tay ở bảng gộp (cho phép).

## Stage 3C-1: dashboard và biểu đồ cơ bản (Sonnet, 19/11)

### Server (bước 1)

- Không cần migration: `mt_dashboards` (name, position, config) và `mt_charts` (position, config) đã có từ 3A-1. JSON biểu đồ (`ChartDef`, `packages/metrics/src/chart.ts`) nằm ở `mt_charts.config`; vị trí `layout {x,y,w,h}` (lưới 12 cột) nằm **trong** config của biểu đồ, không ở bảng dashboard, nên lưu bố cục không đụng `version` của dashboard.
- Ops mới (`apps/api/src/modules/metrics/dashboard-ops.ts`): `metrics.dashboard.list/get/create/update/reorder/duplicate/delete/trash/restore`, `metrics.chart.create/update/delete/layout`. `update` dashboard chỉ đổi tên (có `version`); bố cục lưu bằng `metrics.chart.layout` (nhiều biểu đồ một lần, **không kiểm version**, lần ghi sau cùng thắng, **không ghi nhật ký** vì là thao tác tự lưu). Sửa biểu đồ có `version`; không gửi `layout` thì giữ vị trí cũ.
- **Quyền 3C-1: chỉ chủ datahub** đọc và sửa dashboard (người được chia sẻ, Leader, Manager, Admin, Guest đều `forbidden`/`not_found`). Người được chia sẻ vẫn gọi `metrics.query` trong phạm vi của mình. Chia sẻ dashboard (tính bằng quyền chủ) là 3C-2: lúc đó chỉ cần mở `loadDash`/`loadChart` cho người nhận ở mức xem; schema chưa chặn.
- Giới hạn 20 dashboard / 30 biểu đồ là cài đặt `metrics.max_dashboards`, `metrics.max_charts` (Admin chỉnh ở Cài đặt hệ thống). Nhân bản và khôi phục cũng bị tính vào giới hạn. Dashboard trong thùng rác không tính.
- Xoá dashboard = xoá mềm; thùng rác 7 ngày dùng chung việc dọn hằng đêm (đã đăng ký `mt_charts`, `mt_dashboards` ở `datahub/trash.ts`). Khôi phục trùng tên thì `conflict` với `reason: duplicate_name`; gửi `name` để khôi phục dưới tên khác (cùng cách với bảng/datahub). Biểu đồ xoá là xoá mềm, chưa có API khôi phục (giao diện hỏi xác nhận).
- Nhân bản: tên mặc định `<tên> (bản sao)`, `(bản sao 2)`..., sao chép mọi biểu đồ với `layout`.
- Server kiểm biểu đồ lúc lưu: JSON đúng chuẩn (strict, lỗi nêu đường dẫn), mỗi chuỗi số liệu có `metric_id` tồn tại trong datahub hoặc `metric` viết tại chỗ qua `validateDefinition`; lỗi kèm "Chuỗi số liệu thứ N". Server **không tính số** khi lưu biểu đồ.

### Web (bước 2)

- Route: `/datahub/:id/dashboard` và `/datahub/:id/dashboard/:dashboardId` (cùng `DatahubPage`); tab "Dashboard" chỉ hiện với chủ datahub. Lần đầu vào, nếu chưa có dashboard nào (kể cả thùng rác trống) thì tự tạo "Dashboard 1" (một lần mỗi phiên).
- Thư viện vẽ: **ECharts 5** (`echarts/core`, nạp lazy), lưới kéo thả **tự viết** (`lib/dashboard/layout.ts` thuần, có test; `pages/datahub/dashboard/grid.tsx`) thay `react-grid-layout`: lưới 12 cột, hàng 76px, đẩy xuống rồi dồn lên; kéo bằng chuột/cảm ứng ở tay nắm, đổi kích thước ở góc, **bàn phím** (mũi tên trên tay nắm/góc) là cách làm thay thế. Dưới 640px xếp một cột, không kéo. Bố cục lưu bằng `metrics.chart.layout` sau 400 ms; màn hình cập nhật ngay qua cache.
- Biểu đồ chỉ hiển thị kết quả `metrics.query` (mỗi chuỗi số liệu một lần gọi, song song, mỗi biểu đồ có trạng thái tải/rỗng/lỗi riêng). **Không có phép cộng nào ở client** (sửa sau rà của Opus): phần "Khác" của biểu đồ tròn và tổng dòng/cột/tổng chung của pivot do engine tính, xem mục "Sửa sau rà" bên dưới. Chồng 100% đổi mỗi cột thành tỉ lệ của tổng cột đó (chỉ để vẽ; tooltip vẫn là số thật).
- Biểu đồ tròn mặc định tối đa 8 phần (Module 3 mục 7; `chuan-giao-dien.md` ghi 5, lấy theo Module 3, chỉnh được 2–8).
- Số liệu của biểu đồ canvas cũng có một bảng ẩn (`sr-only`, `data-testid="chart-data"`) cho trình đọc màn hình và để test; tooltip dựng HTML đã escape (tên có `<b>` hiện là chữ).
- Số lớn của thẻ KPI: `FitText` chọn cỡ chữ lớn nhất để cả số nằm trên một dòng (không ngắt giữa số, không cắt).
- Khung cấu hình bên phải **tự lưu** (không nút Lưu): biểu đồ đủ thông tin thì tạo lần đầu, sau đó sửa (tuần tự, có `version`); đóng khung thì lưu nốt thay đổi còn đang chờ. Chưa đủ thông tin thì không lưu và báo thiếu gì. Chỉ số tại chỗ được tự đặt tên theo phép tính + cột; "Lưu thành chỉ số" tạo `mt_metrics` và đổi chuỗi sang `metric_id`; "Lưu thành nguồn dữ liệu" lưu bảng đang chọn (thêm phép ghép bảng bằng API `metrics.source.update`; chưa có trình ghép bảng trong khung cấu hình).
- SSE: `metrics.data.changed` được chuyển lên `liveBus` (sửa `lib/session.tsx`); dashboard gộp tín hiệu (600 ms) rồi tải lại mọi truy vấn của mình.
- Lọc ở khung cấu hình dùng lại `FilterEditor` của Datahub (chỉ cột của bảng chính).
- Chưa làm (để 3C-2 hoặc sau): bộ lọc chung và lọc chéo (`EChart` đã có `onPick`), xem các dòng, xuất CSV/PNG, JSON xuất/nhập, chia sẻ dashboard, dashboard hệ thống khoá, trình ghép bảng trong khung cấu hình, sparkline chỉ chạy khi series có cột ngày rõ (chỉ số đã lưu không có `time.field` ở series thì không hiện).

### Sửa sau rà của Opus: "Khác" và tổng pivot do engine tính (19/11)

- Lỗi: client cộng kết quả nhóm cho "Khác" và tổng pivot, sai với avg/median/đếm không trùng và vi phạm "một số liệu chỉ có một nơi tính". Đã xoá; web chỉ vẽ.
- `metrics.query` thêm hai tham số (`QueryOverridesSchema`, OpenAPI, Bruno `query.bru`):
  - `top=N` (2–50): engine chạy câu chính sắp theo giá trị giảm dần lấy N nhóm; nếu còn nhóm nữa thì chạy **một câu thứ hai trên chính các dòng ngoài top** (điều kiện `excludeFirst` của kế hoạch: nhóm khác các giá trị top, số so bằng `numeric`, chuỗi/bool so bằng `text`, null xử lý riêng) với cùng phép tổng hợp, không nhóm. Kết quả thêm dòng `other: true` (nhãn "Khác") và `other_groups` (số nhóm đã gộp, đếm bằng một câu `GROUP BY`). Đúng một cột nhóm (hoặc một trục thời gian), không cohort.
  - `totals=true`: engine chạy thêm câu với `keepGroups` (chỉ giữ một phần các cột nhóm): `by_first` (theo nhóm thứ nhất), `by_rest` (theo tổ hợp các nhóm còn lại), `grand` (không nhóm). Mỗi giá trị là phép tổng hợp trên chính các dòng của nhóm rộng hơn, đúng cho mọi phép (kể cả trimmed_mean, median). Một cột nhóm thì chỉ có `grand`; không có cột nhóm thì lỗi `bad_totals`.
- Mọi câu đi qua `runSql` (cache theo câu SQL, giới hạn đồng thời, hết giờ 10 giây). Dùng chung kế hoạch với câu chính nên cùng phạm vi dữ liệu, bộ lọc, khoảng thời gian và (với `top`/`totals`) cùng cách xử lý ngoại lai.
- Không hỗ trợ với chỉ số phái sinh (`unsupported_for_derived`, vì tỉ số của các tổng khác tổng của các tỉ số), và không dùng cùng so sánh, cộng dồn, mục tiêu, cohort (`unsupported_combo`): báo lỗi rõ thay vì tính sai.
- Web: biểu đồ tròn/donut gọi với `top = max_slices` (mặc định 8) và `order=value_desc`; pivot gọi với `totals=true` khi bật "Tổng dòng và cột". Hai tham số này sinh lúc vẽ, không lưu trong JSON biểu đồ. Đã xoá `isAdditive`; ghi chú "không cộng gộp được" đổi thành "Khác gộp N nhóm".
- Test: `apps/api/test/metrics-top-totals.test.ts` (12 test: sum, avg, median, count_distinct, count so với tính tay trên toàn bộ dòng), `apps/web/test/dashboard-lib.test.ts`.
- Câu hỏi để Stage 12: `chuan-giao-dien.md` ghi tròn tối đa 5 phần, Module 3 ghi 8 (đang dùng 8).

## Stage 3C-2: biểu đồ còn lại, tương tác, chia sẻ (Sonnet, 20/11)

### Một cửa lấy số của biểu đồ: `metrics.chart.data`

- Mỗi biểu đồ gọi **một** `metrics.chart.data` (GET `/chart-data`) thay cho một `metrics.query` mỗi chuỗi như 3C-1. Server (`apps/api/src/modules/metrics/chart-run.ts`) chạy từng chuỗi bằng `runDefinition`, rồi tính nốt những gì loại biểu đồ cần ở `packages/metrics/src/chart-view.ts`. Web chỉ vẽ: không cộng, chia, chia khoảng hay xếp hạng ở client (CLAUDE.md "Phân vai" điểm 6). `metrics.query` giữ nguyên cho API/AI.
- Gọi bằng `chart_id` (biểu đồ đã lưu, server đọc JSON đã lưu nên người xem không gửi được định nghĩa tuỳ ý) hoặc `chart` + `datahub_id` (xem trước khi cấu hình, chỉ chủ). Trả `series` (kết quả từng chuỗi, cùng dạng `metrics.query`), `spark` (thẻ KPI), `view` (số đã tính cho loại cần), `notes`, `rows_series`, `can_view_rows`.
- `view` theo loại: **funnel** (`pct_of_first`, `pct_of_prev`; một chuỗi có nhóm thì mỗi nhóm một bước, sắp giá trị giảm dần), **waterfall** (`start/add/subtract` theo `series.step`, luỹ kế `start → end`, thanh tổng cuối `options.total` mặc định bật; một chuỗi có nhóm thì mỗi nhóm một bước cộng, âm thì giảm), **histogram** (`width_bucket` ở SQL, `bins` 2–50, bin rỗng giữ 0, một giá trị lặp lại là một bin), **boxplot** (SQL một câu: Q1/trung vị/Q3, min/max, râu theo 1,5·IQR, ngoại lai tối đa 60 giá trị mỗi nhóm, `outlier_count` đủ), **scatter/matrix** (ghép hai chuỗi theo khoá nhóm; nhóm thứ hai trở đi là màu; ma trận chia góc theo `x_split/y_split` hoặc trung vị các điểm do server tính, kèm số điểm mỗi góc), **ranking** (`rank`, `pct_of_max` chỉ để vẽ thanh), **cohort** (tam giác: hàng là kỳ bắt đầu, cột là số kỳ sau; ô của kỳ chưa tới là `pending`; `rate = value / cỡ cohort` chỉ khi phép đo là count/count_distinct). Bullet, đồng hồ, heatmap dùng `series` (đã có `target/achieved/gap` của engine).
- Quyết định: histogram và boxplot cần **chỉ số gốc có `measure.field` là cột số** (không dùng chỉ số phái sinh): báo `unsupported_for_derived`/`bad_measure`. Cohort cần chỉ số có `cohort`. Scatter/matrix đúng hai chuỗi. Giới hạn 5.000 điểm (MAX_GROUPS), `truncated` báo khi cắt.
- Bố cục ECharts cho cả 11 loại mới (để xuất PNG chung một đường); DOM chỉ cho thẻ KPI, bảng, pivot, ghi chú (không có PNG).

### Bộ lọc chung và lọc chéo

- `ViewFilters` = `{range?, conditions?:[{field, op: eq|neq|contains|in, value}], cross?:[{chart_id?, field, kind, bucket?, value}]}` (`packages/metrics/src/dash-filter.ts`). Server đổi thành `soft_filter` + `soft_range` của `QueryOverrides` cho từng truy vấn. **Mềm**: điều kiện nào bảng của biểu đồ không có cột đó (hoặc cột Một lựa chọn không có lựa chọn đó) thì bị bỏ qua cho biểu đồ ấy và nêu ở `notes` ("Bộ lọc chung "Loại" không áp dụng cho biểu đồ này"), không làm biểu đồ lỗi. Khoảng thời gian chỉ áp cho chuỗi có cột ngày (`time.field`); `compare` dịch theo khoảng này. Với chỉ số phái sinh, bộ lọc đi xuống từng chỉ số thành phần.
- Lọc chéo: bấm một cột/điểm/phần → cho mỗi cột nhóm của dòng đó một điều kiện `eq` (kỳ thời gian thì khoảng ngày của kỳ, nhóm trống thì `is_empty`); biểu đồ vừa bấm không tự lọc mình (`chart_id`); bấm lại đúng phần đó thì bỏ. Dòng "Khác" không bấm được. `options.ignore_filters` / `ignore_cross` cho từng biểu đồ. Trạng thái lọc chéo chỉ ở trình duyệt (không lưu).
- Bản riêng: bảng mới `mt_dashboard_prefs` (migration 0012). `metrics.dashboard.filters.save/reset` (mọi người xem, không ghi nhật ký vì tự lưu mỗi lần đổi). Mặc định do chủ đặt: `metrics.dashboard.update {filters}` (nút "Lưu làm mặc định", xoá luôn bản riêng của chủ). Các cột lọc được (`fields`: Một lựa chọn, văn bản, checkbox) gộp theo tên từ các bảng nguồn của biểu đồ, đọc bằng quyền chủ.

### Chia sẻ: số tính bằng quyền chủ, dòng bằng quyền người xem

- `mt_dashboard_shares` (migration 0012). `viewDash` (`dashboard-access.ts`) trả vai trò: `owner`, `shared`, hoặc `guest`; người khác `not_found` (Leader, Manager, Admin không có gì thêm). Số luôn tính trong ngữ cảnh **chủ** (`computeCtx`): cache dùng chung vì `scopeKey` là của chủ.
- Người nhận không nhận định nghĩa: `metrics.dashboard.view` chỉ trả cách vẽ (loại, tiêu đề, tuỳ chọn, vị trí, nhãn chuỗi). `view` ghi nhật ký mỗi lần mở (`audit: always`); chia sẻ/bỏ chia sẻ cũng ghi. **Chưa ghi**: từng lần `metrics.chart.data` (30 biểu đồ mỗi lần mở sẽ ngập nhật ký); người cố tình bỏ qua `view` mà gọi thẳng `chart.data` thì không có dòng nhật ký, chỉ có `chart.rows/csv`.
- Xem các dòng / CSV (`metrics.chart.rows`, `metrics.chart.csv`, `audit: always`): đọc bảng nguồn bằng quyền **người xem**; người xem không đọc được bảng thì `forbidden` (`no_source_access`), giao diện không hiện nút. Trả `total_visible` / `total_owner` ("Bạn thấy x/y dòng tạo nên con số này"). Hôm nay (chưa có khoá phân chia) người xem có quyền xem bảng thì x = y; khi có khoá phân chia (Stage 4.1) chỉ cần `scopeKey`/`scope()` đổi, không sửa chỗ này. Chỉ số phái sinh không có dòng riêng (`no_rows_for_derived`). CSV: UTF-8 có BOM, tối đa 5.000 dòng, ô bắt đầu bằng `= + @` hoặc `-` + chữ được thêm dấu `'` (chống chèn công thức).
- Guest: loại dữ liệu `dashboard` (kênh web) đăng ký ở khung cấp dữ liệu Guest (Module 1 mục 5.2). **Tự đặt (an toàn):** loại dữ liệu theo cây nên nếu chỉ cần có lần cấp thì Guest xem được mọi dashboard của mọi người trong cây; thêm cờ `guest_visible` (mặc định tắt, chủ bật ở hộp chia sẻ) để chủ chọn từng dashboard. Bản nhân bản không mang cờ. Người chia sẻ trực tiếp không được là Guest. Ghi vào "Câu hỏi còn mở" của progress.md để Dương duyệt.
- **Bộ lọc của người không phải chủ bị giới hạn (Opus rà 20/11):** vì số tính bằng quyền chủ, lọc tự do sẽ cho dò giá trị từng dòng. Với `shared`/`guest`, `checkViewerFilters` (`dashboard-access.ts`, gọi ở `chart.data`, `chart.rows`, `chart.csv`, `filters.save`) chỉ nhận: `conditions` trên cột của `dashFields` của dashboard (cột văn bản chỉ `eq`/`in`, không `contains`); `cross` trên cột mà một biểu đồ của dashboard nhóm theo (group_by hoặc cột ngày có bucket) và `chart_id` thuộc dashboard. Ngoài ra `forbidden` với `reason: filter_field_not_allowed`, không bỏ qua im lặng. `range` tự do; chủ không bị giới hạn. Web: thanh lọc của người xem lọc cột văn bản theo giá trị đúng.
- Trang người nhận: `/dashboard` (danh sách chia sẻ cho mình, mọi người đã đăng nhập thấy mục menu) và `/dashboard/:id` (cùng `DashboardView` ở chế độ `viewer`: không kéo thả, không sửa; menu thẻ có Xem các dòng/CSV khi có quyền bảng, PNG với biểu đồ canvas).

### JSON xuất/nhập

- `metrics.dashboard.export`: `{format:"soe-dashboard", version:1, name, filters?, charts}`; chỉ số đã lưu được viết thẳng vào chuỗi (bỏ `metric_id`), bảng và nguồn gọi bằng TÊN (nên nhập được vào datahub khác có bảng cùng tên). `metrics.dashboard.import`: mỗi biểu đồ kiểm như `chart.create`; sai thì `validation_error` "Biểu đồ thứ N của JSON: …" (kể cả bảng không tồn tại), không tạo nửa chừng; tên trùng thì thêm "(bản sao)" (hoặc gửi `name`); tính vào giới hạn 20 dashboard / 30 biểu đồ.

### Chưa làm / ghi chú

- Trình ghép bảng trong khung cấu hình: **không làm** (Module 3 mục 11 để ở "Trình tạo bảng gộp" của 3B; nguồn ghép tạo bằng API `metrics.source.*` như 3C-1). Dashboard hệ thống khoá (Module 4). PDF cả dashboard (Module 3 mục 8: để sau).
- PNG xuất bằng `getDataURL` của ECharts ở trình duyệt; thẻ KPI, bảng, pivot, ghi chú không có PNG.
- Người xem qua chia sẻ dashboard (không có chia sẻ datahub) chưa tự tải lại khi dữ liệu đổi: tín hiệu `metrics.data.changed` chỉ gửi cho chủ và người được chia sẻ datahub. Họ tải lại trang để lấy số mới (số vẫn đúng, cache của api đã bị xoá). Để sau nếu cần.
- Dev build gắn tay cầm `__echart` lên phần tử canvas để e2e bấm đúng cột (`import.meta.env.DEV`).

## Stage 3D: load test (Sonnet, 20/11)

Không sửa engine: tiêu chí đạt ngay ở lần đo đầu, nên không có tối ưu và không có số "trước/sau".

**Chạy lại:** `LOAD_TEST=1 pnpm exec vitest run apps/api/test/metrics-load-3d.test.ts` (~3 phút; không có `LOAD_TEST` thì file tự bỏ qua để `pnpm test` không nặng thêm). Đổi cỡ: `LOAD_ROWS`, `LOAD_USERS`, `LOAD_PARALLEL` (mặc định 100.000 / 20 / 6), `LOAD_DISTINCT` (số bộ lọc chung khác nhau ở ca xấu nhất; mặc định = số người). Số đo ghi ra stderr, dòng bắt đầu `[load]`.

**Kịch bản** (dữ liệu tự sinh bằng SQL, không dùng `examples/`): bảng 100.000 dòng (văn bản, số, 3 cột chọn, 2 ngày, cột công thức `=[Doanh thu]*2`) và bảng Thanh toán 100.000 dòng để ghép theo khoá. Dashboard 30 biểu đồ: 4 KPI (so kỳ, sparkline, cột công thức), 3 cột, thanh, 2 đường (luỹ kế, theo tuần), vùng, kết hợp, tròn, donut, 2 bảng, 2 pivot, phễu, waterfall, histogram, box plot, scatter, ma trận, heatmap, xếp hạng, cohort, đồng hồ, bullet, 2 biểu đồ ghép bảng, 1 chỉ số phái sinh. 20 người = chủ + 19 người được chia sẻ dashboard (đi đường tính bằng quyền chủ). Mỗi người gọi `metrics.dashboard.view` rồi `metrics.chart.data` cho 30 biểu đồ, tối đa 6 lời gọi cùng lúc (mức song song của trình duyệt với một host), cả 20 người cùng lúc, `resetMetricCache()` trước mỗi lượt lạnh. Máy dev 8 nhân, Postgres, api, worker và test cùng một máy.

**Số đo** (ms; mỗi lượt 600 lời gọi `chart.data`):

| Kịch bản | p50 | p95 | max | mở cả dashboard (max) | lỗi |
|---|---|---|---|---|---|
| Lạnh, mọi người cùng dashboard (tiêu chí) | 277 | 846 | 900 | 2.336 | 0 |
| Nóng (cache có) | 119 | 160 | 164 | 778 | 0 |
| Lạnh + 6 người sửa dòng nguồn liên tục (66 lần sửa trong lượt) | 453 | 931 | 1.519 | 3.539 | 0 |
| Ca xấu nhất: 20 bộ lọc chung khác nhau, không dùng chung gì | 2.990 | 6.688 | 8.830 | 21.625 | 0 |

Theo loại biểu đồ, lượt lạnh (max): box plot 806, cohort 693, heatmap 478, scatter 354, ma trận 351, ranking 322, histogram 292, KPI 880 (KPI ghép bảng là chậm nhất), cột 901 (cột ghép bảng), còn lại dưới 420. Lượt nóng mọi loại dưới 170. **Đạt tiêu chí Module 3 mục 6.1 điểm 5** (mọi biểu đồ dưới 3 s, không lỗi, không `statement_timeout`).

**Vì sao lượt lạnh nhanh:** 20 người cùng dashboard chỉ chạy 44 câu SQL (`executed=44`; 647 lời gọi nối vào câu đang chạy, 309 lấy từ cache), vì số tính theo quyền chủ nên khoá cache giống nhau. Một người mở một dashboard lạnh một mình: 44 câu, tổng ~4,2 s tuần tự (mỗi câu 10 đến 150 ms; box plot 505, ghép bảng 270 đến 390 mỗi câu).

**Ca xấu nhất (thêm, không phải tiêu chí):** mỗi bộ lọc chung khác nhau là cả bộ 44 câu quét lại 100.000 dòng, nên thời gian tăng theo **số bộ lọc khác nhau cùng lúc**, không theo số người: 3 bộ lọc: max 1.941; 6 bộ lọc: max 2.956 (vừa trong 3 s); 12: max ~5.200; 20: max 8.830. Không lỗi, không chạm 10 s. Giới hạn là CPU của Postgres (8 nhân), không phải hàng đợi: mỗi chủ dashboard có 6 câu cùng lúc (người xem dùng chung 6 chỗ của chủ, đúng thiết kế) và pool 10; thử không cần nới. Test chỉ yêu cầu không lỗi và dưới 10 s cho ca này.

**Ghi chú 3B (bảng gộp 120.000 dòng từ 100.000 + 50.000):** đồng bộ lần đầu ~10 s. Sửa 1, 5 hoặc 20 dòng nguồn **cùng lúc** đều ra đúng **một lượt đồng bộ ~1,3 s** (các yêu cầu gộp lại nhờ `request_seq`), không nhân theo số người sửa. 10 người sửa liên tục 6 s (180 lần sửa): 5 lượt đồng bộ, 6,4 s CPU liên tục (một bảng gộp bận ~100% một nhân khi bị sửa liên tục, mỗi lượt đọc lại 150.000 dòng). Không có lỗi, bảng gộp về `ok`. **Chưa đồng bộ theo `row_ids`:** chi phí bị chặn ở một lượt mỗi ~1,3 s mỗi bảng gộp, chưa cần; nên làm nếu có nhiều bảng gộp lớn bị sửa liên tục cùng lúc (Stage sau).

**Chưa đo / ghi cho sau:** cache nằm trong bộ nhớ từng tiến trình api (chạy nhiều api thì mỗi cái tự tính lần đầu); phép ghép theo khoá vẫn là câu chậm nhất (khoá chuẩn hoá tính lại mỗi câu, ~120 ms mỗi bên), nếu cần: dùng cột Liên kết hoặc bảng gộp (Module 3 mục 6.1 điểm 5); bảng nguồn có khoá phân chia (Stage 4.1) sẽ khiến mỗi người một phạm vi, tức giống ca "nhiều bộ lọc khác nhau" ở trên: đo lại khi 4.1 xong.

## Dữ liệu hệ thống test, phần B (29/11/2026): ghi nhận khi dựng dashboard

Code: `apps/api/src/scripts/test-system-b/{ops,charts,activity}.ts`.
- **Nhóm theo cột Người dùng ra mã người, không ra tên** (`packages/metrics/src/build.ts labelGroups` chỉ đổi mã lựa chọn thành tên, cột Người dùng giữ id): biểu đồ "theo người" hiện uuid. Seed tránh bằng một cột chữ "Nhân viên"/"Họ tên" đi kèm. Đề xuất sửa tận gốc: tra tên người trong `labelGroups`/`shape` (Opus quyết, chạm engine chung).
- Biểu đồ chỉ đọc bảng cùng datahub với dashboard (`context.ts`: bảng ở datahub khác báo "Không tìm thấy bảng"); ghim ở Tổng quan chỉ nhận dashboard của chính mình (`home.prefs.set`). Nên mỗi người có datahub "Việc của tôi" kèm dashboard để có gì ghim; Manager ghim dashboard của mình.
- Trung bình hiện đủ 10 chữ số thập phân ở thẻ KPI và đồng hồ (`4,0555555556`): seed dùng trung vị cho các thẻ này.

### Sửa ba lỗi lộ ra khi dựng dữ liệu test (29/11/2026)

- **Nhóm theo cột Người dùng ra tên:** `labelGroups`/`shape` (`packages/metrics/src/build.ts`) nhận thêm `names` (id → tên); `idGroupValues` liệt kê id của nhóm kiểu `uuid` (Người dùng, Người tạo, Người sửa); `rowsOf` và `runBoxplot` (`metrics/engine.ts`) tra tên ở bảng `users` rồi truyền vào (một câu SQL mỗi lần chạy, chỉ với id có trong dòng người xem đọc được). Id không phải người (mã dòng) giữ nguyên làm nhãn. Test: `packages/metrics/test/build.test.ts`, `apps/api/test/metrics-advanced.test.ts`.
- **Làm tròn số hiển thị ở web, engine giữ số thật:** `formatValue` (`apps/web/src/lib/dashboard/format.ts`): số và ngày tối đa 2 chữ số thập phân, phần trăm tối đa 1, tiền không lẻ (như cũ), compact dưới một triệu tối đa 2. Chạy cho thẻ KPI, đồng hồ, bảng, tooltip, nhãn điểm cuối đường (CR1/CR2 hiện 98,7% và 6,1%). Test: `apps/web/test/dashboard-lib.test.ts`.
- Seed phần B: nhóm theo cột người thật (Người điền, Người phụ trách, Người thực hiện) thay cột chữ "Họ tên"/"Nhân viên"; thẻ điểm trung bình dùng `avg` thay trung vị. **Chưa chạy lại seed** (chạy lại làm mất dashboard Deals của ha.tang đã chỉnh tay ở 12H-37); dữ liệu hiện có vẫn dùng cột chữ và trung vị, vẫn đúng. Lần dựng lại sau sẽ dùng bản mới.

## Kiểu khớp kỳ `match` (V1-L2, 13/12/2026)

- `time.match: "in_period" | "to_end"` (mặc định `in_period`) ở `TimeSpecSchema` (`packages/metrics/src/schema.ts`), áp ở `packages/metrics/src/build.ts` `prepare`: mọi kiểu `range` (preset, period, between, last_n_months) và `compare`. `to_end` bỏ cận dưới của bộ lọc (`diagnostics.range.from = null`), chỉ giữ `ngày <= cuối kỳ`. Không có `range` thì `match` không đổi gì. Chỉ số phái sinh và sparkline của thẻ KPI truyền `match` theo (`engine.ts runFormula`, `chart-run.ts`). Khoảng ngày của bộ lọc chung dashboard (`soft_range`) thay `range` nhưng giữ `match` của chỉ số.
- **Nhóm theo thời gian khi `to_end`:** các ngày trước đầu kỳ dồn vào nhóm đầu (ngày được kẹp bằng `GREATEST(ngày, đầu kỳ)` trước khi chia nhóm). Khi so kỳ trước (`compare`), kẹp theo đầu của kỳ trước rồi mới dịch cho thẳng hàng. Lý do: tổng các nhóm bằng đúng số của "đến cuối kỳ", không mất dòng nào.
- Web: ô cấu hình biểu đồ (`chart-config.tsx`) có "Kiểu khớp kỳ": "Trong kỳ" / "Đến cuối kỳ" (hiện khi đã chọn khoảng thời gian).
- Test: `apps/api/test/metrics-engine.test.ts` (mục `to_end`: quý này, quý trước, between, period, không range, nhóm theo tháng, so kỳ trước).

## Tín hiệu tải lại cho người xem qua chia sẻ (14/12/2026)
- Nguyên nhân: `metrics.data.changed` chỉ gửi tới `datahubAudience` (chủ và người có chia sẻ datahub). Người được chia sẻ RIÊNG một dashboard (`mt_dashboard_shares`, không có chia sẻ datahub) và Guest có quyền dashboard không nằm trong danh sách nên không nhận tín hiệu, dashboard không tự tải lại.
- Sửa ở gốc: `dashboardAudience` (`metrics/invalidate.ts`) = `datahubAudience` + người nhận chia sẻ dashboard của datahub + Guest có quyền `dashboard` kênh web từ chủ datahub khi có dashboard `guest_visible`. Tín hiệu vẫn chỉ mang mã datahub (đã nằm trong dashboard họ mở), không mang giá trị; kênh SSE vẫn lọc theo `audience` nên không lộ gì thêm. Test: `metrics-share-3c2.test.ts` cuối file.

## Loại biểu đồ Ma trận Eisenhower (18/12/2026)
- Công thức ô: q1 quan trọng và gấp, q2 chỉ quan trọng, q3 chỉ gấp, q4 còn lại. Điều kiện trống tính là "không đạt" (bọc `coalesce(..., false)`) nên bốn ô luôn cộng đúng bằng số dòng còn lại sau lọc. "Gấp theo ngày" = ngày <= hôm nay (giờ VN) + N, gồm quá hạn, N từ 0 đến 365. "Thiếu dữ liệu" = cột điều kiện trống (không tính toán tử is_empty/is_not_empty).
- Quyền: số tính theo quyền chủ (hoặc người xem khi `as_viewer`); danh sách dòng luôn theo quyền người xem, kể cả cột tên và cột ngày. Guest, người không có quyền bảng, hoặc cột tên/ngày/điều kiện bị ẩn với người xem: chỉ có số (`list_reason`: guest, no_access, no_column). `viewerChart` không trả trường `eisenhower` cho người xem. Bộ nhớ đệm khoá theo `scopeKey` của từng bảng nên không trả danh sách của người này cho người khác.
- Cột làm tên mặc định: cột chữ đầu tiên trong lược đồ người xem thấy (Workhub: "Tên việc"). Tên đọc bằng `listRows` theo quyền người xem; ngày lấy từ SQL.
- Nguồn Workhub: ô không có "xem các dòng" qua con số (`can_view_rows` false); bấm dòng mở việc (`/workhub?viec=`). Việc riêng tư không bao giờ xuất hiện. Điền sẵn khi chọn nguồn Việc: Ưu tiên = Cao, thời hạn trong 2 ngày, chỉ việc đang mở.
- `chart.rows`/`chart.csv` của một ô: `group` = `["q1".."q4"]`.
- Menu "Thêm biểu đồ" quá dài so với màn hình nên mục cuối không với tới được: `Menu` (dropdown.tsx) giới hạn chiều cao theo chỗ còn lại và cuộn. `detail.tsx`: khi địa chỉ đã là `/datahub/bang/...` thì không nhảy sang bảng đầu (làm mất `?row=` khi mở dòng từ dashboard).
