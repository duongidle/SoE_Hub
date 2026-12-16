#!/usr/bin/env bash
# Deploys one instance on the VPS (design/ha-tang.md section 7).
#
#   scripts/deploy.sh test     branch dev  -> image soe-hub:dev   -> https://$TEST_SITE_ADDRESS (database soe_hub_test)
#   scripts/deploy.sh prod     branch main -> image soe-hub:main  -> https://$SITE_ADDRESS      (database soe_hub; pg_dump first)
#   scripts/deploy.sh test --infra   same as test, and ALSO replaces docker-compose.yml and Caddyfile with the ones of dev (see below)
#
# docker-compose.yml and Caddyfile are shared by both instances and live in DEPLOY_ROOT. `prod` always copies them from main. `test` copies
# them only on the very first run; afterwards, if dev's files differ it prints the diff and stops, unless --infra is given (an infra change
# still on dev must not break the real instance by a test deploy).
#
# Steps: check .env -> update the checkout of the branch (its own folder) -> build the image -> start postgres + caddy -> create the database
# if missing -> (prod) pg_dump, stop if it fails -> migrate -> restart api + worker of that instance only -> call /health.
# The other instance is never stopped, rebuilt or migrated.
#
# Layout under DEPLOY_ROOT (default /opt/soe-hub):
#   .env                    secrets of both instances (never in git), see .env.example "Hai bản trên VPS"
#   docker-compose.yml      copied from the checkout that is deployed (also Caddyfile)
#   src/main, src/dev       one clone per branch, so two deploys never touch each other's files
#   backups/                pg_dump of the real database, one file per prod deploy
set -euo pipefail

usage() { echo "Cách dùng: $0 test [--infra] | prod" >&2; exit 2; }
INFRA=0
[ $# -ge 1 ] && [ $# -le 2 ] || usage
TARGET="$1"
if [ $# -eq 2 ]; then
  [ "$2" = "--infra" ] && [ "$TARGET" = test ] || usage
  INFRA=1
fi
case "$TARGET" in
  test) BRANCH=dev;  TAG=dev;  DB=soe_hub_test; ROLE=soe_app_test; PFX=TEST; ADDR_VAR=TEST_SITE_ADDRESS ;;
  prod) BRANCH=main; TAG=main; DB=soe_hub;      ROLE=soe_app;      PFX=PROD; ADDR_VAR=SITE_ADDRESS ;;
  *) usage ;;
esac

ROOT="${DEPLOY_ROOT:-/opt/soe-hub}"
SRC="$ROOT/src/$BRANCH"
ENV_FILE="$ROOT/.env"
BACKUPS="$ROOT/backups"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_URL="${REPO_URL:-$(git -C "$HERE/.." remote get-url origin 2>/dev/null || true)}"

step() { printf '\n==> [%s] %s\n' "$TARGET" "$*"; }
die() { printf 'LỖI: %s\n' "$*" >&2; exit 1; }

# Value of KEY in .env (last one wins), without sourcing the file; surrounding quotes removed. Empty when missing.
envval() {
  local v
  v="$(grep -E "^[[:space:]]*$1=" "$ENV_FILE" | tail -n1 | sed -E "s/^[[:space:]]*$1=//; s/^[\"']//; s/[\"']\$//" || true)"
  printf '%s' "$v"
}

dc() { docker compose --project-directory "$ROOT" -p soe-hub -f "$ROOT/docker-compose.yml" "$@"; }

command -v docker >/dev/null || die "Chưa cài docker."
command -v git >/dev/null || die "Chưa cài git."
[ -f "$ENV_FILE" ] || die "Không thấy $ENV_FILE. Tạo từ .env.example (mục 'Hai bản trên VPS')."

step "Kiểm $ENV_FILE"
need=(POSTGRES_PASSWORD "$ADDR_VAR" "${PFX}_APP_DB_PASSWORD" "${PFX}_AUTH_SECRET" "${PFX}_STORAGE_SIGNING_SECRET" "${PFX}_S3_BUCKET")
if [ "$(envval STORAGE_DRIVER)" != "local" ]; then need+=(S3_ENDPOINT S3_ACCESS_KEY_ID S3_SECRET_ACCESS_KEY); fi
missing=()
for k in "${need[@]}"; do [ -n "$(envval "$k")" ] || missing+=("$k"); done
[ ${#missing[@]} -eq 0 ] || die "Thiếu trong .env: ${missing[*]}"
OTHER=TEST; [ "$PFX" = TEST ] && OTHER=PROD
if [ -n "$(envval "${OTHER}_AUTH_SECRET")" ] && [ "$(envval "${PFX}_AUTH_SECRET")" = "$(envval "${OTHER}_AUTH_SECRET")" ]; then die "AUTH_SECRET của hai bản phải khác nhau."; fi
echo "Đủ biến cho bản $TARGET."

step "Lấy nhánh $BRANCH vào $SRC"
[ -n "$REPO_URL" ] || die "Không biết địa chỉ repo: đặt REPO_URL=..."
mkdir -p "$ROOT/src" "$BACKUPS"
if [ -d "$SRC/.git" ]; then
  git -C "$SRC" fetch --prune origin "$BRANCH"
  git -C "$SRC" checkout -q "$BRANCH"
  git -C "$SRC" reset --hard "origin/$BRANCH"
else
  git clone --branch "$BRANCH" "$REPO_URL" "$SRC"
fi
COMMIT="$(git -C "$SRC" rev-parse --short HEAD)"
echo "Commit: $COMMIT"
step "docker-compose.yml và Caddyfile (dùng chung hai bản)"
INFRA_FILES=(docker-compose.yml Caddyfile)
copy_infra() { for f in "${INFRA_FILES[@]}"; do cp "$SRC/$f" "$ROOT/$f"; done; }
if [ "$TARGET" = prod ]; then
  copy_infra
  echo "Đã chép từ main."
elif [ ! -f "$ROOT/docker-compose.yml" ] || [ ! -f "$ROOT/Caddyfile" ]; then
  copy_infra
  echo "Lần đầu: đã chép từ dev."
else
  differs=0
  for f in "${INFRA_FILES[@]}"; do
    if ! diff -u "$ROOT/$f" "$SRC/$f" | head -n 60; then differs=1; fi
  done
  if [ "$differs" -eq 0 ]; then
    echo "Giống bản đang dùng."
  elif [ "$INFRA" -eq 1 ]; then
    echo "CẢNH BÁO: --infra đổi docker-compose.yml/Caddyfile dùng chung: thay đổi này áp cho CẢ BẢN THẬT (caddy nạp lại ngay, lần deploy prod sau dùng bản của main)."
    copy_infra
  else
    die "docker-compose.yml hoặc Caddyfile của dev khác bản đang dùng (diff ở trên). Chưa chép để khỏi ảnh hưởng bản thật. Muốn áp: scripts/deploy.sh test --infra."
  fi
fi

step "Build image soe-hub:$TAG"
# Keep the image of the last deploy as soe-hub:$TAG-prev so a bad deploy can be rolled back by hand.
docker tag "soe-hub:$TAG" "soe-hub:$TAG-prev" 2>/dev/null || true
docker build -t "soe-hub:$TAG" "$SRC"

step "Khởi động postgres và caddy (dùng chung)"
dc up -d --wait postgres
dc up -d caddy

step "Tạo database $DB nếu chưa có"
exists="$(dc exec -T postgres psql -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB'")"
if [ "$exists" = "1" ]; then
  echo "Đã có."
else
  dc exec -T postgres createdb -U postgres "$DB"
  echo "Đã tạo $DB."
fi

if [ "$TARGET" = prod ]; then
  step "Sao lưu database $DB trước khi migrate"
  OUT="$BACKUPS/$DB-$(date +%Y%m%d-%H%M%S).dump"
  if ! dc exec -T postgres pg_dump -U postgres -Fc "$DB" > "$OUT"; then
    rm -f "$OUT"
    die "pg_dump lỗi: dừng, chưa migrate, chưa khởi động lại gì."
  fi
  [ -s "$OUT" ] || { rm -f "$OUT"; die "File sao lưu rỗng: dừng."; }
  echo "Đã lưu $OUT ($(du -h "$OUT" | cut -f1))"
fi

step "Migrate $DB (role $ROLE)"
dc run --rm "migrate-$TARGET"

step "Khởi động lại api và worker của bản $TARGET"
dc up -d --force-recreate --wait --no-deps "api-$TARGET" "worker-$TARGET"

step "Nạp lại Caddyfile"
dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 && echo "Đã nạp." || echo "Cảnh báo: chưa nạp được Caddyfile (Caddy chưa chạy?)."

step "Gọi /health"
health="$(dc exec -T "api-$TARGET" node -e "fetch('http://127.0.0.1:3000/health').then(async r=>{console.log(r.status+' '+await r.text());process.exit(r.ok?0:1)}).catch(e=>{console.error(e.message);process.exit(1)})")" \
  || die "/health của api-$TARGET không trả 200. Xem: docker compose -p soe-hub logs api-$TARGET"
echo "Trong container: $health"
ADDR="$(envval "$ADDR_VAR")"
if command -v curl >/dev/null && curl -fsS --max-time 20 "https://$ADDR/health" >/dev/null 2>&1; then
  echo "Qua Caddy: https://$ADDR/health OK"
else
  echo "Cảnh báo: https://$ADDR/health chưa gọi được (DNS hoặc chứng chỉ chưa xong? Caddy cần vài chục giây lần đầu)."
fi

step "Xong: bản $TARGET chạy commit $COMMIT ($BRANCH) tại https://$ADDR"
