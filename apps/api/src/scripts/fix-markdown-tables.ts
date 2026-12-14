import { sql } from "drizzle-orm";
import { createDb } from "@soe/db";
import { articleKind } from "../modules/knowledge/kind";
import { writeLiveCopy } from "../modules/publish/engine";
import { fromMarkdown, toMarkdown } from "../modules/publish/tiptap";

/**
 * Sửa một lần: bài Knowledge lưu trước V1-F có bảng Markdown thành các đoạn chữ "| a | b |". Gộp các đoạn liên tiếp đó lại và đọc bằng `fromMarkdown` (bảng GFM).
 *   pnpm --filter @soe/api exec tsx --env-file-if-exists=../../.env src/scripts/fix-markdown-tables.ts          xem trước
 *   ... fix-markdown-tables.ts --yes                                                                          ghi thật
 * Sửa `post_versions.content` + `text_content` của mọi bản; bản đang xuất bản thì tính lại `live_*`/`tsv` bằng `writeLiveCopy` của engine.
 * Không đổi `updated_at`, `live_at`. Chạy bằng DATABASE_MIGRATE_URL (chủ schema).
 */
type N = { type?: string; content?: N[] };

/** The old `fromMarkdown` joined the lines of a table into ONE paragraph ("| a | b | | --- | --- | | 1 | 2 |"). Rebuilds the Markdown lines of such a paragraph, or null. */
function tableLines(p: N): string[] | null {
  if (p.type !== "paragraph") return null;
  const md = toMarkdown({ type: "doc", content: [p] });
  if (!md.startsWith("|") || !md.endsWith("|")) return null;
  const tok = md.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim());
  // header cells, then one empty token = row boundary ("| |")
  const n = tok.indexOf("");
  if (n < 1) return null;
  if (tok.length < 2 * n + 1 || !tok.slice(n + 1, 2 * n + 1).every((c) => /^:?-{3,}:?$/.test(c))) return null;
  const lines: string[] = [];
  for (let k = 0; k < tok.length; k += n + 1) {
    const cells = tok.slice(k, k + n);
    if (cells.length < n || (tok[k + n] !== undefined && tok[k + n] !== "")) return null;
    lines.push(`| ${cells.join(" | ")} |`);
  }
  return lines;
}

/** Replaces each such paragraph with the table node it was meant to be; returns the number of tables made. */
export function fixTables(nodes: N[]): { nodes: N[]; tables: number } {
  let tables = 0;
  const out = nodes.map((n) => {
    const lines = tableLines(n);
    const t = lines ? (fromMarkdown(lines.join("\n")).content ?? []).filter((x) => x.type === "table") : [];
    if (t.length !== 1) return n;
    tables++;
    return t[0]!;
  });
  return { nodes: out, tables };
}

const yes = process.argv.includes("--yes");
const url = process.env.DATABASE_MIGRATE_URL;
if (!url) throw new Error("Thiếu DATABASE_MIGRATE_URL.");
const dbName = new URL(url).pathname.slice(1);
if (dbName.startsWith("soe_hub_test") || dbName === "soe_hub_e2e") throw new Error(`Từ chối: ${dbName} là DB của vitest/e2e.`);
const h = createDb(url, { max: 2 });
try {
  const rows = (await h.db.execute(sql`SELECT v.post_id, v.version, v.content, p.published_version, v.text_content FROM post_versions v JOIN posts p ON p.id = v.post_id WHERE /*scope:system*/ p.kind = 'article' ORDER BY v.post_id, v.version`)).rows as { post_id: string; version: number; content: { body?: { content?: N[] } | null }; published_version: number | null; text_content: string }[];
  let versions = 0, tables = 0, live = 0;
  for (const r of rows) {
    const body = r.content.body;
    if (!body?.content) continue;
    const f = fixTables(body.content);
    const content = { ...r.content, body: { ...body, content: f.nodes } };
    const s = articleKind.summarize(content);
    // a version that already has table nodes is redone too when its text was computed before cells were separated
    if (!f.tables && !(JSON.stringify(body).includes('"type":"table"') && s.text !== r.text_content)) continue;
    versions++;
    tables += f.tables;
    console.log(`  bài ${r.post_id} bản ${r.version}: ${f.tables} bảng${r.published_version === r.version ? " (đang xuất bản)" : ""}`);
    if (!yes) continue;
    await h.db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE post_versions SET content = ${JSON.stringify(content)}::jsonb, text_content = ${s.text} WHERE /*scope:system*/ post_id = ${r.post_id}::uuid AND version = ${r.version}`);
      if (r.published_version === r.version) {
        await writeLiveCopy(tx, r.post_id, s);
        live++;
      }
    });
  }
  console.log(`${yes ? "Đã sửa" : "Sẽ sửa"}: ${versions} bản, ${tables} bảng${yes ? `, ${live} bản xuất bản tính lại live/tsv` : " (thêm --yes để ghi)"}.`);
} finally {
  await h.close();
}
