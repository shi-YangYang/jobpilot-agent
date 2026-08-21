#!/usr/bin/env sh
set -eu

target="${1:-}"
case "$target" in
  backups/*.dump) ;;
  *) echo "用法: scripts/backup.sh backups/<name>.dump" >&2; exit 2 ;;
esac
mkdir -p backups
container_path="/backups/${target#backups/}"
docker compose exec -T db pg_dump -Fc -U "${POSTGRES_USER:-jobpilot}" -d "${POSTGRES_DB:-jobpilot}" -f "$container_path"
test -s "$target"
echo "备份已写入 $target"

