const TZ = "Asia/Ho_Chi_Minh";

export type Mark = "" | "?" | "!";
export type Greeting = { text: string; mark: Mark };
export type Slot = "khuya" | "sang" | "trua" | "chieu" | "toi";

const g = (text: string, mark: Mark = ""): Greeting => ({ text, mark });

export const BY_SLOT: Record<Slot, Greeting[]> = {
  sang: [
    g("Chào buổi sáng"),
    g("Ngày mới thuận lợi"),
    g("Sáng nay bắt đầu từ đâu", "?"),
    g("Cà phê chưa", "?"),
    g("Sáng nay có gì mới", "?"),
    g("Bắt đầu ngày mới nào"),
  ],
  trua: [g("Chào buổi trưa"), g("Nghỉ trưa chút nhé"), g("Ăn trưa chưa", "?")],
  chieu: [
    g("Chào buổi chiều"),
    g("Chiều nay chốt deal nào", "?"),
    g("Thêm chút nữa thôi"),
    g("Chiều nay thế nào", "?"),
    g("Buổi chiều nhẹ nhàng nhé"),
  ],
  toi: [g("Chào buổi tối"), g("Làm muộn thế", "?"), g("Tối rồi, nghỉ sớm nhé"), g("Chút việc cuối ngày à", "?")],
  khuya: [g("Khuya rồi đấy"), g("Vẫn còn thức à", "?"), g("Đi ngủ sớm nhé")],
};

/** Theo thứ trong tuần (0 = Chủ nhật). */
export const BY_WEEKDAY: Record<number, Greeting[]> = {
  1: [g("Tuần mới thuận lợi"), g("Khởi động tuần mới nào")],
  5: [g("Sắp cuối tuần rồi"), g("Thứ Sáu rồi", "!")],
  6: [g("Cuối tuần vẫn ghé à", "?"), g("Cuối tuần thong thả nhé")],
  0: [g("Cuối tuần vẫn ghé à", "?"), g("Cuối tuần thong thả nhé")],
};

export const GENERAL: Greeting[] = [g("Mừng quay lại"), g("Hôm nay thế nào", "?"), g("Hôm nay làm gì đây", "?"), g("Gặp lại rồi")];

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function vnParts(now: Date) {
  const hour = Number(now.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).slice(0, 2)) % 24;
  const day = now.toLocaleDateString("en-CA", { timeZone: TZ });
  const weekday = WEEKDAYS[now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "short" })] ?? 0;
  return { hour, day, weekday };
}

/** Khuya 0–5h, sáng 5–11h, trưa 11–13h, chiều 13–18h, tối 18–24h (giờ Việt Nam). */
export function slotFor(now: Date): Slot {
  const { hour: h } = vnParts(now);
  return h < 5 ? "khuya" : h < 11 ? "sang" : h < 13 ? "trua" : h < 18 ? "chieu" : "toi";
}

/** Kho câu: khung giờ + thứ + chung; khuya chỉ câu khuya. */
export function greetingPool(now: Date): Greeting[] {
  const slot = slotFor(now);
  if (slot === "khuya") return BY_SLOT.khuya;
  return [...BY_SLOT[slot], ...(BY_WEEKDAY[vnParts(now).weekday] ?? []), ...GENERAL];
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Ổn định theo (user, ngày VN, khung giờ): tải lại trong cùng buổi không đổi câu. */
export function greetingFor(now: Date, userId: string): Greeting {
  const pool = greetingPool(now);
  return pool[hash(`${userId}|${vnParts(now).day}|${slotFor(now)}`) % pool.length]!;
}

/** "Thứ Năm 27/11/2026" */
export function dateLine(now: Date): string {
  const weekday = now.toLocaleDateString("vi-VN", { timeZone: TZ, weekday: "long" });
  const [y, m, d] = now.toLocaleDateString("en-CA", { timeZone: TZ }).split("-");
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${d}/${m}/${y}`;
}
