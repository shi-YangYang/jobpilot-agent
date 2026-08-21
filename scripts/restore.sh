#!/usr/bin/env sh
set -eu

source_file="${1:-}"
case "$source_file" in
  backups/*.dump) ;;
  *) echo "用法: scripts/restore.sh backups/<name>.dump" >&2; exit 2 ;;
esac
test -s "$source_file"
printf "恢复会覆盖同名数据库对象。输入 RESTORE 继续: "
read -r confirmation
test "$confirmation" = "RESTORE" || { echo "已取消"; exit 1; }
container_path="/backups/${source_file#backups/}"
docker compose exec -T db pg_restore --clean --if-exists -U "${POSTGRES_USER:-jobpilot}" -d "${POSTGRES_DB:-jobpilot}" "$container_path"
echo "恢复完成"

