import { readFileSync, readdirSync, statSync } from "node:fs";
import { addDays, backdate, listDir, log, readJson, readText, SEED_DIR, shuffle, FORBIDDEN, type Env } from "./common";

/**
 * Knowledge (~20 bài) và AI Hub (~20 skill) đi qua luồng thật: tác giả gửi (kiểm tra tự động), Manager duyệt hoặc trả lại, xuất bản; vài bài đang chờ.
 * Nội dung nằm ngoài repo ở ../SoE_hub_seed/knowledge/ và ../SoE_hub_seed/skills/. Chỉ mốc thời gian (ngày đăng, ngày duyệt) và bộ đếm lượt xem/tải được đặt bằng SQL.
 */
interface Art { file: string; title: string; summary: string; category: string; type: string; tags: string[]; author: string; for_sale: boolean; state: string; views: number; ago: number; body: string }

function parseArticle(file: string): Art {
  const txt = readText("knowledge/" + file).replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(txt);
  if (!m) throw new Error("Bài thiếu front-matter: " + file);
  const f: Record<string, string> = {};
  for (const line of m[1]!.split("\n")) { const i = line.indexOf(":"); if (i > 0) f[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  const body = m[2]!.trim();
  const art: Art = { file, title: f.title!, summary: f.summary!, category: f.category!, type: f.type!, tags: (f.tags ?? "").split(",").map((x) => x.trim()).filter(Boolean), author: f.author!, for_sale: f.for_sale === "true", state: f.state ?? "published", views: Number(f.views ?? 0), ago: Number(f.published_days_ago ?? 30), body };
  if (FORBIDDEN.test(art.title + " " + art.summary + " " + art.body)) throw new Error("Bài chứa chữ cấm: " + file);
  return art;
}

const stampPost = async (e: Env, postId: string, day: string, extra: { updatedDay?: string } = {}): Promise<void> => {
  await e.owner.query("UPDATE posts SET created_at = $2, first_published_at = CASE WHEN first_published_at IS NULL THEN NULL ELSE $3::timestamptz END, live_at = CASE WHEN live_at IS NULL THEN NULL ELSE $4::timestamptz END, updated_at = $4 WHERE id = $1", [postId, e.at(addDays(day, -3), "14:20"), e.at(day, "09:40"), e.at(extra.updatedDay ?? day, "09:40")]);
};

export async function seedLibrary(e: Env): Promise<{ articles: number; skills: number }> {
  const mgr = e.call("mgr");
  const reviewers = new Set(["mgr"]);
  // ------------------------------------------------------------------ Knowledge
  const arts = listDir("knowledge").filter((f) => f.endsWith(".md")).map(parseArticle).sort((a, b) => b.ago - a.ago);
  const returnFirst = new Set(arts.filter((a) => a.state === "published" && !reviewers.has(a.author)).filter((_, i) => i % 5 === 2).map((a) => a.file));
  const posts: { id: string; art: Art; versions: number }[] = [];
  for (const a of arts) {
    const U = e.call(a.author);
    const fields = { title: a.title, summary: a.summary, body: a.body, category: a.category, type: a.type, tags: a.tags, for_sale: a.for_sale };
    const r = await U("knowledge.article.submit", fields);
    let versions = 1;
    if (a.state === "published" && r.status === "pending") {
      if (returnFirst.has(a.file)) {
        await mgr("review.decide", { post_id: r.post_id, decision: "return", reason: "Thêm một ví dụ số liệu cụ thể (số ngày, số người, số tiền) để người đọc áp dụng được, rồi gửi lại." });
        const r2 = await U("knowledge.article.submit", { id: r.post_id, summary: a.summary });
        versions = r2.version;
      }
      await mgr("review.decide", { post_id: r.post_id, decision: "approve" });
    }
    posts.push({ id: r.post_id, art: a, versions });
  }
  // viewers thật cho vài bài gần đây; bộ đếm còn lại đặt bằng SQL
  const viewers = e.people.map((p) => p.key);
  const r = e.rng(300);
  await backdate(e, async () => {
    for (const p of posts) {
      const a = p.art;
      if (a.state !== "published") { await e.owner.query("UPDATE posts SET created_at = $2, updated_at = $2 WHERE id = $1", [p.id, e.at(addDays(e.today, -1 - Math.floor(r() * 3)), "15:10")]); await e.owner.query("UPDATE post_versions SET created_at = $2, updated_at = $2, submitted_at = $2 WHERE post_id = $1", [p.id, e.at(addDays(e.today, -1 - Math.floor(r() * 3)), "15:10")]); continue; }
      const day = addDays(e.today, -a.ago);
      await stampPost(e, p.id, day);
      await e.owner.query("UPDATE post_versions SET created_at = $2, updated_at = $3, submitted_at = $2, decided_at = CASE WHEN decided_at IS NULL THEN NULL ELSE $3::timestamptz END, published_at = CASE WHEN published_at IS NULL THEN NULL ELSE $3::timestamptz END WHERE post_id = $1", [p.id, e.at(addDays(day, -1), "16:30"), e.at(day, "09:40")]);
      await e.owner.query("UPDATE posts SET view_count = $2 WHERE id = $1", [p.id, a.views]);
    }
  });
  void viewers; void shuffle;
  log("Knowledge: " + posts.length + " bài (" + posts.filter((p) => p.art.state === "published").length + " đã xuất bản, " + posts.filter((p) => p.art.state !== "published").length + " chờ duyệt, " + returnFirst.size + " bài từng bị trả lại rồi sửa).");

  // ------------------------------------------------------------------ AI Hub
  interface Idx { dir: string; display_name?: string; author: string; group: string; tags: string[]; clients: string[]; version: string; change_note: string; downloads: number; views: number; published_days_ago: number; state?: string; previous?: { dir: string; version: string; change_note: string } }
  const index = readJson<Idx[]>("skills/index.json");
  const pack = (d: string): { path: string; content: string }[] => {
    const root = SEED_DIR + "skills/" + d + "/";
    const out: { path: string; content: string }[] = [];
    const walk = (rel: string): void => { for (const n of readdirSync(root + rel).sort()) { const p = rel + n; if (statSync(root + p).isDirectory()) walk(p + "/"); else out.push({ path: p, content: readFileSync(root + p, "utf8") }); } };
    walk("");
    for (const f of out) if (FORBIDDEN.test(f.content) && f.path.endsWith(".md")) throw new Error("Skill chứa chữ cấm: " + d + "/" + f.path);
    return out;
  };
  const sk: { id: string; item: Idx }[] = [];
  for (const it of [...index].sort((a, b) => b.published_days_ago - a.published_days_ago)) {
    const U = e.call(it.author);
    const meta = { ...(it.display_name ? { display_name: it.display_name } : {}), group: it.group, tags: it.tags, clients: it.clients };
    let id: string;
    if (it.previous) {
      const r1 = await U("skill.package.submit", { files: pack(it.previous.dir), ...meta, version: it.previous.version, change_note: it.previous.change_note });
      id = r1.post_id;
      if (r1.status === "pending") await mgr("review.decide", { post_id: id, decision: "approve" });
      const r2 = await U("skill.package.submit", { id, files: pack(it.dir), ...meta, version: it.version, change_note: it.change_note });
      if (r2.status === "pending" && it.state !== "pending") await mgr("review.decide", { post_id: id, decision: "approve" });
    } else {
      const r1 = await U("skill.package.submit", { files: pack(it.dir), ...meta, version: it.version, change_note: it.change_note });
      id = r1.post_id;
      if (r1.status === "pending" && it.state !== "pending") await mgr("review.decide", { post_id: id, decision: "approve" });
    }
    sk.push({ id, item: it });
  }
  await backdate(e, async () => {
    for (const s of sk) {
      const it = s.item;
      if (it.state === "pending") { const d = addDays(e.today, -1 - (s.id.charCodeAt(3) % 3)); await e.owner.query("UPDATE posts SET created_at = $2, updated_at = $2 WHERE id = $1", [s.id, e.at(d, "14:45")]); await e.owner.query("UPDATE post_versions SET created_at = $2, updated_at = $2, submitted_at = $2 WHERE post_id = $1 AND status = 'pending'", [s.id, e.at(d, "14:45")]); continue; }
      const day = addDays(e.today, -it.published_days_ago);
      const upd = it.previous ? addDays(day, Math.min(it.published_days_ago - 1, 20 + (s.id.charCodeAt(5) % 25))) : day;
      await stampPost(e, s.id, day, { updatedDay: upd });
      await e.owner.query("UPDATE post_versions SET created_at = $2, updated_at = $3, submitted_at = $2, decided_at = CASE WHEN decided_at IS NULL THEN NULL ELSE $3::timestamptz END, published_at = CASE WHEN published_at IS NULL THEN NULL ELSE $3::timestamptz END WHERE post_id = $1", [s.id, e.at(addDays(day, -1), "16:30"), e.at(day, "09:40")]);
      if (it.previous) await e.owner.query("UPDATE post_versions SET created_at = $3, updated_at = $3, submitted_at = $3, decided_at = $4, published_at = $4 WHERE post_id = $1 AND version = $2", [s.id, 2, e.at(addDays(upd, -1), "16:00"), e.at(upd, "10:05")]);
      await e.owner.query("UPDATE posts SET view_count = $2, download_count = $3 WHERE id = $1", [s.id, it.views, it.downloads]);
    }
  });
  log("AI Hub: " + sk.length + " skill (" + sk.filter((s) => s.item.state !== "pending").length + " đã xuất bản, " + sk.filter((s) => s.item.state === "pending").length + " chờ duyệt, " + sk.filter((s) => s.item.previous).length + " có phiên bản mới).");
  return { articles: posts.length, skills: sk.length };
}
