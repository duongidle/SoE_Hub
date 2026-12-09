#!/usr/bin/env bash
# Postgres riêng cho load test Workhub (design module10 12.2): cấu hình như VPS 4 GB, một nhân mỗi truy vấn.
#   bash apps/api/src/scripts/load-test-pg.sh start|stop|reset   (thư mục dữ liệu: LOADTEST_PGDATA, mặc định /tmp/soe-loadtest-pg; cổng LOADTEST_PGPORT, mặc định 5544)
set -euo pipefail
DATA="${LOADTEST_PGDATA:-/tmp/soe-loadtest-pg}"
PORT="${LOADTEST_PGPORT:-5544}"
case "${1:-start}" in
  start)
    if [ ! -d "$DATA" ]; then
      initdb -D "$DATA" -U "$(whoami)" --auth=trust --encoding=UTF8 >/dev/null
      cat >> "$DATA/postgresql.conf" <<EOF
port = $PORT
listen_addresses = 'localhost'
unix_socket_directories = '$DATA'
shared_buffers = 1GB
effective_cache_size = 2GB
work_mem = 4MB
max_parallel_workers_per_gather = 0
maintenance_work_mem = 256MB
max_wal_size = 4GB
checkpoint_timeout = 15min
EOF
    fi
    pg_ctl -D "$DATA" -l "$DATA/server.log" -w start
    ;;
  stop) pg_ctl -D "$DATA" -m fast stop ;;
  reset) pg_ctl -D "$DATA" -m immediate stop 2>/dev/null || true; rm -rf "$DATA" ;;
esac
