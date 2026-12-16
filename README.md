# SoE Hub

Nơi làm việc chung của team SoE (Base): deal, chỉ số, Datahub, dashboard, form, onboarding, knowledge, AI Hub, giao việc.
Thiết kế nằm trong `design/`, quy ước làm việc trong `CLAUDE.md`, tiến độ trong `progress.md`.

Trạng thái code: **Stage 1 (tài khoản và phân quyền)** đã xong: đăng nhập, org chart, phân quyền, token, nhật ký, chuyển giao dữ liệu. Chưa có chức năng nghiệp vụ (Datahub, Deal... từ Stage 2).

## Cài máy mới từ đầu

Dành cho máy chưa có công cụ lập trình nào, làm bằng tab **Code** của Claude Desktop (Claude Code). Người dùng chỉ cần bảo Claude: *"Clone https://github.com/duongidle/SoE_Hub, nhánh dev, vào thư mục này rồi cài máy theo README mục Cài máy mới từ đầu"*. Claude làm lần lượt, báo lại bước nào lỗi:

1. **Công cụ:**
   - macOS: Git (`xcode-select --install` nếu chưa có), Homebrew (https://brew.sh), rồi `brew install node pnpm postgresql@17 && brew services start postgresql@17`.
   - Windows: `winget install Git.Git OpenJS.NodeJS pnpm.pnpm PostgreSQL.PostgreSQL.17`. Nên dùng Mac nếu có, Windows hay lỗi vặt với Postgres và đường dẫn.
   - Các lệnh cài hỏi mật khẩu máy thì **người dùng tự gõ**, không đưa mật khẩu cho Claude.
2. **Code:** `git clone https://github.com/duongidle/SoE_Hub.git . && git checkout dev`. Làm trên `dev`, không làm trên `main`.
3. **Cài và dựng:** làm đúng mục "Chạy trên máy dev" bên dưới (`pnpm install`, `cp .env.example .env`, sửa URL Postgres theo user máy, `pnpm db:setup`). Máy dev **không cần secret nào**: `.env.example` đủ chạy, `AUTH_SECRET` chỉ bắt buộc ở production.
4. **Trình duyệt cho e2e:** `pnpm --filter @soe/web exec playwright install chromium`.
5. **Kiểm tra:** `pnpm typecheck` và `pnpm exec vitest run apps packages`. Golden test tự bỏ qua khi máy không có thư mục `examples/` (dữ liệu thật, không nằm trong repo); xin Dương nếu cần so số với Excel.
6. **Đẩy code lên:** Dương thêm tài khoản GitHub của người đó làm collaborator, rồi đăng nhập bằng `gh auth login` (`brew install gh`). Chỉ push khi Dương yêu cầu (CLAUDE.md).

Xong thì đọc `progress.md` để làm tiếp.

## Yêu cầu

- Node.js 22 trở lên (đã thử trên Node 24).
- pnpm 12 (`brew install pnpm`).
- PostgreSQL 17 chạy trên máy, có sẵn `pg_trgm` và `unaccent` (`brew install postgresql@17 && brew services start postgresql@17`).
- Docker chỉ cần cho production. Dev không cần.

## Chạy trên máy dev

```bash
pnpm install
cp .env.example .env          # sửa DATABASE_MIGRATE_URL / DATABASE_ADMIN_URL cho khớp user Postgres của máy
pnpm db:setup                 # tạo database soe_hub và chạy migration (chạy lại được nhiều lần)
pnpm dev                      # api :3000, worker, web :5173
```

Trên macOS với Homebrew, user Postgres mặc định là tên user máy, nên các URL có dạng `postgres://<tên-user>@localhost:5432/soe_hub`.
Nếu lệnh `psql` không có trong PATH: `export PATH=/opt/homebrew/opt/postgresql@17/bin:$PATH`.

Đổi lockfile hoặc nâng thư viện (ví dụ `pnpm install` kéo bản mới) thì tắt và chạy lại `pnpm dev`: Vite giữ bản thư viện cũ trong cache của dev server đang chạy.

Chạy riêng từng phần: `pnpm dev:api`, `pnpm dev:worker`, `pnpm dev:web`.

Kiểm tra:

| Địa chỉ | Nội dung |
|---|---|
| http://localhost:5173 | Trang khung (web dev, tự chuyển `/api` và `/health` sang api) |
| http://localhost:3000/health | Tình trạng api, database, worker |
| http://localhost:3000/api/docs | Tài liệu API (OpenAPI 3.1, giao diện Scalar) |
| http://localhost:3000/api/openapi.json | Tệp OpenAPI |

### Tạo Admin đầu tiên

Hệ thống không có thao tác "tạo tài khoản": mỗi người là một dòng trong org chart. Admin đầu tiên được tạo bằng lệnh trên server:

```bash
pnpm cli admin:create --email ten@base.vn --name "Họ tên"
```

Lệnh in ra mã kích hoạt 6 số (hiệu lực 6 giờ). Mở trang **Đăng ký** (`/dang-ky`), nhập email, bấm **Tôi đã có mã**, nhập mã và đặt mật khẩu. Sau đó Admin thêm Manager, Leader, User trong **Org chart**. Người mới vào trang Đăng ký, bấm **Xin mã**; mã hiện trong chuông thông báo của leader trực tiếp, manager và Admin, người dùng xin mã từ họ.

Trên VPS: xem "Khởi tạo bản thật" ở mục Deploy.

### Quên mật khẩu của Admin duy nhất

Khi còn Admin khác, họ cấp mã qua chuông như mọi người. Nếu chỉ có một Admin và quên mật khẩu, chạy trên server:

```bash
pnpm cli auth:reset-code --email ten@base.vn
```

Rồi mở trang **Quên mật khẩu** (`/quen-mat-khau`), bấm **Tôi đã có mã**, nhập mã và mật khẩu mới. Mọi lần chạy lệnh đều được ghi vào nhật ký hệ thống.

### Biến môi trường về đăng nhập

| Biến | Ý nghĩa |
|---|---|
| `AUTH_SECRET` | Khoá bí mật cho CSRF, băm mã và mã hoá mã trong outbox. **Bắt buộc trong production** (ngẫu nhiên, từ 32 ký tự, ví dụ `openssl rand -hex 32`); thiếu thì api và worker không khởi động và báo lỗi rõ. Đổi khoá thì mọi người bị đăng xuất |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Đăng nhập Google (tuỳ chọn, mặc định tắt). Để trống nếu không dùng. Muốn bật: điền ba biến rồi Admin bật "Cho phép đăng nhập Google" trong Cài đặt hệ thống. `GOOGLE_REDIRECT_URI` mặc định là `PUBLIC_URL/api/auth/callback/google` |
| `SESSION_IDLE_DAYS`, `SESSION_ABSOLUTE_DAYS` | Phiên hết hạn sau 7 ngày không dùng, tối đa 30 ngày |

Ví dụ gọi API bằng token cá nhân (tạo ở **Tài khoản > Token cá nhân**, Admin duyệt xong mới dùng được):

```bash
curl -H "Authorization: Bearer soe_pat_..." localhost:3000/api/v1/system/whoami
```

## Lệnh thường dùng

| Lệnh | Việc |
|---|---|
| `pnpm test` | Chạy toàn bộ test unit và tích hợp (cần Postgres; tự tạo database `soe_hub_test`) |
| `pnpm test:e2e` | Test giao diện trên trình duyệt thật (xem mục dưới) |
| `pnpm typecheck` | Kiểm tra kiểu TypeScript mọi package |
| `pnpm lint` | ESLint |
| `pnpm build` | Build web và bundle api/worker/migrate |
| `pnpm db:generate` | Sinh migration từ schema Drizzle (sau khi sửa `packages/db/src/schema`) |
| `pnpm db:migrate` | Chạy migration |
| `pnpm docs:openapi` | Xuất OpenAPI ra `docs/api/openapi.json` (bản bàn giao; test báo nếu file cũ) |

Test dùng user Postgres của máy (cần quyền superuser, mặc định của Homebrew). Đổi bằng biến `TEST_ADMIN_URL`.

### Test giao diện (Playwright)

```bash
pnpm --filter @soe/web exec playwright install chromium   # một lần
pnpm test:e2e
```

Lệnh tạo lại database rỗng `soe_hub_e2e`, chạy migration, bật api (cổng 3100), worker và web (cổng 5273), rồi chạy các luồng của Stage 1 ở hai bề ngang: desktop 1440×900 và điện thoại 390×844. Mỗi luồng kiểm tra không có lỗi console và không có request lỗi (trừ 401/403/423 được chờ trước). Ảnh chụp màn hình nằm ở `apps/web/e2e/screenshots/` (không commit). Chạy một phần: `pnpm test:e2e --project=desktop -g "token"`. Dùng cùng user Postgres như `pnpm test` (đổi bằng `E2E_ADMIN_URL`). Test và e2e dùng vai trò Postgres riêng (`soe_app_test`, `soe_app_e2e`) nên không đụng database dev.

## Datahub (Stage 2A, 2B)

2A có phần lưu trữ và API lõi của Datahub: datahub, bảng, cột có kiểu, dòng (tạo, sửa gộp theo ô, xoá mềm, batch, upsert), lọc, sắp xếp, tìm kiếm, phân trang keyset, view, chia sẻ, giới hạn, thùng rác, lịch sử dòng, view SQL xuất (`dh_views`) và index tự động. Chưa có giao diện (2C), import/export (2D).

**2B: công thức và cột tính toán.** Cột `formula`, `relation`, `lookup`, `rollup`. Engine công thức ở `packages/formula` (TypeScript thuần, chạy cả server lẫn trình duyệt): 106 hàm, tham chiếu `[Cột]`, `[Bảng].[Cột]`, `[Datahub].[Bảng].[Cột]`, lỗi kiểu Excel (`#DIV/0!`, `#N/A`, `#VALUE!`, `#REF!`, `#CYCLE!`, `#PERM!`). Công thức lưu theo mã cột, hiện theo tên hiện tại. Giá trị được tính sẵn và lưu trong database:

- Công thức chỉ đọc cột cùng dòng: API tính ngay trong giao dịch lưu dòng.
- Công thức đọc bảng khác, lookup, rollup: worker tính cả cột (có tiến độ, `calc.status` của cột là `pending` / `running` / `ready`). Tra cứu và tổng hợp có điều kiện bằng (`SUMIFS`, `COUNTIFS`, `XLOOKUP`...) được gom thành một câu SQL cho cả cột. Điều kiện khác (`>=`, ký tự đại diện...) duyệt từng dòng nên chỉ cho bảng nguồn tối đa 20.000 dòng.
- `TODAY()` tính lại 00:05 giờ Việt Nam, `NOW()` mỗi giờ (worker chạy bù khi khởi động lại).
- Tính lại không ghi lịch sử dòng, nhật ký, `version` hay "Ngày sửa".
- Công thức chỉ đọc datahub **cùng chủ**; bảng được người khác chia sẻ không dùng được.
- API: `GET /datahub/formula-functions` (danh mục hàm), `POST /tables/:id/formula/preview` (kiểm tra và xem trước 5 dòng).
- Worker (`apps/api/src/worker.ts`) chạy vòng tính lại; trong test dùng `drainOutbox` (`apps/api/test/dh-helpers.ts`).
- Golden test đọc thẳng `examples/Quản lý Deal SoE (Dương TVD).xlsx` (tự bỏ qua khi thiếu file, không commit dữ liệu từ file):

```bash
npx vitest run apps/api/test/formula-golden.test.ts --reporter=verbose
npx vitest run apps/api/test/datahub-formulas-perf.test.ts --reporter=verbose   # 100.000 x 100.000 dòng
```

- Code: `apps/api/src/modules/datahub/`, schema `packages/db/src/schema/datahub.ts`.
- API: các thao tác `datahub.*` có trong `docs/api/openapi.json` và `/api/docs`; request mẫu ở `docs/api/bruno/datahub/`.
- Quyết định khi code: `design/module2-quyet-dinh-khi-code.md`.
- Test tốc độ 100.000 dòng (nạp dữ liệu, đo trước và sau index tự động, in số `[perf]`):

```bash
npx vitest run apps/api/test/datahub-perf.test.ts --reporter=verbose
```

## Dữ liệu hệ thống test (thay cho "Dữ liệu demo" bên dưới)

DB dev là hệ thống test của team: dữ liệu phải như đang vận hành thật (yêu cầu: `design/du-lieu-he-thong-test.md`). Phần Deal, com, thanh toán, chốt kỳ, snapshot do hai lệnh sau dựng; **sao lưu trước** (`pg_dump` ra `../SoE_hub_backups/`) vì `--reset` xoá mọi dữ liệu nghiệp vụ (giữ tài khoản, cây tổ chức, cấu hình).

```bash
pnpm --filter @soe/api test-system:reset            # xem trước: chỉ đếm cái sẽ xoá (thêm --yes để xoá thật)
pnpm --filter @soe/api test-system:seed --plan-only # sinh kế hoạch deal và in thống kê, không đụng DB
pnpm --filter @soe/api test-system:seed --reset     # làm sạch + 5 tài khoản + cây Deal + ≥5.000 deal 01/2024 → hôm nay + com + chốt kỳ + snapshot (30-40 phút), cuối lệnh đối chiếu độc lập
pnpm --filter @soe/api test-system:seed --verify    # chỉ đối chiếu số hệ thống với kế hoạch (DB đã seed)
pnpm --filter @soe/api test-system:b                # phần B trên DB đã có phần A (khoảng 30 giây): onboarding, form, datahub, Knowledge, AI Hub, thông báo
pnpm --filter @soe/api test-system:all              # dựng lại TOÀN BỘ từ đầu: --reset + phần A + phần B (tổng 30-40 phút), cố định seed nên chạy lại ra đúng bộ dữ liệu cũ
```

**Phần B** (`apps/api/src/scripts/test-system-b/`) chạy sau phần A, mọi thao tác đi qua lệnh của hệ thống; chỉ ngày giờ (ngày tạo dòng, ngày tick, ngày chấm, ngày đăng, giờ thông báo), bộ đếm lượt xem/tải và cờ "lần chạy cuối" của job nhắc hạn được đặt lại bằng SQL. Gồm: (1) **onboarding** đã hoàn thành của Dương Trần, Linh Nguyễn, Phúc Đào (lộ trình 18 tuần, mọi việc đã tick đúng ngày, ba bài kiểm tra có điểm và nhận xét, Q&A, on-job, báo cáo ngày, phiếu chấm mockup, checkpoint đạt, đánh giá cuối Đạt); (2) **Vận hành SoE** (form Báo cáo ngày của team tới hôm nay, Khảo sát, bài kiểm tra kiến thức có bài chờ chấm), **Theo dõi lead**, **Khách hàng trọng điểm**, **Kế hoạch SoE** và dashboard, mỗi người có datahub "Việc của tôi" với dashboard ghim ở Tổng quan; (3) ~20 bài Knowledge và ~20 skill AI Hub đi qua luồng kiểm tra - duyệt (có bài bị trả lại rồi sửa, bài chờ duyệt, skill có phiên bản mới); (4) thông báo 14 ngày (bản tin buổi sáng và nhắc hạn do job thật chạy cho từng ngày, tiền về, bài chờ chấm, duyệt bài), thông báo chung của Manager, nhắc hẹn. Dữ liệu nội dung ngoài repo: `../SoE_hub_seed/knowledge/*.md`, `skills/<tên>/SKILL.md` + `skills/index.json`, `onboarding/{tests,onjob,daily,comments,team}.json`, cộng `../SoE_hub_demo-test.json` (đề Work+) và `examples/Lộ trình onboard Dương.xlsx` (on-job, Q&A thật). Chạy riêng một bước: `test-system:b --only onboarding,ops,library,activity` (các bước không chạy lại được trên DB đã có dữ liệu của chính nó: muốn làm lại thì khôi phục từ bản sao lưu sau phần A rồi chạy `test-system:b`).

Dữ liệu ngoài repo, đọc lúc chạy: `../SoE_hub_seed/people.json` (người, ngày vào làm, năng suất), `policy.json` (tham số com), `vocab.json` (từ vựng tên khách, tên liên hệ, sale; thư mục khác: `TEST_SYSTEM_SEED_DIR`) và file Excel thật trong `examples/` (phân bố, chính sách com). Seed ngẫu nhiên cố định nên chạy lại ra đúng bộ dữ liệu cũ. Mọi số tự tính đi qua lệnh của hệ thống (`datahub.row.batch`, `payment.schedule`, `payment.confirm`, `period.close`) theo thứ tự thời gian từng tháng. Nên chạy lúc worker dev đang chạy (nhanh gấp đôi; script tự chờ worker dựng cây Deal).

## Dữ liệu demo (cũ, `demo:seed`; chỉ còn phần onboarding dùng lại)

Dựng một cây mẫu trên database **dev** (không dùng cho test hay production): 1 Manager, 2 Leader, 2 User. Deal và chính sách com lấy từ file mẫu trên máy `examples/Quản lý Deal SoE (Dương TVD).xlsx` (sheet Raw PODPS, BC-ML Com Policy, BC-SH Com Policy; đường dẫn khác: biến `DEMO_DEALS_FILE`). Script **đọc file lúc chạy**, không chép số hay tên nào vào repo; thiếu file thì báo lỗi và dừng. Tên công ty, tên sale và tên đơn vị trả được thay bằng tên sinh tự động; người SoE trong file ánh xạ sang 5 tài khoản demo theo quy tắc cố định (in bảng ánh xạ ra màn hình). Số tiền, ngày, trạng thái giữ như file. Cột file không có (Nguồn lead, Level BC, Performance BC, BANT) được sinh ổn định theo mã dòng, luôn là tổ hợp có trong chính sách. Tiền về đi qua `payment.schedule` / `payment.confirm`, nên Sổ com do engine sinh (com sale theo chính sách tại Closing date, SoE Leading 15% và Associate 5% của com sale). Người SoE trong file ánh xạ theo tên: mỗi người trong file JSON ngoài repo có thêm `"source_usernames": [...]` (tên đăng nhập của file mẫu); thiếu ánh xạ thì rơi về quy tắc xếp theo số deal. Deal Won có Closing Day cách đây từ 6 tháng trở lên được xác nhận đủ mọi đợt (tiền về theo ngày đến hạn, đợt k = Closing Day + 30k ngày); deal Won gần hơn chỉ xác nhận đợt đầu. Tỉ lệ com PS lấy từ file JSON ngoài repo `SoE_hub_demo-policy.json` (hoặc `DEMO_POLICY_FILE`): `{"ps_pod_rate": 0.xx}` (số trong chính sách `examples/chinh_sach_base_crm_ver_2.0_01062026_.pdf` mục 4.1); thiếu file thì deal PS không có com. Cuối lệnh in bảng đối chiếu doanh thu theo tháng và kiểm 5 deal mẫu. Cần một Admin đã kích hoạt và migration mới nhất (`pnpm db:migrate`). Dựng đầy đủ mất vài chục phút. Cuối lệnh có phần **onboarding demo** (chạy cả khi cây đã có deal): lộ trình cho `us1` (bắt đầu 2026-09-07, có 30 bài on-job và 109 câu Q&A đọc từ `examples/Lộ trình onboard Dương.xlsx`, biến `DEMO_ONBOARD_FILE`) và `us2` (2026-11-16, không có bài nộp), cùng form bài test từ file JSON ngoài repo `SoE_hub_demo-test.json` (biến `DEMO_TEST_FILE`; chưa có trường `k` thì đáp án là tạm và không nộp bài làm).

```bash
pnpm --filter @soe/api demo:seed            # tạo phần còn thiếu; chạy lại khi cây đã có deal thì không làm gì
pnpm --filter @soe/api demo:seed --reset    # xoá dữ liệu Deal và chính sách com của cây demo rồi dựng lại từ file
pnpm --filter @soe/api demo:seed --reset-onboarding   # chỉ xoá và dựng lại phần onboarding (lộ trình, form bài test, bài nộp của dữ liệu seed), không đụng Deal
pnpm --filter @soe/api demo:seed --check    # không ghi gì: in bảng đối chiếu doanh thu theo tháng và kiểm Sổ com 5 deal mẫu
```

File chính sách PS ngoài repo (`SoE_hub_demo-policy.json`) có hai trường: `ps_pod_rate` (quỹ PS POD) và `ps_soe_share` (phần của SoE trong quỹ PS, giả định demo vì PM thoả thuận theo deal). Deal PS demo có một người Leading với % com = `ps_soe_share`, không Associate; có `Trần chia PS = 1`.

Mặc định script dùng 5 người giả (`demo-seed.*@base.vn`). Muốn dùng tên và email thật thì đặt file JSON **ngoài repo** (không commit), đường dẫn mặc định là `SoE_hub_demo-people.json` cạnh thư mục repo, hoặc biến `DEMO_PEOPLE_FILE`: `{"people":[{"key":"mgr","name":"…","email":"…","role":"manager"},{"key":"ld1","role":"leader","manager":"mgr",…},{"key":"us1","role":"user","leader":"ld1",…}]}` (đủ 1 Manager, 2 Leader, 2 User, theo thứ tự đó). Mật khẩu sinh ngẫu nhiên lúc tạo tài khoản và được **thêm** vào file ngoài repo `SoE_hub_tai-khoan-dev.txt` (hoặc biến `DEMO_ACCOUNTS_FILE`). Cây: Leader đầu có hai User dưới, Leader thứ hai không có User. Mọi deal do Manager tạo; người SoE trong file thành Leading, SoE Associate thành Associate.

## Cấu trúc

```
apps/api        Fastify: registry, REST, OpenAPI, SSE, file; src/worker.ts là tiến trình worker
apps/web        React + Vite + TanStack Router/Query + Tailwind; e2e/ là test Playwright
packages/shared Mã lỗi, actor, cú pháp bộ lọc (Zod), dùng chung server và trình duyệt
packages/db     Schema Drizzle, migration, helper (audit, lịch sử dòng, outbox, khoá kỳ, lọc, keyset...)
packages/formula Engine công thức (parser, 106 hàm, điều kiện kiểu Excel); packages/metrics chỗ trống, làm ở Stage 3
docs/api/bruno  Bộ request Bruno (mở thư mục này bằng Bruno, chọn môi trường dev)
design/         Thiết kế từng module
```

Thêm một thao tác mới: khai báo bằng `defineCommand` / `defineQuery` (xem `apps/api/src/modules/system/`), thêm vào `apps/api/src/modules/index.ts`.
REST, OpenAPI và (sau này) MCP đều sinh từ registry. Nhớ thêm request vào `docs/api/bruno/` và chạy `pnpm docs:openapi`; test `openapi.test.ts` sẽ báo nếu thiếu.

## Deploy (một VPS, hai bản: thật và test)

Một VPS chạy hai bản cạnh nhau (thiết kế: `design/ha-tang.md` mục 7). Dùng chung `postgres` (không mở ra ngoài) và `caddy` (TLS tự động, cổng 80/443); mỗi bản có database, role DB, secret, bucket, `PUBLIC_URL`, image, `migrate`, `api`, `worker` riêng.

| | Bản test | Bản thật |
|---|---|---|
| Nhánh | `dev` | `main` |
| Tên miền | `test.hub.<domain>` (`TEST_SITE_ADDRESS`) | `hub.<domain>` (`SITE_ADDRESS`) |
| Image | `soe-hub:dev` | `soe-hub:main` |
| Database / role | `soe_hub_test` / `soe_app_test` | `soe_hub` / `soe_app` |
| `APP_ENV` | `test`: chặn HTTP ra của automation, ghi Google (lịch, Drive), Web Push; web hiện dải "BẢN TEST" | `prod` |
| Lệnh | `scripts/deploy.sh test` | `scripts/deploy.sh prod` |

Quy trình: code lên `dev` → `scripts/deploy.sh test` → thử → gộp `main` → `scripts/deploy.sh prod`.

### Chuẩn bị VPS (một lần)

1. Ubuntu 24.04, 8 GB RAM khuyến nghị (4 GB tối thiểu). SSH bằng key. Tường lửa chỉ mở 22, 80, 443 (`ufw allow OpenSSH && ufw allow 80,443/tcp && ufw enable`).
2. Cài Docker Engine kèm plugin compose (`docker compose version` chạy được) và `git`, `curl`.
3. **DNS:** hai bản ghi A cùng trỏ về IP của VPS: `hub.<domain>` và `test.hub.<domain>`. Chờ DNS lan xong rồi mới deploy lần đầu (Caddy xin chứng chỉ khi có yêu cầu đầu tiên).
4. **Google Cloud** (cùng một OAuth client): thêm vào "Authorized redirect URIs" của **cả hai** tên miền:
   - `https://hub.<domain>/api/auth/callback/google` và `https://hub.<domain>/api/google/link/callback`
   - `https://test.hub.<domain>/api/auth/callback/google` và `https://test.hub.<domain>/api/google/link/callback`
5. **Hai bucket S3** (R2) riêng cho hai bản, một cặp khoá truy cập có quyền trên cả hai bucket.
6. Lấy mã nguồn một lần để có script, rồi tạo thư mục triển khai và file bí mật:

```bash
sudo mkdir -p /opt/soe-hub && sudo chown $USER /opt/soe-hub
git clone https://github.com/duongidle/SoE_Hub.git /opt/soe-hub/repo
cp /opt/soe-hub/repo/.env.example /opt/soe-hub/.env && chmod 600 /opt/soe-hub/.env
# Mở /opt/soe-hub/.env, điền mục "Hai bản trên VPS" (sinh secret: openssl rand -hex 32). Hai AUTH_SECRET phải khác nhau.
```

`.env` không bao giờ vào git; giữ thêm một bản trong trình quản lý mật khẩu. Script nằm trong clone `repo`: khi `scripts/deploy.sh` đổi thì `git -C /opt/soe-hub/repo pull` trước khi chạy. Nơi triển khai khác `/opt/soe-hub`: đặt `DEPLOY_ROOT`. Script lấy địa chỉ repo từ `origin` của chính nó (hoặc `REPO_URL`).

### Deploy hằng ngày

```bash
/opt/soe-hub/repo/scripts/deploy.sh test     # nhánh dev vào /opt/soe-hub/src/dev
/opt/soe-hub/repo/scripts/deploy.sh prod     # nhánh main vào /opt/soe-hub/src/main
```

`deploy.sh test` không tự thay `docker-compose.yml`/`Caddyfile` dùng chung: nếu bản của `dev` khác bản đang dùng thì script in diff và dừng; chỉ `deploy.sh test --infra` mới chép (áp cho cả bản thật), còn `prod` luôn chép từ `main`.

Script (`set -euo pipefail`, in từng bước): kiểm `.env` của bản đó → lấy nhánh vào thư mục riêng → build image (giữ bản cũ là `:<tag>-prev` để quay lại bằng tay) → bật `postgres` + `caddy` → tạo database nếu chưa có → **với `prod`: `pg_dump` ra `/opt/soe-hub/backups/soe_hub-<ngày giờ>.dump` trước khi migrate, lỗi thì dừng** → migrate → khởi động lại `api` + `worker` của bản đó → gọi `/health`. Không đụng bản kia. Migration chỉ đi tới (không có lệnh lùi): lỗi sau migrate thì khôi phục từ file `.dump` (`design/ha-tang.md` mục 3). Migration đổi dữ liệu thì kiểm riêng trên bản thật, vì dữ liệu thật khác dữ liệu test.

Xem log: `docker compose -p soe-hub --project-directory /opt/soe-hub logs -f api-test` (hoặc `api-prod`, `worker-*`, `caddy`).

### Khởi tạo bản thật

Bản thật bắt đầu trống. Sau lần `deploy.sh prod` đầu tiên:

```bash
docker compose -p soe-hub --project-directory /opt/soe-hub exec api-prod node dist/cli.js admin:create --email ten@base.vn --name "Họ tên"
```

Rồi vào `/dang-ky` nhập mã kích hoạt và nhập org chart thật (xem "Tạo Admin đầu tiên"). Backup hằng đêm (`design/ha-tang.md` mục 3) bắt buộc cho bản thật.

### Chép DB dev lên bản test

Chạy khi bản test chưa có dữ liệu cần giữ (lệnh **ghi đè** `soe_hub_test`). Bản dump giữ nguyên quyền của role `soe_app`; lệnh `sed` đổi tên role sang `soe_app_test` giống cách `migrate` làm với migration. `pg_dump` trên máy dev phải cùng bản chính hoặc cũ hơn Postgres 17 của VPS.

```bash
# 1. Trên máy dev
pg_dump -Fc --no-owner "postgres://localhost:5432/soe_hub" -f soe_hub_dev.dump
scp soe_hub_dev.dump vps:/opt/soe-hub/

# 2. Trên VPS (đã deploy test ít nhất một lần, để có image và .env)
cd /opt/soe-hub
DC="docker compose -p soe-hub --project-directory /opt/soe-hub"
$DC stop api-test worker-test
$DC exec -T postgres psql -U postgres -c "DROP DATABASE IF EXISTS soe_hub_test" -c "CREATE DATABASE soe_hub_test"
$DC exec -T postgres psql -U postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname = 'soe_app_test'" | grep -q 1 \
  || $DC exec -T postgres psql -U postgres -c "CREATE ROLE soe_app_test LOGIN"
pg_restore --no-owner -f - soe_hub_dev.dump | sed -E 's/\bsoe_app\b/soe_app_test/g' \
  | $DC exec -T postgres psql -U postgres -d soe_hub_test -v ON_ERROR_STOP=1 -q
# 3. Migration (chỉ làm phần chưa có và đặt mật khẩu cho role), rồi bật lại
/opt/soe-hub/repo/scripts/deploy.sh test
```

`pg_restore` cần có trên VPS (`apt install postgresql-client-17`), hoặc chạy `$DC exec -T postgres pg_restore` với file đặt vào container. Tài khoản dev đăng nhập được ở bản test như ở máy dev. Tệp trên máy dev chứa dữ liệu dev: xoá file `.dump` sau khi xong, không commit.

Tài liệu hạ tầng đầy đủ (backup, Google, bảo mật): `design/ha-tang.md`. Compose và script **chưa chạy thử trên VPS thật** (máy dev không có Docker).
