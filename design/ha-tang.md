# Thiết kế hạ tầng

> Trạng thái: **Đã chốt** · 18/11/2026 · Kiến trúc ứng dụng: xem [module0-nen-tang.md](module0-nen-tang.md).

## 1. Checklist cần chuẩn bị

| # | Hạng mục | Yêu cầu tối thiểu | Khuyến nghị | Ghi chú |
|---|---|---|---|---|
| 1 | VPS | 2 vCPU · 4 GB RAM · 60 GB SSD · Ubuntu 24.04 LTS · IPv4 public | 4 vCPU · 8 GB RAM · 80–100 GB SSD | Đặt ở Việt Nam hoặc Singapore để tải nhanh. Cho phép SSH bằng key. Giá tham khảo 200–500k VND/tháng, kiểm lại lúc mua |
| 2 | Domain | Một tên miền hoặc subdomain trỏ về VPS (bản ghi A) | Subdomain riêng, ví dụ `hub.<domain>` | Bắt buộc: HTTPS, OAuth Google, connector Claude đều cần domain |
| 3 | Lưu file | Bucket S3-compatible | Cloudflare R2 | Gói miễn phí đủ giai đoạn đầu. Hoặc chạy MinIO ngay trên VPS (khi đó backup file phải đẩy ra ngoài) |
| 4 | Lưu backup | Một nơi lưu **khác máy với VPS** | Cloudflare R2 (bucket riêng) hoặc Backblaze B2 | Backup nằm trên chính VPS thì mất VPS là mất hết |
| 5 | Google Cloud project | Một project, loại OAuth **External** | — | Dùng cho đăng nhập Google (phụ). Hướng dẫn ở mục 4 |
| 6 | Theo dõi uptime | Dịch vụ ping `/health` mỗi 1–5 phút | UptimeRobot hoặc Better Stack (gói miễn phí) | Báo khi hệ thống chết |
| 7 | Theo dõi lỗi | Không bắt buộc ngay | Sentry (gói miễn phí) hoặc GlitchTip tự host | Gom lỗi runtime |
| 8 | Email gửi đi | **Không cần** | — | Quên mật khẩu đi qua thông báo trong ứng dụng. Chỉ thêm nếu sau này cần thông báo qua email |

## 2. Sơ đồ triển khai

```
                        ┌─ hub.<domain> ──────► api-prod (Node: REST, MCP, web tĩnh, form công khai) ─┐
Internet ─► Caddy ──────┤                       worker-prod (Node)  ─── DB soe_hub, role soe_app ──────┤
(443, TLS tự động,      │                                                                            ├─► PostgreSQL 17
 một Caddyfile,         └─ test.hub.<domain> ─► api-test  (APP_ENV=test)                             │   (một server, hai
 hai site)                                      worker-test ─── DB soe_hub_test, role soe_app_test ──┘   database, không mở ra ngoài)
                                                   │
                                                   └──► S3 (R2 / MinIO): bucket riêng mỗi bản
Backup hằng đêm (bản thật) ──► bucket backup (khác máy)
```

Tất cả chạy bằng Docker Compose trên một VPS (hai bản dùng chung `postgres` và `caddy`, xem mục 7). Chỉ mở cổng 80, 443 và SSH. Triển khai bằng `scripts/deploy.sh test|prod`; cách làm ở README mục "Deploy".

## 3. Backup và khôi phục

| Thứ | Cách | Tần suất | Giữ |
|---|---|---|---|
| Database | `pg_dump` nén + mã hoá, đẩy lên bucket backup | Hằng đêm | 30 bản ngày + 12 bản tháng |
| File | Đồng bộ bucket file sang bucket backup (nếu dùng MinIO trên VPS) | Hằng đêm | Theo bucket |
| Cấu hình | File `.env` lưu ở nơi an toàn ngoài VPS (password manager) | Khi đổi | — |

Sau khi triển khai V1.2-K1 (ảnh bìa Knowledge): production chạy `apps/api/src/scripts/backfill-article-covers.sql` một lần (`psql "$DATABASE_URL" -f ...`, idempotent).

Mỗi quý thử khôi phục một lần lên máy dev. Backup chưa từng khôi phục thử thì chưa coi là có backup.

## 4. Đăng nhập Google (External)

1. Vào Google Cloud Console bằng một tài khoản Google, tạo project (ví dụ `soe-hub`).
2. Mục **OAuth consent screen**: chọn **External**; điền tên app, email hỗ trợ, domain của hệ thống; chỉ chọn quyền `openid`, `email`, `profile`.
3. Chuyển trạng thái sang **In production**. Với ba quyền cơ bản này, thường không phải qua thẩm định của Google.
4. Mục **Credentials** → tạo **OAuth client ID** loại *Web application*. Redirect URI: `https://<domain>/api/auth/callback/google`.
5. Đưa `Client ID` và `Client secret` vào `.env` của server.

Server chỉ chấp nhận email đã có tài khoản trong SoE Hub, nên một người lạ có tài khoản Google cũng không vào được.

### 4b. Nối Google Calendar và Drive từng người (Module 10, ứng dụng Internal)

Mỗi người tự nối trong Cài đặt cá nhân; tách khỏi đăng nhập Google (người đăng nhập bằng email + mật khẩu vẫn nối được). Dùng **cùng OAuth client** với mục 4 nhưng một redirect riêng.

1. Google Cloud project tạo bằng tài khoản quản trị Google Workspace của công ty. Mục **OAuth consent screen**: loại **Internal** (chỉ tài khoản Workspace của công ty nối được, **không cần Google thẩm định**).
2. Bật hai API: **Google Calendar API** và **Google Drive API**. Thêm **Google Picker API** nếu dùng hộp chọn file.
3. Quyền (scope) hệ thống xin theo lựa chọn của từng người: `openid`, `email`; Calendar đọc và ghi sự kiện `https://www.googleapis.com/auth/calendar.events` (từ 12/12/2026, thay `calendar.readonly`: người đã nối bằng quyền cũ phải nối lại một lần để ghi việc vào lịch; đọc lịch vẫn chạy với quyền cũ); Drive `https://www.googleapis.com/auth/drive.file` (hộp chọn file, chỉ file người đó chọn) và `https://www.googleapis.com/auth/drive.metadata.readonly` (đổi link dán thành tên file). Menu Lịch (Module 10 mục 8.3, khi code) thêm `https://www.googleapis.com/auth/directory.readonly` (tìm người trong danh bạ, cần bật People API và chia sẻ danh bạ ở Admin Workspace) , `https://www.googleapis.com/auth/calendar.events.freebusy` (bận/rảnh) và `https://www.googleapis.com/auth/calendar.calendarlist.readonly` (danh sách lịch và màu; `calendar.events` không đủ, `calendarList.list` trả 403, đo với Google thật 18/12; quyền hẹp nhất cho việc này, thay `calendar.readonly` rộng hơn). Với ứng dụng Internal, các quyền này không phải qua thẩm định.
4. **OAuth client ID** (Web application, dùng lại client của mục 4) thêm **Authorized redirect URI**:
   - Dev (localhost): `http://localhost:3000/api/google/link/callback` (và `http://localhost:5173/api/google/link/callback` nếu mở web qua cổng Vite). Thêm cả **Authorized JavaScript origins** `http://localhost:3000`, `http://localhost:5173` cho Google Picker.
   - Thật: `https://<domain>/api/google/link/callback`.
5. **API key** (Credentials → API key), giới hạn theo HTTP referrer của domain, chỉ cho Google Picker API. **Project number** là số đứng đầu Client ID (trước dấu `-`).
6. `.env` của server (xem `.env.example`): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (có sẵn), `GOOGLE_LINK_REDIRECT_URI` (bỏ trống thì là `PUBLIC_URL` + `/api/google/link/callback`), `GOOGLE_API_KEY`, `GOOGLE_APP_ID` (số dự án). Thiếu API key hoặc app id thì chỉ ẩn nút "Chọn từ Google Drive", phần còn lại vẫn chạy. Chưa có client id/secret thì mọi lệnh Google trả "Chưa cấu hình Google" và web ẩn nút nối.
7. Refresh token lưu **mã hoá** (AES-GCM, khoá từ `AUTH_SECRET`): đổi `AUTH_SECRET` thì mọi người phải nối lại. Ngắt kết nối xoá token và bộ đệm lịch.

## 5. Kết nối AI

- Không cần đăng ký gì với Anthropic hay OpenAI.
- Endpoint `/mcp` phải truy cập được từ internet, vì connector của Claude Desktop/claude.ai gọi từ server của Anthropic.
- Nếu muốn siết: tường lửa chỉ cho dải IP của Anthropic vào `/mcp`. Nhưng khi đó Claude Code và Codex (gọi từ máy user) cũng bị chặn, nên mặc định **không** bật.

## 6. Bảo mật máy chủ

- SSH chỉ bằng key, tắt đăng nhập root bằng mật khẩu.
- Tường lửa (ufw) chỉ mở 22, 80, 443.
- Bật cập nhật bảo mật tự động của Ubuntu.
- Postgres chỉ nghe trong mạng nội bộ Docker.
- Secret chỉ nằm trong `.env` trên server và trong password manager, không nằm trong git.

## 7. Hai bản: thật và test (Dương chốt 16/12/2026)

- **Hai subdomain, chung một VPS:** `hub.<domain>` (bản thật, nhánh `main`) và `test.hub.<domain>` (bản test, nhánh `dev`). Phân biệt bằng địa chỉ, không tự chuyển theo tài khoản (một email có thể có ở cả hai; trang đăng nhập bản thật không tra DB test). VPS khuyến nghị 8 GB.
- **Dùng chung:** Caddy (một cổng 443, hai site), một Postgres. **Riêng từng bản:** database và role DB, `AUTH_SECRET`, `STORAGE_SIGNING_SECRET`, bucket hoặc tiền tố file, `PUBLIC_URL`, redirect URI Google (thêm cả hai vào Google Cloud), image (`soe-hub:main`, `soe-hub:dev`), cặp api + worker.
- **DB:** bản test bắt đầu từ bản sao DB dev hiện tại (`pg_dump` từ máy Dương); bản thật bắt đầu trống, `admin:create` rồi nhập org chart thật. Backup hằng đêm (mục 3) bắt buộc cho bản thật; bản test không bắt buộc.
- **`APP_ENV=test`:** bản test không tác động ra ngoài: chặn HTTP ra của automation, ghi lịch/Drive lên Google, Web Push (thông báo trong ứng dụng vẫn chạy). Mỗi chỗ chặn báo rõ "bị chặn ở bản test", không im lặng. Đọc từ Google (đăng nhập, xem lịch) vẫn cho. Web hiện dải "BẢN TEST" ở mọi trang. Đã làm ở V1.2-D1: `apps/api/src/core/outbound.ts`, `docker-compose.yml`, `Caddyfile`, `scripts/deploy.sh`; chi tiết chỗ tự quyết ở `module0-nen-tang.md` mục "Quyết định khi code" (V1.2-D1).
- **Quy trình deploy:** code lên `dev` → deploy bản test → thử → gộp `main` → deploy bản thật. Migration chạy trên DB test trước nên đó là lần tập dượt, nhưng dữ liệu thật khác dữ liệu test: migration đổi dữ liệu thì vẫn kiểm riêng trên bản thật (backup ngay trước khi deploy bản thật).
