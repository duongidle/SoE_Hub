const TZ = "Asia/Ho_Chi_Minh";

/** "Chào buổi chiều" by the hour in Vietnam. */
export function greetingFor(now: Date): string {
  const h = Number(now.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).slice(0, 2));
  return h < 11 ? "Chào buổi sáng" : h < 13 ? "Chào buổi trưa" : h < 18 ? "Chào buổi chiều" : "Chào buổi tối";
}

/** "Thứ Năm 27/11/2026" */
export function dateLine(now: Date): string {
  const weekday = now.toLocaleDateString("vi-VN", { timeZone: TZ, weekday: "long" });
  const [y, m, d] = now.toLocaleDateString("en-CA", { timeZone: TZ }).split("-");
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${d}/${m}/${y}`;
}
