import { randomBytes, randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { apiTokens, users } from "@soe/db";
import type { Actor } from "@soe/shared";
import { createContainer, type Container } from "../bootstrap";

/**
 * Demo data of R17 (Knowledge and AI Hub as in the mockup v1.1) for the DEV database. Invented text and figures; nothing comes from examples/.
 *   pnpm --filter @soe/api demo:r17
 * Run it after `pnpm db:migrate`; it can be run again (what exists, found by its title or name, is left alone). Everything goes through the
 * registry commands, so live copies, search and notifications behave as in real use. People: the admin (admin@base.vn if it exists), the first
 * Manager (approves) and up to four other active people (authors, readers, downloaders), taken from the dev database (run `demo:seed` first).
 * Contents: ~19 Knowledge articles (the new blocks on six of them, some "Cho sale"), the reading path "Lộ trình cho sale mới" (5 stages, 16 articles,
 * 7 read by the admin), 7 skills (icon, sample prompts, example, sources, stop conditions, version notes, 4 versions of one), the "Team chọn" flag on
 * two, three skill sets, downloads by several people, and one article draft and one skill draft saved by an AI connection (so the editors show the AI band).
 */
const PATH_NAME = "Lộ trình cho sale mới";
const actorOf = (userId: string, o: Partial<Actor> = {}): Actor => ({ userId, via: "api", connectionId: null, automationId: null, sessionId: null, scopes: [], ip: null, userAgent: null, ...o });
const as = (c: Container, a: Actor) => async (name: string, input: Record<string, unknown> = {}): Promise<any> => // eslint-disable-line @typescript-eslint/no-explicit-any
  (await c.executor.execute(name, input, { actor: a, requestId: randomUUID() })).result;
type Call = ReturnType<typeof as>;

// ---- Knowledge ------------------------------------------------------------------------------------
type Cat = "base_app" | "business" | "changelog";
interface Art { title: string; summary: string; cat: Cat; type: "guide" | "use_case"; tags: string[]; sale?: boolean; lead: string; blocks?: Record<string, unknown>; body?: string }
const A: Art[] = [
  { title: "Base Inc là ai và bán những gì", summary: "Tổng quan công ty, các nhóm sản phẩm và cách chúng gắn với nhau.", cat: "business", type: "guide", tags: ["base", "tong-quan"], lead: "Base Inc làm phần mềm quản trị doanh nghiệp, chia thành các nhóm ứng dụng bán theo gói." },
  { title: "Khách hàng mục tiêu của Base", summary: "Khách nào hợp với Base, khách nào nên nhường cho đối thủ.", cat: "business", type: "guide", tags: ["khach-hang"], lead: "Khách hợp nhất là doanh nghiệp 50 đến 500 người đang quản lý bằng Excel và chat." },
  { title: "Các thuật ngữ sale cần biết", summary: "Deal, forecast, đợt thanh toán, kỳ chốt: nghĩa và cách dùng trong SoE.", cat: "business", type: "guide", tags: ["thuat-ngu", "deal"], lead: "Nắm các từ này trước thì đọc báo cáo và nói chuyện với đồng nghiệp sẽ nhanh hơn." },
  { title: "Base Work+ gồm những ứng dụng nào", summary: "Danh sách ứng dụng trong gói Work+ và việc mỗi ứng dụng làm.", cat: "base_app", type: "guide", tags: ["base-work", "goi"], lead: "Work+ gom các ứng dụng giao việc, quy trình, báo cáo và nhân sự vào một gói." },
  { title: "Cài đặt phân quyền xem báo cáo trên Base Report", summary: "Ai xem được gì, cách gán theo phòng ban và các lỗi hay gặp.", cat: "base_app", type: "guide", tags: ["base-report", "phan-quyen"], sale: true, lead: "Phân quyền báo cáo gán theo phòng ban hoặc theo từng người.",
    blocks: { key_facts: [{ value: "3 cấp", label: "Quyền xem báo cáo", sub: "Xem, chia sẻ, chỉnh sửa" }, { value: "1 lần", label: "Gán theo phòng ban", sub: "Người mới vào tự có quyền" }], faq: [{ q: "Gán quyền cho cả phòng được không?", a: "Được. Chọn phòng ban ở bước gán quyền, mọi người trong phòng, kể cả người vào sau, đều có quyền." }, { q: "Vì sao người dùng thấy báo cáo trống?", a: "Thường do người đó chưa có quyền xem dữ liệu gốc. Cấp quyền ở ứng dụng nguồn rồi tải lại." }], ai_prompt: "Cách gán quyền xem báo cáo cho phòng Kinh doanh?" } },
  { title: "Nhập dữ liệu nhân sự hàng loạt vào Base HRM", summary: "Mẫu Excel, các lỗi hay gặp khi nhập và cách sửa nhanh.", cat: "base_app", type: "guide", tags: ["base-hrm", "nhap-lieu"], sale: true, lead: "Nhập bằng file Excel mẫu giúp đưa vài trăm nhân sự vào hệ thống trong một buổi.",
    blocks: { key_facts: [{ value: "500", label: "Dòng tối đa mỗi lần nhập", sub: "Chia file nếu nhiều hơn" }], faq: [{ q: "Nhập lỗi một dòng thì sao?", a: "Hệ thống bỏ dòng lỗi và báo lý do. Sửa dòng đó rồi nhập lại, các dòng đúng không bị nhập hai lần." }], ai_prompt: "Mẫu Excel nhập nhân sự cần những cột nào?" } },
  { title: "Thiết lập quy trình duyệt chỉ nhiều cấp trên Base Request", summary: "Dựng quy trình duyệt qua nhiều cấp, đặt điều kiện rẽ nhánh theo số tiền.", cat: "base_app", type: "guide", tags: ["base-request", "quy-trinh"], lead: "Quy trình nhiều cấp dựng bằng kéo thả, mỗi cấp có người duyệt và hạn xử lý.",
    blocks: { key_facts: [{ value: "5 cấp", label: "Số cấp duyệt tối đa", sub: "Mỗi cấp một hạn xử lý" }, { value: "2 ngày", label: "Hạn mặc định mỗi cấp", sub: "Quá hạn thì nhắc người duyệt" }], examples: [{ title: "Duyệt chi theo số tiền", intro: "Đề nghị chi 30 triệu đồng của phòng Kinh doanh.", lines: [{ label: "Dưới 10 triệu", value: "Trưởng phòng duyệt" }, { label: "Từ 10 đến 50 triệu", value: "Thêm Giám đốc khối" }], result: { label: "Đề nghị 30 triệu đi qua", value: "2 cấp" } }], faq: [{ q: "Đổi người duyệt khi đang chạy được không?", a: "Được, Admin thay người duyệt ở từng đề nghị đang chờ." }], ai_prompt: "Dựng quy trình duyệt chi theo số tiền như thế nào?" } },
  { title: "Cách tính com cho deal gia hạn và upsell từ kỳ tháng 1", summary: "Quy tắc mới tách com gia hạn khỏi com bán mới. Bài có 3 ví dụ tính từng bước và bảng tra nhanh cho từng loại deal.", cat: "business", type: "guide", tags: ["com", "gia-han", "chot-ky"], sale: true, lead: "Từ kỳ chốt tháng 1/2027, com của deal gia hạn được tính riêng với com bán mới. Người giữ khách được ghi nhận rõ hơn, và phần upsell không bị tính hai lần.",
    body: "Từ kỳ chốt tháng 1/2027, com của deal gia hạn được tính riêng với com bán mới. Người giữ khách được ghi nhận rõ hơn, và phần upsell không bị tính hai lần.\n\n## Áp dụng từ khi nào\n\nMọi deal có **ngày ký từ 01/01/2027**. Deal ký trước ngày này vẫn tính theo chính sách cũ, kể cả khi tiền về sau đó.",
    blocks: { key_facts: [{ value: "8%", label: "Bán mới", sub: "trên tiền về đợt 1" }, { value: "3%", label: "Gia hạn đúng hạn", sub: "trên giá trị gia hạn" }, { value: "6%", label: "Upsell khi gia hạn", sub: "trên phần tăng thêm" }], facts_note: "Gia hạn trễ quá 30 ngày thì tính như bán mới, vì khách đã ngừng dùng một thời gian.",
      examples: [{ title: "Gia hạn đúng hạn", intro: "Khách gia hạn gói 60 user, ký trước ngày hết hạn 5 ngày.", lines: [{ label: "Giá trị gia hạn", value: "120.000.000 ₫" }, { label: "Tỉ lệ gia hạn", value: "× 3%" }], result: { label: "Com nhận được", value: "3.600.000 ₫" } },
        { title: "Gia hạn kèm upsell", intro: "Khách gia hạn 60 user và mua thêm 20 user trong cùng hợp đồng.", lines: [{ label: "Phần gia hạn 120.000.000 ₫ × 3%", value: "3.600.000 ₫" }, { label: "Phần tăng thêm 40.000.000 ₫ × 6%", value: "2.400.000 ₫" }], result: { label: "Com nhận được", value: "6.000.000 ₫" } },
        { title: "Gia hạn trễ 45 ngày", intro: "Khách gia hạn sau khi hết hạn 45 ngày, giá trị 120.000.000 ₫.", lines: [{ label: "Tính như bán mới, 120.000.000 ₫ × 8%", value: "9.600.000 ₫" }], result: { label: "Com nhận được", value: "9.600.000 ₫" } }],
      faq: [{ q: "Khách trả tiền gia hạn làm hai đợt thì sao?", a: "Com chia theo từng đợt tiền về, cùng tỉ lệ 3%. Đợt nào về thì ghi nhận vào kỳ đó." }, { q: "Deal do người khác bàn giao thì com tính cho ai?", a: "Cho người đang giữ khách tại thời điểm ký hợp đồng gia hạn." }, { q: "Upsell giữa kỳ, không gắn với gia hạn thì sao?", a: "Tính như bán mới trên phần tăng thêm, 8% trên tiền về đợt 1." }], ai_prompt: "Gia hạn 80 user, mua thêm 20 user thì com của tôi bao nhiêu?" } },
  { title: "Báo giá theo gói và chiết khấu gia hạn nhiều năm", summary: "Cách chọn gói, tính giá theo số user và áp chiết khấu gia hạn 2 đến 3 năm.", cat: "business", type: "guide", tags: ["bang-gia", "chiet-khau"], sale: true, lead: "Báo giá luôn đi từ gói, sau đó mới tới số user và thời hạn.",
    blocks: { key_facts: [{ value: "10%", label: "Chiết khấu gia hạn 2 năm", sub: "trên giá trị hợp đồng" }, { value: "15%", label: "Chiết khấu gia hạn 3 năm", sub: "cần quản lý duyệt" }], faq: [{ q: "Chiết khấu vượt 15% có được không?", a: "Không tự báo được. Gửi quản lý duyệt trước khi báo cho khách." }], ai_prompt: "Báo giá Work+ 60 user, 2 năm, giảm 10%?" } },
  { title: "Bảng giá Base 2027 và cách báo giá theo gói", summary: "Bảng giá các gói năm 2027 và các bước báo giá đúng.", cat: "business", type: "guide", tags: ["bang-gia-2027", "bao-gia"], sale: true, lead: "Bảng giá 2027 giữ cấu trúc gói như 2026, đổi giá theo số user.",
    blocks: { key_facts: [{ value: "2027", label: "Bảng giá áp dụng", sub: "từ 01/01/2027" }], faq: [{ q: "Khách đã báo giá 2026 thì sao?", a: "Báo giá còn hiệu lực đến hết hạn ghi trên báo giá, sau đó áp dụng bảng giá mới." }], ai_prompt: "Tính giá gói Work+ cho 40 user, 1 năm?" } },
  { title: "Chính sách chiết khấu 2027", summary: "Mức chiết khấu cho từng loại khách, thẩm quyền duyệt và điều kiện áp dụng.", cat: "business", type: "guide", tags: ["chiet-khau", "bang-gia-2027"], sale: true, lead: "Chiết khấu phụ thuộc loại khách và thời hạn hợp đồng.",
    blocks: { key_facts: [{ value: "15%", label: "Mức tối đa không cần duyệt thêm", sub: "trên giá niêm yết" }], faq: [{ q: "Ai duyệt chiết khấu trên 15%?", a: "Quản lý trực tiếp, sau đó Giám đốc khối nếu trên 25%." }], ai_prompt: "Khách 100 user xin giảm 20% thì làm sao?" } },
  { title: "Các câu hỏi khách hay hỏi về bảo mật dữ liệu", summary: "Trả lời nhanh các câu về nơi lưu dữ liệu, sao lưu và quyền truy cập.", cat: "business", type: "guide", tags: ["bao-mat"], sale: true, lead: "Khách doanh nghiệp thường hỏi bảo mật trước khi hỏi giá." },
  { title: "Hợp đồng mẫu và phụ lục gia hạn", summary: "Các điều khoản chính của hợp đồng mẫu và khi nào dùng phụ lục.", cat: "business", type: "guide", tags: ["hop-dong", "phu-luc"], sale: true, lead: "Hợp đồng mẫu dùng cho khách mới, phụ lục dùng cho gia hạn và mua thêm.",
    blocks: { faq: [{ q: "Khách sửa điều khoản thanh toán thì sao?", a: "Gửi pháp chế xem trước khi trả lời. Không hứa miệng." }], ai_prompt: "Hợp đồng gia hạn khác hợp đồng mới ở đâu?" } },
  { title: "Kịch bản demo Base Work+ 30 phút", summary: "Trình tự 30 phút demo: mở đầu, ba luồng chính và chốt bước tiếp theo.", cat: "business", type: "guide", tags: ["demo"], sale: true, lead: "Demo 30 phút chỉ nên có ba luồng chính." },
  { title: "Chuẩn bị buổi demo đầu tiên", summary: "Danh sách việc cần làm trước, trong và sau buổi demo.", cat: "business", type: "guide", tags: ["demo", "checklist"], lead: "Chuẩn bị tốt giúp buổi demo đầu tiên ít sự cố." },
  { title: "Use case: chuỗi bán lẻ 40 cửa hàng dùng Base Checkin", summary: "Chuỗi bán lẻ 40 cửa hàng chấm công và chia ca bằng Base Checkin.", cat: "business", type: "use_case", tags: ["use-case", "base-checkin"], sale: true, lead: "Chuỗi bán lẻ trước đây chấm công bằng sổ giấy ở từng cửa hàng." },
  { title: "Công ty logistics 300 nhân sự chuyển từ Excel sang Base Workflow", summary: "Bài toán, cách triển khai trong 6 tuần và kết quả sau 3 tháng.", cat: "business", type: "use_case", tags: ["use-case", "base-workflow"], lead: "Công ty logistics quản lý quy trình bằng Excel và email." },
  { title: "Base Goal 2.4: check-in OKR ngay trong Workhub", summary: "Bản 2.4 cho phép check-in OKR ngay trong Workhub, không cần mở Base Goal.", cat: "changelog", type: "guide", tags: ["base-goal", "okr"], lead: "Check-in OKR gói gọn trong một bước ngay trên Workhub." },
  { title: "Base Inside có gì mới trong tháng 12", summary: "Bảng tin theo phòng ban, ghim thông báo và thống kê lượt đọc.", cat: "changelog", type: "guide", tags: ["base-inside"], lead: "Bản tháng 12 thêm bảng tin theo phòng ban." },
];
const GEN = (a: Art) => `${a.body ?? `${a.lead}\n\n## Nội dung chính\n\nBài này giải thích "${a.title}" theo cách ngắn gọn để người mới đọc xong có thể làm ngay. Các bước và ví dụ dưới đây là dữ liệu minh hoạ.\n\n## Các bước thực hiện\n\n1. Xác định đúng khách hàng và loại deal trước khi bắt đầu.\n2. Làm theo quy trình của team, ghi lại các quyết định quan trọng trong deal.\n3. Báo quản lý khi gặp trường hợp ngoài quy tắc.\n\n## Lưu ý\n\nNếu quy tắc thay đổi, bài này sẽ được cập nhật. Hỏi quản lý khi chưa chắc.`}`;
const T = (i: number) => A[i]!.title;
/** The 5 stages of the path (16 articles). The first 7 are what a person has read after the second stage. */
const STAGES: { name: string; titles: string[] }[] = [
  { name: "Base là gì, bán cho ai", titles: [T(0), T(1), T(2)] },
  { name: "Bộ ứng dụng Base Work+", titles: [T(3), T(4), T(5), T(6)] },
  { name: "Quy trình bán hàng tại SoE", titles: [T(7), T(8), T(9)] },
  { name: "Báo giá, hợp đồng, com", titles: [T(10), T(11), T(12), T(13)] },
  { name: "Demo đầu tiên", titles: [T(14), T(15)] },
];

// ---- AI Hub ------------------------------------------------------------------------------------
const ICONS = ["sparkles", "handshake", "calculator", "file-spreadsheet", "presentation", "mail", "pen-tool", "bar-chart", "file-text", "message-square", "search", "code"];
interface Skill { name: string; display: string; icon: string; desc: string; group: string; clients: string[]; tags: string[]; version: string; note: string; prompts: string[]; says: string; steps: string[]; result: string; sources: string[]; stops: string[]; writes: boolean; pick?: boolean; author: number; versions?: string[] }
const S: Skill[] = [
  { name: "bao-gia-base", display: "Soạn báo giá Base", icon: "handshake", desc: "Từ số user và gói cần mua, tạo báo giá đúng bảng giá 2027, có chiết khấu theo chính sách. Dùng khi sale cần báo giá cho khách.", group: "sales", clients: ["claude_code", "claude_desktop", "claude_ai"], tags: ["bao-gia", "bang-gia-2027"], version: "1.4.0", note: "Dùng bảng giá 2027\nThêm gói Base Work+", prompts: ["Làm báo giá Base Work+ cho Lam Sơn, 60 user, 2 năm", "Khách muốn thêm 15 user, tính lại báo giá giúp tôi", "So sánh gói Work+ và Work cho công ty 40 người"], says: "Làm báo giá Base Work+ cho Lam Sơn, 60 user, giảm 10% vì gia hạn 2 năm", steps: ["Đọc bảng giá 2027", "Kiểm tra chiết khấu 10% trong mức được phép", "Xuất file theo mẫu của team"], result: "Báo giá công ty Lam Sơn. Base Work+ 60 user × 24 tháng: 172.800.000 đ. Chiết khấu gia hạn 2 năm (10%): -17.280.000 đ. Tổng trước VAT: 155.520.000 đ.", sources: [T(9), T(10)], stops: ["Chiết khấu vượt 15%, vì cần quản lý duyệt", "Thiếu số user, gói hoặc thời hạn", "Khách hỏi gói chưa có trong bảng giá 2027"], writes: false, pick: true, author: 0, versions: ["1.0.0", "1.1.0", "1.2.0", "1.4.0"] },
  { name: "tom-tat-cuoc-goi", display: "Tóm tắt cuộc gọi khách", icon: "mail", desc: "Biến ghi chú hoặc bản ghi cuộc gọi thành tóm tắt, việc tiếp theo và email cảm ơn. Dùng khi sale vừa gọi xong cho khách.", group: "sales", clients: ["claude_desktop", "claude_ai"], tags: ["cuoc-goi", "email"], version: "2.0.1", note: "Sửa lỗi email bị lặp chữ ký", prompts: ["Tóm tắt cuộc gọi với anh Nam hôm nay", "Soạn email cảm ơn sau cuộc gọi, kèm việc tiếp theo"], says: "Tóm tắt cuộc gọi này và soạn email cảm ơn: khách quan tâm gói Work+, hẹn demo thứ Năm", steps: ["Đọc ghi chú cuộc gọi", "Rút ra việc tiếp theo và hạn", "Soạn email cảm ơn"], result: "Tóm tắt: khách quan tâm Work+, cần demo thứ Năm. Việc tiếp theo: gửi lịch demo trước 17h hôm nay.", sources: [T(2)], stops: ["Trước khi gửi email cho khách"], writes: true, pick: true, author: 1 },
  { name: "bao-cao-tuan", display: "Báo cáo tuần từ Datahub", icon: "bar-chart", desc: "Đọc bảng Deals và Tiền về, viết báo cáo tuần theo mẫu của team, kèm biểu đồ. Dùng khi cần báo cáo tuần cho quản lý.", group: "data", clients: ["claude_code", "claude_desktop"], tags: ["bao-cao", "datahub"], version: "1.1.0", note: "Thêm biểu đồ tiền về theo tuần", prompts: ["Viết báo cáo tuần này từ Datahub", "So sánh tiền về tuần này với tuần trước"], says: "Viết báo cáo tuần này cho team Sales", steps: ["Đọc bảng Deals và Tiền về", "Tổng hợp theo người và theo gói", "Xuất báo cáo kèm biểu đồ"], result: "Báo cáo tuần 50: 12 deal mới, tiền về 1,2 tỷ đồng, tăng 8% so với tuần trước.", sources: [T(2)], stops: ["Dữ liệu tuần chưa đủ để kết luận"], writes: false, author: 2 },
  { name: "slide-demo-nganh", display: "Slide demo theo ngành", icon: "presentation", desc: "Dựng bộ slide demo 10 trang theo ngành của khách, đúng nhận diện Base. Dùng khi chuẩn bị demo cho khách ở một ngành cụ thể.", group: "docs", clients: ["claude_ai", "claude_desktop"], tags: ["demo", "slide"], version: "0.9.2", note: "Thêm mẫu ngành giáo dục", prompts: ["Dựng slide demo cho khách ngành bán lẻ", "Slide demo ngành giáo dục, 10 trang"], says: "Dựng slide demo cho chuỗi bán lẻ 40 cửa hàng", steps: ["Chọn mẫu ngành bán lẻ", "Điền use case của khách", "Xuất 10 trang"], result: "Bộ 10 slide: vấn đề, giải pháp, use case, bảng giá, bước tiếp theo.", sources: [T(13), T(14)], stops: ["Khách thuộc ngành chưa có mẫu"], writes: false, author: 3 },
  { name: "lam-sach-lead", display: "Làm sạch file lead", icon: "file-spreadsheet", desc: "Gộp trùng, chuẩn hoá số điện thoại và tên công ty trước khi nhập Datahub. Dùng khi có file lead mới cần nhập.", group: "data", clients: ["claude_code"], tags: ["lead", "datahub"], version: "1.0.3", note: "Chuẩn hoá số điện thoại đầu 84", prompts: ["Làm sạch file lead này trước khi nhập"], says: "Làm sạch file lead tháng 12", steps: ["Đọc file lead", "Gộp trùng theo số điện thoại", "Chuẩn hoá tên công ty"], result: "Còn 480 lead sau khi gộp 52 dòng trùng.", sources: [], stops: ["Trước khi ghi vào Datahub"], writes: true, author: 2 },
  { name: "viet-bai-knowledge", display: "Viết bài Knowledge", icon: "pen-tool", desc: "Soạn bài hướng dẫn theo chuẩn Knowledge và gửi vào hàng chờ duyệt qua Kết nối AI. Dùng khi cần viết bài hướng dẫn mới.", group: "docs", clients: ["claude_code", "claude_desktop", "claude_ai"], tags: ["knowledge"], version: "1.2.0", note: "Thêm khối Nắm nhanh và Câu hỏi thường gặp", prompts: ["Soạn bài hướng dẫn từ nội dung cuộc họp này", "Viết bài Knowledge về cách nhập nhân sự hàng loạt"], says: "Soạn bài hướng dẫn nhập nhân sự hàng loạt vào Base HRM", steps: ["Đọc nội dung gốc", "Chia thành các bước", "Gửi vào hàng chờ duyệt"], result: "Bài nháp đã gửi vào hàng chờ duyệt của Knowledge.", sources: [T(4), T(5)], stops: ["Trước khi gửi bài vào hàng chờ duyệt"], writes: true, author: 1 },
  { name: "tinh-com", display: "Tính com deal", icon: "calculator", desc: "Tính com cho deal gia hạn, upsell và bán mới theo quy tắc từ kỳ tháng 1. Dùng khi cần tra com của một deal.", group: "sales", clients: ["claude_desktop", "claude_ai"], tags: ["com"], version: "1.0.0", note: "Bản đầu tiên", prompts: ["Gia hạn 80 user, mua thêm 20 user thì com bao nhiêu?"], says: "Gia hạn 60 user giá trị 120 triệu thì com bao nhiêu?", steps: ["Xác định loại deal", "Áp tỉ lệ theo quy tắc", "Trả kết quả từng bước"], result: "Com nhận được: 3.600.000 đ (120.000.000 đ × 3%).", sources: [T(7)], stops: ["Deal ký trước 01/01/2027"], writes: false, author: 0 },
];
const skillFiles = (s: Skill) => [
  { path: "SKILL.md", content: `---\nname: ${s.name}\ndescription: ${s.desc}\n---\n# ${s.display}\n\nLàm theo các bước trong [hướng dẫn](references/huong-dan.md). Ví dụ ở \`examples/vi-du.md\`.\n` },
  { path: "references/huong-dan.md", content: `Hướng dẫn của ${s.display}. Nội dung minh hoạ: đọc dữ liệu đầu vào, kiểm tra quy tắc, trả kết quả.\n` },
  { path: "examples/vi-du.md", content: `${s.result}\n` },
];
const SETS = [
  { name: "Sale mới, tuần đầu", description: "Báo giá, tóm tắt cuộc gọi, email theo dõi", tone: "accent", icons: ["handshake", "mail", "file-text"], skills: ["bao-gia-base", "tom-tat-cuoc-goi", "tinh-com"], position: 1 },
  { name: "Làm báo cáo", description: "Báo cáo tuần, làm sạch dữ liệu, biểu đồ", tone: "ok", icons: ["bar-chart", "file-text", "sparkles"], skills: ["bao-cao-tuan", "lam-sach-lead"], position: 2 },
  { name: "Soạn tài liệu khách", description: "Slide demo, hợp đồng, bài Knowledge", tone: "warn", icons: ["presentation", "pen-tool", "file-text"], skills: ["slide-demo-nganh", "viet-bai-knowledge", "bao-gia-base"], position: 3 },
];

async function main() {
  const c = createContainer({}, "demo-r17");
  const db = c.db.db;
  try {
    const active = await db.select({ id: users.id, email: users.email, roles: users.roles, name: users.fullName }).from(users).where(and(eq(users.status, "active"), eq(users.kind, "person")));
    const admin = active.find((u) => u.email === "admin@base.vn") ?? active.find((u) => u.roles.includes("admin"));
    const mgrU = active.find((u) => u.roles.includes("manager"));
    const people = active.filter((u) => !u.roles.includes("admin") && !u.roles.includes("guest") && u.id !== mgrU?.id).slice(0, 4);
    if (!admin || !mgrU || people.length < 2) throw new Error("Cần Admin, một Manager và ít nhất hai người khác đang hoạt động trong DB dev (chạy pnpm --filter @soe/api demo:seed trước).");
    const authors = [mgrU, ...people];
    const adminCall = as(c, actorOf(admin.id));
    const mgr = as(c, actorOf(mgrU.id));
    const callOf = new Map<string, Call>(authors.map((u) => [u.id, as(c, actorOf(u.id))]));
    const asAuthor = (i: number): Call => callOf.get(authors[i % authors.length]!.id)!;
    const say = (m: string) => console.log(m);

    /** Save, send, and approve when the author is not a reviewer. Returns the post id. */
    async function post(call: Call, saveOp: string, submitOp: string, input: Record<string, unknown>): Promise<string> {
      const saved = await call(saveOp, input);
      const sent = await call(submitOp, { id: saved.post_id });
      if (sent.status === "pending") await mgr("review.decide", { post_id: saved.post_id, decision: "approve" });
      return saved.post_id as string;
    }
    const liveByTitle = async (kind: string, title: string): Promise<string | null> => {
      const r = await db.execute(sql`SELECT id FROM posts WHERE /*scope:system*/ kind = ${kind} AND live_title = ${title} AND status = 'published' AND archived_at IS NULL AND deleted_at IS NULL LIMIT 1`);
      return (r.rows[0] as { id: string } | undefined)?.id ?? null;
    };
    const doc = (a: Art) => ({ title: a.title, summary: a.summary, body: GEN(a), category: a.cat, type: a.type, tags: a.tags, for_sale: !!a.sale, ...(a.blocks ?? {}) });

    // 1. articles ------------------------------------------------------------------------------------
    const artId = new Map<string, string>();
    let made = 0, filled = 0;
    for (const [i, a] of A.entries()) {
      const have = await liveByTitle("article", a.title);
      if (have) {
        artId.set(a.title, have);
        const cur = await adminCall("knowledge.article.get", { id: have });
        const hasBlocks = (cur.content?.key_facts?.length ?? 0) + (cur.content?.faq?.length ?? 0) > 0;
        // Older seeds put "Ví dụ tính từng bước" / "Câu hỏi thường gặp" headings in the body; the reading page draws those blocks itself, so the body is saved again without them.
        const stale = JSON.stringify(cur.content?.body ?? "").includes("Ví dụ tính từng bước");
        if ((a.blocks && !hasBlocks) || stale) { await post(callOf.get(cur.author?.id) ?? asAuthor(i), "knowledge.article.save", "knowledge.article.submit", { id: have, ...(stale ? { body: GEN(a) } : {}), ...(a.blocks && !hasBlocks ? (a.blocks as object) : {}) }); filled++; }
        continue;
      }
      artId.set(a.title, await post(asAuthor(i), "knowledge.article.save", "knowledge.article.submit", doc(a)));
      made++;
    }
    say(`Bài Knowledge: tạo ${made}, điền khối cho ${filled} bài có sẵn.`);

    // 2. reading path and read marks -------------------------------------------------------------------
    const paths = (await adminCall("knowledge.path.list")).items as { id: string; name: string }[];
    const stages = STAGES.map((s) => ({ name: s.name, article_ids: s.titles.map((t) => artId.get(t)!) }));
    if (!paths.some((p) => p.name === PATH_NAME)) {
      await adminCall("knowledge.path.save", { name: PATH_NAME, description: "16 bài, đọc theo thứ tự trong 2 tuần đầu.", audience: { kind: "all" }, stages, position: 0 });
      say(`Lộ trình "${PATH_NAME}": đã tạo (${stages.length} chặng).`);
    } else say(`Lộ trình "${PATH_NAME}": đã có.`);
    const order = stages.flatMap((s) => s.article_ids);
    const reads: [Call, number][] = [[adminCall, 7], [asAuthor(1), 3], [asAuthor(2), 10], [asAuthor(3), 16]];
    for (const [call, n] of reads) for (const id of order.slice(0, n)) await call("knowledge.article.mark_read", { id });
    say(`Đã đọc: admin 7/16, ba người demo ${reads.slice(1).map((r) => r[1]).join(", ")}/16.`);

    // 3. skills -------------------------------------------------------------------------------------------
    const skillId = new Map<string, string>();
    let sMade = 0;
    for (const s of S) {
      const have = await liveByTitle("skill", s.name);
      if (have) { skillId.set(s.name, have); continue; }
      const call = asAuthor(s.author);
      const common = { group: s.group, clients: s.clients, tags: s.tags, display_name: s.display, icon: s.icon, sample_prompts: s.prompts,
        example: { user_says: s.says, steps: s.steps.map((t) => ({ text: t })), result_file: "examples/vi-du.md" }, knowledge_sources: s.sources.map((t) => artId.get(t)!),
        stop_conditions: s.stops, side_effects: s.writes ? "writes" : "none" };
      let id = "";
      const versions = s.versions ?? [s.version];
      for (const [k, v] of versions.entries()) {
        const input = k === 0 ? { files: skillFiles(s), version: v, change_note: k === versions.length - 1 ? s.note : "Cập nhật nội dung", ...common } : { id, version: v, change_note: v === s.version ? s.note : "Cập nhật nội dung" };
        id = await post(call, "skill.package.save", "skill.package.submit", input);
      }
      skillId.set(s.name, id);
      sMade++;
    }
    say(`Skill: tạo ${sMade}, đã có ${S.length - sMade}.`);
    for (const s of S) if (s.pick) await adminCall("skill.package.team_pick", { id: skillId.get(s.name)!, pick: true });
    say(`Team chọn: ${S.filter((s) => s.pick).map((s) => s.name).join(", ")}.`);

    // 4. sets -----------------------------------------------------------------------------------------------
    const have = new Set(((await adminCall("skill.set.list", { manage: true })).items as { name: string }[]).map((x) => x.name));
    for (const set of SETS) {
      if (have.has(set.name)) continue;
      await adminCall("skill.set.save", { name: set.name, description: set.description, tone: set.tone, icons: set.icons.filter((x) => ICONS.includes(x)), skill_ids: set.skills.map((n) => skillId.get(n)!), position: set.position });
    }
    say(`Bộ skill: ${SETS.length} (${SETS.map((x) => x.name).join(", ")}).`);

    // 5. downloads by several people (one per person per skill; the count is raised once) ------------------
    const downloaded = async (skill: string, userId: string) => ((await db.execute(sql`SELECT 1 FROM skill_downloads WHERE /*scope:system*/ post_id = ${skillId.get(skill)!}::uuid AND user_id = ${userId}::uuid`)).rows.length > 0);
    let dl = 0;
    for (const [i, s] of S.entries()) {
      for (const [j, u] of authors.entries()) {
        if ((i + j) % 3 === 2 || u.id === authors[s.author % authors.length]!.id) continue;
        if (await downloaded(s.name, u.id)) continue;
        await callOf.get(u.id)!("skill.package.download", { id: skillId.get(s.name)! });
        dl++;
      }
    }
    say(`Lượt tải mới: ${dl}.`);

    // 6. AI drafts (saved through a connection, so the editors show the AI band) ----------------------------
    const tokName = "Claude Desktop (demo R17)";
    let [tok] = await db.select({ id: apiTokens.id }).from(apiTokens).where(and(eq(apiTokens.userId, people[0]!.id), eq(apiTokens.name, tokName))).limit(1);
    if (!tok) {
      const raw = `soe_pat_${randomBytes(24).toString("hex")}`;
      [tok] = await db.insert(apiTokens).values({ userId: people[0]!.id, kind: "personal", name: tokName, tokenPrefix: raw.slice(0, 12), tokenHash: createHash("sha256").update(raw).digest("hex"), scopes: [], menus: { knowledge: "write", aihub: "write" }, status: "active", expiresAt: new Date(Date.now() + 365 * 86400_000) }).returning({ id: apiTokens.id });
    }
    const ai = as(c, actorOf(people[0]!.id, { via: "mcp", connectionId: tok!.id, connectionKind: "personal", connectionName: tokName }));
    const mine = async (kind: "article" | "skill", title: string) => ((await db.execute(sql`SELECT p.id FROM posts p JOIN post_versions v ON v.post_id = p.id WHERE /*scope:system*/ p.kind = ${kind} AND p.author_id = ${people[0]!.id}::uuid AND v.title = ${title} LIMIT 1`)).rows.length > 0);
    const draftArt = "Xuất báo cáo công nợ khách hàng trên Base Accounting";
    if (!(await mine("article", draftArt))) {
      await ai("knowledge.article.save", { title: draftArt, summary: "Các bước xuất báo cáo công nợ theo khách hàng và theo kỳ.", body: "Báo cáo công nợ cho biết khách nào còn nợ, nợ bao nhiêu và quá hạn bao lâu.\n\n## Các bước\n\n1. Mở Base Accounting, chọn Báo cáo, Công nợ phải thu.\n2. Chọn kỳ báo cáo và nhóm khách hàng.\n3. Bấm Xuất Excel để lưu file.\n\n## Lưu ý\n\nSố liệu lấy đến cuối ngày hôm trước.", category: "base_app", type: "guide", tags: ["base-accounting", "cong-no"], key_facts: [{ value: "30 ngày", label: "Mốc nợ quá hạn", sub: "tính từ ngày đến hạn" }], faq: [{ q: "Số liệu cập nhật khi nào?", a: "Đến cuối ngày hôm trước." }] });
      say("Bản nháp bài do AI soạn: đã tạo.");
    }
    const draftSkill = "soan-hop-dong-gia-han";
    if (!(await mine("skill", draftSkill))) {
      const d: Skill = { name: draftSkill, display: "Soạn hợp đồng gia hạn", icon: "file-text", desc: "Soạn hợp đồng hoặc phụ lục gia hạn từ thông tin deal. Dùng khi khách đồng ý gia hạn và cần văn bản.", group: "docs", clients: ["claude_desktop"], tags: ["hop-dong"], version: "0.1.0", note: "Bản nháp đầu", prompts: ["Soạn phụ lục gia hạn 2 năm cho công ty Lam Sơn", "Soạn hợp đồng gia hạn từ thông tin deal này"], says: "Soạn phụ lục gia hạn 2 năm cho công ty Lam Sơn", steps: ["Đọc thông tin deal", "Điền vào mẫu phụ lục", "Xuất file Word"], result: "Phụ lục gia hạn số 01, thời hạn 24 tháng.", sources: [T(12)], stops: ["Khách sửa điều khoản thanh toán"], writes: false, author: 0 };
      await ai("skill.package.save", { files: skillFiles(d), version: d.version, change_note: d.note, group: d.group, clients: d.clients, tags: d.tags, display_name: d.display, icon: d.icon, sample_prompts: d.prompts, example: { user_says: d.says, steps: d.steps.map((t) => ({ text: t })), result_file: "examples/vi-du.md" }, knowledge_sources: d.sources.map((t) => artId.get(t)!), stop_conditions: d.stops, side_effects: "none" });
      say("Bản nháp skill do AI soạn: đã tạo.");
    }
    const sum = await adminCall("skill.hub.summary");
    say(`Số liệu AI Hub: ${sum.skills_total} skill, ${sum.users_total} người đang dùng, ${sum.team_picks} Team chọn.`);
  } finally {
    await c.db.close();
  }
}

await main();
