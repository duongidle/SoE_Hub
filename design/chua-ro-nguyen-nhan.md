# Lỗi chưa rõ nguyên nhân

Tạo 28/11/2026 theo ý Dương. Ghi những lỗi đã thấy nhưng **chưa tái hiện được, chưa biết nguyên nhân**. Đã **gác lại**: không giao agent tìm tiếp, không chặn bước con hay stage (ngoại lệ của `design/kiem-thu.md` mục 3). Chỉ mở lại khi lỗi lặp lại thường xuyên hơn, có log mới chỉ ra nguyên nhân, hoặc Dương yêu cầu.

Mỗi mục ghi: tên test hoặc chỗ lỗi, lệnh, tần suất, đã thử gì, hướng nghi ngờ. Thấy lại thì thêm ngày và mã commit vào mục đó, không tạo mục mới.

## 1. `deal-defaults` hết giờ trong cả bộ vitest

- Test: `apps/api/test/deal-defaults.test.ts` "fills the months after the last one..."
- Lệnh: `DH_EQUIV_EDITS=2500 pnpm test` (cả bộ).
- Thấy: 28/11/2026 ở 12G-1, hết 20 s một lần (lượt cả bộ đầu; lượt sau pass). Tần suất khoảng 1/2 lượt cả bộ.
- Đã thử: chạy riêng 3 lần (1,3–1,5 s); chạy cùng 52 file đứng trước nó; 12G-2 chạy riêng 5 lần và cùng `apps/api/test/deal*` + `datahub-f*` 2 lần: đều pass.
- Nghi: `drainOutbox` / `addIndexMonths` phải chờ khi nhiều file cùng chạy và chung DB.

## 2. `stage1` "Leader đăng ký: mã hiện ở chuông" (e2e desktop)

- Lệnh: `pnpm test:e2e e2e/stage1.spec.ts --project=desktop` (lỗi lộ ra khi chạy cùng cụm `stage1*`).
- Thấy: 28/11/2026 ở 12G-2, 1 lần trong 4 lượt: `/notifications` trả 401 lúc đang ở `/dang-nhap`. Chạy lại cả file thì pass.
- Liên quan: lỗi cùng chỗ đăng ký/đăng xuất đã sửa một lần ở 12A-4 (401 khi đăng xuất, `module12-quyet-dinh-khi-code.md` mục 12A-4).
- Nghi: chuông còn một cuộc gọi đang bay lúc phiên hết.

## 3. `stage1` phone "cài đặt hệ thống"

- Lệnh: `pnpm test:e2e e2e/stage1.spec.ts --project=phone`.
- Thấy: hết giờ 1 lần. Lỗi chỉ ở điện thoại, không phải trang điền form nên ưu tiên thấp (`kiem-thu.md` mục 4).

## 4. `metrics-perf` chậm khi máy bận

- Test: join 100k dòng, từng chạy 1246 ms khi máy bận; chạy riêng thì pass.
- Nghi: máy bận làm chậm, không phải hồi quy engine. Chưa đo lại.

## 5. `stage2c1` test dán vùng Excel (e2e desktop)

- Lệnh: `pnpm test:e2e e2e/stage2c1.spec.ts --project=desktop`.
- Thấy: 28/11/2026 ở 12H-13 (mã 6d2438c), fail 1 lần; chạy lại 3 lần đều pass.
- Đã thử: chạy lại cả file 3 lần. Chưa tái hiện.
- Nghi: dán phụ thuộc clipboard/focus của canvas lúc lưới vừa đổi bề rộng cột số thứ tự (48 → 72px).

## e2e stage2c1:261 đọc ô % ra giá trị cũ (04/12/2026, 12H-47B)

- Hiện tượng: gõ "30" vào ô Tỉ lệ chốt rồi đọc ngay ra "12,5%" (giá trị cũ). Chỉ đỏ khi chạy chung nhiều spec; chạy riêng ở bản sau sửa 29/30 pass.
- Đã sửa một nguyên nhân có thật: `applyTheme` bắn vẽ lại lưới cả khi chủ đề không đổi (mở trang), có thể đóng ô đang sửa (commit e752e97: chỉ báo khi chữ ký token đổi).
- Chưa kết luận: trước 47B (1959f50) 15/15 pass, mẫu nhỏ. Trong lúc đo có agent khác chạy e2e cùng cổng 5273/3100 (chạy chồng), `stage9` cũng đỏ rải rác → nghi tải/chạy chồng.
- Opus gác 04/12: kiểm lại ở lần kiểm thử cuối stage kế tiếp khi không có agent nào chạy song song; còn đỏ thì chạy lặp đúng test, giữ output lượt đỏ.

- **12/12/2026, nhánh `automation`:** "Unhandled error: Không tìm thấy form" thấy một lần khi chạy gộp khoảng 50 file vitest (automation, form, notify, onboarding…). Chạy lặp 4 lượt (57 file, 19 file ×3) không thấy lại. Nghi: promise không được await trong test form/onboarding bị từ chối sau khi dữ liệu đổi.
- **13/12/2026, nhánh `automation`, vitest cả bộ (`89b0daf`):** `datahub-claim-next`, `deal-period-import`, `deal-period-rounding` hết 20 s, `metrics-perf` 3155 ms > 1000 ms, `metrics-share-3c2` nhật ký chia sẻ `[true,true,true,false]`. Chạy riêng đều pass; nhánh không chạm các module này. Xem lại ở kiểm thử đóng v1.

- **14/12/2026, Workhub (V1-U13):** ô Khách/Link họp của việc "Họp khởi động" (dev) lưu trùng chuỗi ("Anh TuấnAnh Tuấn", "meet.google.com/abcmeet.google.com/abc"; lần sửa web 13:37 trong `ws_task_history`). Server lưu nguyên giá trị nhận, `InlineText` chỉ render một chuỗi; chưa tái hiện, nghi gõ/dán hai lần hoặc bộ gõ tiếng Việt. Một dòng, đã sửa tay dữ liệu dev. Thấy lại thì ghi cách tái hiện.

- **18/12/2026, Game (14J-B, `e2e/game.spec.ts` ca (b)):** ba người chơi bấm đáp án cách nhau vài chục ms, host chỉ đếm 2 câu trả lời và không tự công bố; phải đợi hết giờ. Chạy lại cả file pass. Chưa tái hiện lần hai. Nghi: `game.answer.submit` (`answers.ts` quanh dòng 77-84) INSERT rồi đếm trong cùng giao dịch, chưa khoá phòng trước khi đếm: ba lệnh gần như cùng lúc mỗi lệnh chỉ thấy câu trả lời đã commit của mình và những cái trước đó, không lệnh nào thấy đủ 3. Không do 14J-B (không đổi file này). Thấy lại thì khoá phòng (hoặc đếm sau commit) trước khi đếm.
