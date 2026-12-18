# Automation và Google Sheet (Apps Script)

Bản đầu chưa có node Google Sheet. Hai chiều đi qua Apps Script và HTTP:

- **Sheet → SoE Hub:** `onEdit` (hoặc hẹn giờ) trong Apps Script gọi `UrlFetchApp` vào địa chỉ **Webhook vào** của một automation.
- **SoE Hub → Sheet:** bước **HTTP** của automation gọi một **Web App** của Apps Script (`doPost`), script ghi vào Sheet.

Dữ liệu trong ví dụ đều là dữ liệu bịa.

## 1. Sheet bắn vào SoE Hub

1. Trong Automation, tạo automation có trigger **Webhook vào**, dán một JSON mẫu (ví dụ `{"ma": "KH-001", "ten": "Công ty ABC", "so_tien": 1000000}`) để chọn biến ở các bước sau. Phát hành.
2. Khi phát hành, hệ thống hiện **địa chỉ** (`/hooks/<mã>`) và **secret** một lần. Chép lại ngay; mất thì đổi secret (Cài đặt của automation → Đổi secret).
3. Trong Google Sheet: Tiện ích mở rộng → Apps Script, dán mã dưới. Đặt secret vào Thuộc tính tập lệnh (Project Settings → Script properties: `SOE_SECRET`, `SOE_URL`), đừng viết thẳng vào mã.
4. Tạo trigger cài đặt được (không dùng `onEdit` đơn giản vì nó không được gọi mạng): Triggers → Add trigger → `onEditSend` → From spreadsheet → On edit.

```javascript
const COLUMNS = ["ma", "ten", "so_tien"]; // tên cột A, B, C (dòng 1 là tiêu đề)

function onEditSend(e) {
  const sheet = e.range.getSheet();
  const row = e.range.getRow();
  if (row < 2) return; // bỏ dòng tiêu đề
  const values = sheet.getRange(row, 1, 1, COLUMNS.length).getValues()[0];
  if (!values[0]) return; // chưa có mã thì chưa gửi
  const body = {};
  COLUMNS.forEach((name, i) => (body[name] = values[i]));

  const props = PropertiesService.getScriptProperties();
  const response = UrlFetchApp.fetch(props.getProperty("SOE_URL"), {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(body),
    headers: {
      "X-SoE-Secret": props.getProperty("SOE_SECRET"),
      // Cùng một nội dung gửi hai lần (Apps Script thử lại) thì chỉ chạy một lần:
      "Idempotency-Key": "sheet-" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(body))),
    },
    muteHttpExceptions: true,
  });
  if (response.getResponseCode() !== 202) console.error(response.getResponseCode() + " " + response.getContentText());
}
```

- Phản hồi **202** kèm `{"run_id": "..."}`: đã nhận, automation chạy nền. Xem kết quả ở Lượt chạy.
- **401**: sai secret. **404**: sai địa chỉ. **409**: automation đang tạm dừng hoặc chưa phát hành. **429**: quá 60 lần mỗi phút cho một webhook.
- Có thể thay secret bằng **chữ ký** (an toàn hơn vì secret không đi qua đường truyền): `X-SoE-Signature: sha256=<hex>` là HMAC-SHA256 của `<timestamp>.<body>` với khoá là secret, kèm `X-SoE-Timestamp` (giây Unix; lệch quá 5 phút bị từ chối):

```javascript
function signedHeaders(secret, body) {
  const ts = String(Math.floor(Date.now() / 1000));
  const raw = Utilities.computeHmacSha256Signature(ts + "." + body, secret);
  const hex = raw.map((b) => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");
  return { "X-SoE-Timestamp": ts, "X-SoE-Signature": "sha256=" + hex };
}
```

- Chế độ **đồng bộ** (bật ở trigger): webhook đợi tối đa 10 giây rồi trả đúng mã và nội dung do bước **Trả lời webhook** đặt. Quá 10 giây thì trả 202 như thường.

## 2. SoE Hub ghi vào Sheet

1. Trong Apps Script của Sheet: Deploy → New deployment → Web app. Execute as: Me. Who has access: Anyone (địa chỉ `/exec` dài và khó đoán; thêm khoá riêng như dưới để chắc chắn). Chép địa chỉ `/exec`.
2. Trong bước **HTTP** (bước kế), ở ô **Khoá API** chọn **+ Thêm khoá**, kiểu **API key ở header** (tên header `X-Key`, giá trị là khoá riêng bạn đặt). Khoá chỉ nhập một lần, không bao giờ hiện lại.
3. Trong automation, thêm bước **HTTP**: POST tới địa chỉ `/exec`, body JSON có biến (ví dụ `{"ma": "{t1.row.ma}", "trang_thai": "Won"}`), chọn khoá API ở trên.

```javascript
function doPost(e) {
  const props = PropertiesService.getScriptProperties();
  // Apps Script không cho đọc header của người gọi: đặt khoá trong body qua một biến cố định ở bước HTTP,
  // hoặc dùng địa chỉ /exec đủ khó đoán. Ví dụ dưới đọc khoá từ body.
  const data = JSON.parse(e.postData.contents);
  if (data.key !== props.getProperty("SHEET_KEY")) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false })).setMimeType(ContentService.MimeType.JSON);
  }
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Deal");
  const rows = sheet.getDataRange().getValues();
  const idx = rows.findIndex((r) => r[0] === data.ma);
  if (idx >= 1) sheet.getRange(idx + 1, 4).setValue(data.trang_thai); // cột D = trạng thái
  else sheet.appendRow([data.ma, data.ten || "", data.so_tien || "", data.trang_thai || ""]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}
```

- Bước HTTP đọc được kết quả: `{id.status}` (mã), `{id.body.ok}` (JSON trả về). Mã 5xx, 429, 408 là lỗi bước, bật **Thử lại** được; các mã khác là dữ liệu để Điều kiện rẽ nhánh.
- Apps Script trả 302 sang một địa chỉ `googleusercontent.com` rồi mới trả kết quả; bước HTTP tự đi theo (tối đa 3 lần chuyển hướng).
- Địa chỉ nội bộ (localhost, mạng riêng, `169.254.x.x`) bị chặn. Admin có công tắc tắt HTTP ra toàn hệ thống (Cài đặt → Automation).

## 3. Lưu ý

- Mỗi webhook 60 lần mỗi phút. Nhiều dòng sửa cùng lúc thì gom lại trong Apps Script (một lần gửi một mảng, automation dùng bước **Lặp** đi từng phần tử, tối đa 500).
- Secret và khoá API không nằm trong JSON xuất/nhập của automation.
- Node Google Sheet riêng (đọc, thêm, sửa dòng, trigger "dòng mới") làm sau, xem `design/update_v1.2.md`.
