-- V1.2-K1: bài Knowledge xuất bản trước khi có ảnh bìa chưa có `live_facets.cover_src` (ảnh đầu tiên trong nội dung).
-- Chạy một lần sau khi triển khai (idempotent; bài xuất bản lại sau đó tự có): psql "$DATABASE_URL" -f apps/api/src/scripts/backfill-article-covers.sql
UPDATE posts p
SET live_facets = p.live_facets || jsonb_build_object(
  'cover_file', v.content->'cover',
  'cover_src', jsonb_path_query_first(v.content->'body', 'lax $.** ? (@.type == "image").attrs.src ? (@ like_regex "^https?://")')
)
FROM post_versions v
WHERE v.post_id = p.id AND v.version = p.published_version AND p.kind = 'article' AND p.published_version IS NOT NULL
  AND NOT (p.live_facets ? 'cover_src');
