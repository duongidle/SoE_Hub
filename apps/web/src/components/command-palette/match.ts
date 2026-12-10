/** Chữ không dấu, thường, đ thành d: để gõ "hom nay" ra "Hôm nay". */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase();
}

/** Điểm khớp (cao = tốt, 0 = không khớp): mọi từ của `q` phải có trong `text`; khớp đầu chữ hơn khớp giữa chữ. */
export function matchScore(q: string, text: string): number {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  const t = fold(text);
  let score = 0;
  for (const w of words) {
    const at = t.indexOf(w);
    if (at < 0) return 0;
    score += at === 0 ? 3 : t[at - 1] === " " ? 2 : 1;
  }
  return score;
}
